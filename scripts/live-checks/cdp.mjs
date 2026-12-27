// A small client for the Chrome DevTools Protocol, the remote control that
// every Chromium-based app offers for debugging. Obsidian on the desktop and
// the web view inside Obsidian's Android app are both Chromium, so the same
// client drives both. Keys and clicks sent this way are the trusted kind, the
// same as a person's, unlike events a script makes up inside the page.

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One connection to one page (a window, a popped-out window, a web view). */
export class Page {
    static async connect(url) {
        const socket = new WebSocket(url);
        await new Promise((resolve, reject) => {
            socket.addEventListener("open", resolve, { once: true });
            socket.addEventListener("error", () => reject(new Error(`cannot connect to ${url}`)), { once: true });
        });
        return new Page(socket);
    }

    constructor(socket) {
        this.socket = socket;
        this.nextId = 1;
        this.waiting = new Map();
        this.closed = false;
        // how many times longer than usual to wait for things: an emulated
        // phone that has just booted is slow for a minute or two
        this.patience = 1;
        socket.addEventListener("message", (event) => {
            const message = JSON.parse(event.data);
            const waiter = this.waiting.get(message.id);
            if (!waiter) return;
            this.waiting.delete(message.id);
            if (message.error) waiter.reject(new Error(`${waiter.method}: ${message.error.message}`));
            else waiter.resolve(message.result);
        });
        socket.addEventListener("close", () => {
            this.closed = true;
            for (const waiter of this.waiting.values()) waiter.reject(new Error(`${waiter.method}: the page closed`));
            this.waiting.clear();
        });
    }

    send(method, params = {}) {
        if (this.closed) return Promise.reject(new Error(`${method}: the page is closed`));
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.waiting.delete(id);
                reject(new Error(`${method}: no answer within 30 seconds`));
            }, 30_000);
            const settle = (done) => (value) => {
                clearTimeout(timer);
                done(value);
            };
            this.waiting.set(id, { method, resolve: settle(resolve), reject: settle(reject) });
            this.socket.send(JSON.stringify({ id, method, params }));
        });
    }

    /**
     * Runs a function inside the page and returns its result. The function
     * travels as source text, so it sees the page's globals and its own
     * arguments, never this file's variables.
     */
    async eval(fn, ...args) {
        const expression = `(${fn.toString()})(...${JSON.stringify(args)})`;
        const answer = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
        if (answer.exceptionDetails) {
            const thrown = answer.exceptionDetails.exception;
            throw new Error(`in the app: ${thrown?.description ?? answer.exceptionDetails.text}`);
        }
        return answer.result.value;
    }

    /** Asks the page the same question until the answer passes, or time runs out. */
    async until(what, fn, args = [], accept = (value) => !!value, timeoutMs = 6000) {
        const deadline = Date.now() + timeoutMs * this.patience;
        let last;
        do {
            last = await this.eval(fn, ...args);
            if (accept(last)) return last;
            await sleep(50);
        } while (Date.now() < deadline);
        throw new Error(`timed out waiting for ${what}; last seen: ${JSON.stringify(last)}`);
    }

    /** One key press, with the modifiers a person would hold: "Mod+Shift+Z". */
    async key(combo) {
        const parts = combo.split("+");
        const name = parts.pop();
        const modifiers = (parts.includes("Alt") ? 1 : 0) | (parts.includes("Mod") ? 2 : 0) | (parts.includes("Shift") ? 8 : 0);
        const special = SPECIAL_KEYS[name];
        const letter = name.length === 1;
        const key = special?.key ?? (parts.includes("Shift") ? name.toUpperCase() : name.toLowerCase());
        const code = special?.code ?? (/[0-9]/.test(name) ? `Digit${name}` : `Key${name.toUpperCase()}`);
        const windowsVirtualKeyCode = special?.vk ?? name.toUpperCase().charCodeAt(0);
        const text = special?.text ?? (letter && !(modifiers & 3) ? key : undefined);
        // a debugger key press skips the browser's own clipboard shortcuts, so
        // the editing command a real press would trigger is named with it
        const command = modifiers === 2 ? CLIPBOARD_COMMANDS[name.toUpperCase()] : undefined;
        await this.send("Input.dispatchKeyEvent", {
            type: text === undefined ? "rawKeyDown" : "keyDown",
            key, code, windowsVirtualKeyCode, modifiers,
            ...(text === undefined ? {} : { text }),
            ...(command === undefined ? {} : { commands: [command] }),
        });
        await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode, modifiers });
    }

    /** Types text one character at a time, as a keyboard would. */
    async type(text) {
        for (const char of text) {
            if (/^[a-zA-Z0-9]$/.test(char)) {
                await this.key(char === char.toUpperCase() && /[A-Z]/.test(char) ? `Shift+${char}` : char);
            } else if (char === "\n") {
                await this.key("Enter");
            } else {
                await this.send("Input.dispatchKeyEvent", { type: "keyDown", key: char, text: char });
                await this.send("Input.dispatchKeyEvent", { type: "keyUp", key: char });
            }
        }
    }

    async mouse(type, x, y, extra = {}) {
        await this.send("Input.dispatchMouseEvent", { type, x, y, button: "left", ...extra });
    }

    async click(x, y, { button = "left", count = 1 } = {}) {
        await this.mouse("mouseMoved", x, y, { button: "none" });
        for (let clickCount = 1; clickCount <= count; clickCount++) {
            await this.mouse("mousePressed", x, y, { button, clickCount });
            await this.mouse("mouseReleased", x, y, { button, clickCount });
        }
    }

    async drag(from, to) {
        await this.mouse("mouseMoved", from.x, from.y, { button: "none" });
        await this.mouse("mousePressed", from.x, from.y, { clickCount: 1 });
        for (let step = 1; step <= 8; step++) {
            await this.mouse("mouseMoved", from.x + ((to.x - from.x) * step) / 8, from.y + ((to.y - from.y) * step) / 8, { buttons: 1 });
        }
        await this.mouse("mouseReleased", to.x, to.y, { clickCount: 1 });
    }

    /** A PNG of the page, or of one rectangle in it, as base64. */
    async screenshot(clip) {
        const answer = await this.send("Page.captureScreenshot", {
            format: "png",
            ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
        });
        return answer.data;
    }

    close() {
        this.socket.close();
    }
}

const CLIPBOARD_COMMANDS = { C: "copy", X: "cut", V: "paste", A: "selectAll" };

const SPECIAL_KEYS = {
    Enter: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
    Escape: { key: "Escape", code: "Escape", vk: 27 },
    Backspace: { key: "Backspace", code: "Backspace", vk: 8 },
    Left: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
    Up: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
    Right: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
    Down: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
    Home: { key: "Home", code: "Home", vk: 36 },
    End: { key: "End", code: "End", vk: 35 },
};

/** The pages a debugging port offers right now. */
export async function listPages(port) {
    const answer = await fetch(`http://127.0.0.1:${port}/json/list`);
    return (await answer.json()).filter((target) => target.type === "page" || target.type === "webview");
}
