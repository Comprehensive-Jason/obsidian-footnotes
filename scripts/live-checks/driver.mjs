// What a person doing the manual sheets does, as functions: open a note, put
// the caret somewhere, press a key, run a command from the palette, look at
// Reading view, read the toast. The checks in checks/ are written with these.

import assert from "node:assert/strict";
import { listPages, Page, sleep } from "./cdp.mjs";
import { HOTKEYS, PLUGIN_ID } from "./obsidian-app.mjs";

// the checks import it from here
export { sleep };

// The defaults of a fresh install (DEFAULT_SETTINGS in src/settings.ts) are
// read from the running plugin once, before any check changes one.
let defaults = null;

/** Runs inside the app once: the helpers every later question uses. */
function installHelpers(noticeClass) {
    const live = (window.__live = { notices: [], leaf: null });
    const seen = new WeakSet();
    const record = (root) => {
        for (const notice of root.querySelectorAll(noticeClass)) {
            if (seen.has(notice)) continue;
            seen.add(notice);
            live.notices.push(notice.textContent);
        }
    };
    live.watch = (doc) => new MutationObserver(() => record(doc)).observe(doc.body, { childList: true, subtree: true });
    live.watch(document);
    live.view = () => live.leaf.view;
    live.cm = () => live.leaf.view.editor.cm;
    live.popup = () => {
        for (const doc of [document, live.leaf.view.containerEl.ownerDocument]) {
            const popup = doc.querySelector(".footnote-shortcut-popup:not(.footnote-shortcut-popup-loading)");
            if (popup && popup.offsetParent !== undefined && getComputedStyle(popup).display !== "none") return popup;
        }
        return null;
    };
    // the text inside the popup's own small editor
    live.popupText = () => {
        const content = live.popup()?.querySelector(".cm-content");
        return content ? live.cm().constructor.findFromDOM(content).state.doc.toString() : null;
    };
}

export class Driver {
    constructor({ page, port, openLink = null }) {
        this.page = page;
        this.main = page;
        this.port = port;
        this.openLink = openLink;
        this.shots = [];
        this.measures = [];
        this.noteNumber = 0;
    }

    async start() {
        await this.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
        await this.page.eval(installHelpers, ".notice");
        defaults ??= await this.page.eval((id) => app.plugins.plugins[id].settings, PLUGIN_ID);
        await this.page.eval(() => {
            app.vault.setConfig("livePreview", true);
            app.workspace.leftSplit?.collapse?.();
            app.workspace.rightSplit?.collapse?.();
        });
    }

    /**
     * There is no window manager on a virtual screen, so no window has the
     * keyboard by rights; the debugger pretends this one does. Taking a
     * picture can end the pretence, so it is renewed whenever it has lapsed.
     */
    async holdFocus(page = this.page, { renew = false } = {}) {
        if (!renew && await page.eval(() => document.hasFocus())) return;
        await page.send("Emulation.setFocusEmulationEnabled", { enabled: false });
        await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
        await page.until("the window to take the keyboard", () => document.hasFocus());
    }

    // ---------- arranging ----------

    /** Every check starts here: fresh-install settings plus the named ones, and nothing left open. */
    async reset(settings = {}) {
        this.page = this.main;
        this.shots = [];
        this.measures = [];
        // after a check in a second window Obsidian takes the closed window
        // for the active one until this one is focused anew, as a click would
        await this.holdFocus(this.page, { renew: true });
        await this.page.until("Obsidian to see this window as the active one", () => {
            if (window.activeWindow !== window) window.dispatchEvent(new Event("focus"));
            return window.activeWindow === window;
        });
        for (let tries = 0; tries < 5 && await this.page.eval(() => !!document.querySelector(".modal-container, .prompt, .menu, .footnote-shortcut-popup")); tries++) {
            await this.key("Escape");
            await sleep(150);
        }
        await this.page.eval(async (id, values) => {
            for (const button of document.querySelectorAll(".modal-close-button")) button.click();
            app.setting.close();
            for (const menu of document.querySelectorAll(".menu")) menu.remove();
            document.querySelectorAll(".footnote-shortcut-popup").forEach((el) =>
                el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
            document.querySelectorAll(".notice").forEach((el) => el.remove());
            app.vault.setConfig("vimMode", false);
            Object.assign(app.plugins.plugins[id].settings, values);
            await app.plugins.plugins[id].saveSettings?.();
            const leaves = [];
            app.workspace.iterateAllLeaves((leaf) => {
                if (leaf.getRoot() === app.workspace.rootSplit || leaf.getRoot()?.win) leaves.push(leaf);
            });
            const keep = leaves.find((leaf) => leaf.getRoot() === app.workspace.rootSplit);
            for (const leaf of leaves) if (leaf !== keep) leaf.detach();
            window.__live.leaf = keep ?? app.workspace.getLeaf("tab");
        }, PLUGIN_ID, { ...defaults, ...settings });
        await this.page.until("the last check's dialogs to close", () => !document.querySelector(".modal-container, .prompt, .menu, .footnote-shortcut-popup"));
        await this.page.eval(() => { window.__live.notices.length = 0; });
    }

    async settings(values) {
        await this.page.eval((id, patch) => {
            Object.assign(app.plugins.plugins[id].settings, patch);
        }, PLUGIN_ID, values);
    }

    /** Writes a note and opens it, in Live Preview unless told otherwise. */
    async note(text, { mode = "live", name = `Note ${++this.noteNumber}`, newPane = false } = {}) {
        const path = `${name}.md`;
        // On the Android emulator, about one new note in 75 lands on disk
        // empty, with the plugin on or off (300 notes measured, 2026-12-24).
        // Such a note is thrown away and written again, and said so. A note
        // that holds anything at all is never replaced: that is a result.
        for (let attempt = 1; ; attempt++) {
            const empty = await this.page.eval(async (path, text) => {
                const old = app.vault.getAbstractFileByPath(path);
                if (old) await app.vault.delete(old);
                await app.vault.create(path, text);
                return text !== "" && (await app.vault.adapter.read(path)) === "";
            }, path, text);
            if (!empty) break;
            if (attempt === 3) throw new Error(`${path} was written three times and came out empty each time`);
            console.log(`  (${path} was written empty by Obsidian; writing it again)`);
        }
        await this.page.eval(async (path, mode, newPane) => {
            const file = app.vault.getAbstractFileByPath(path);
            if (newPane) window.__live.leaf = app.workspace.getLeaf("split", "vertical");
            const { leaf } = window.__live;
            await leaf.openFile(file, { state: { mode: "source", source: mode === "source" } });
            app.workspace.setActiveLeaf(leaf, { focus: true });
            leaf.view.editor.focus();
        }, path, mode, newPane);
        await this.page.until("the note to open", (path, text) =>
            window.__live.view().file?.path === path && window.__live.view().editor.getValue() === text && window.__live.view().data === text,
        [path, text]);
        await this.indexed(path);
        await this.holdFocus();
        await this.page.until("the caret to reach the note", () => {
            // not editor.focus(): Obsidian sends that to the last table cell
            // edited in this tab, even when its note is no longer open
            if (!window.__live.cm().hasFocus) window.__live.cm().contentDOM.focus();
            return window.__live.cm().hasFocus;
        });
        return path;
    }

    /** Waits until Obsidian's own index has read the file as it is now. */
    async indexed(path) {
        await this.page.until("Obsidian to index the note", (path) => {
            const file = app.vault.getAbstractFileByPath(path);
            return !!app.metadataCache.getFileCache(file);
        }, [path]);
    }

    /** Brings back a note that is already open in some pane. */
    async switchTo(path) {
        await this.page.eval((path) => {
            app.workspace.iterateAllLeaves((leaf) => {
                if (leaf.view.file?.path === path && leaf.view.editor) window.__live.leaf = leaf;
            });
            app.workspace.setActiveLeaf(window.__live.leaf, { focus: true });
            window.__live.view().editor.focus();
        }, path);
        await sleep(100);
    }

    // ---------- caret and selection ----------

    /** The caret goes where the "|" is in `spot`, which must appear once in the note (without the "|"). */
    async caret(spot) {
        const at = await this.findSpot(spot);
        await this.page.eval((at) => {
            const { editor } = window.__live.view();
            editor.focus();
            editor.setCursor(editor.offsetToPos(at));
            editor.scrollIntoView({ from: editor.getCursor(), to: editor.getCursor() });
        }, at);
        await sleep(60);
    }

    /** Selects `text`, or from the start of `text` to the end of `through`. */
    async select(text, through = text) {
        const from = await this.find(text, 0);
        const to = through === text ? from + text.length : await this.find(through, through.length);
        await this.page.eval((from, to) => {
            const { editor } = window.__live.view();
            editor.focus();
            editor.setSelection(editor.offsetToPos(from), editor.offsetToPos(to));
            editor.scrollIntoView({ from: editor.getCursor("from"), to: editor.getCursor("to") });
        }, from, to);
        await sleep(60);
    }

    async find(text, offset) {
        const note = await this.text();
        const at = note.indexOf(text);
        assert.notEqual(at, -1, `the note does not hold ${JSON.stringify(text)}`);
        assert.equal(note.indexOf(text, at + 1), -1, `the note holds ${JSON.stringify(text)} more than once`);
        return at + offset;
    }

    /** Where the first "|" of `spot` falls in the note. Any later "|", such as a table's, is part of the text. */
    findSpot(spot) {
        const [before, ...after] = spot.split("|");
        return this.find(before + after.join("|"), before.length);
    }

    /** The screen position of a "|" spot in the note. */
    async point(spot) {
        const at = await this.findSpot(spot);
        return this.page.eval((at) => {
            const cm = window.__live.cm();
            const box = cm.coordsAtPos(at);
            return box && { x: box.left + 1, y: (box.top + box.bottom) / 2 };
        }, at);
    }

    // ---------- doing ----------

    key(combo) {
        return this.page.key(combo);
    }

    type(text) {
        return this.page.type(text);
    }

    /** Presses one of the plugin's hotkeys. */
    async press(which) {
        await this.page.key(HOTKEYS[which]);
        await sleep(150);
    }

    async undo() {
        await this.page.key("Mod+Z");
        await sleep(150);
    }

    /** Follows a link to the note at `path` from another app, and waits until this tab shows that note. */
    async followLink(path) {
        await this.openLink(path);
        await this.showsNote(path);
    }

    /** Opens the note at `path` in this tab the way a person does: quick switcher, its name, Enter. */
    async quickSwitch(path) {
        await this.page.key("Mod+O");
        await this.page.until("the quick switcher", () => document.activeElement?.matches(".prompt input"));
        await this.page.send("Input.insertText", { text: path.replace(/\.md$/, "") });
        await this.page.until("the note in the quick switcher", (path) => document.querySelector(".prompt .suggestion-item.is-selected")?.textContent.includes(path.replace(/\.md$/, "")), [path]);
        await this.page.key("Enter");
        await this.showsNote(path);
    }

    async showsNote(path) {
        await this.page.until(`the tab to show ${path}`, (path) => window.__live.view().file?.path === path && window.__live.view().editor.getValue() !== "", [path]);
        await sleep(200);
    }

    /** What a note holds on disk, once any save still on its way has landed. */
    async onDisk(path) {
        await sleep(2500);
        return this.page.eval((path) => app.vault.adapter.read(path), path);
    }

    /** Runs a command the way a person does: command palette, its name, Enter. */
    async command(name) {
        await this.openPalette(name);
        const first = await this.page.eval(() => document.querySelector(".prompt .suggestion-item.is-selected")?.textContent ?? null);
        assert.ok(first?.includes(name), `the palette's first answer to "${name}" is ${JSON.stringify(first)}`);
        await this.page.key("Enter");
        await sleep(200);
    }

    async openPalette(query) {
        await this.page.key("Mod+P");
        await this.page.until("the command palette", () => document.activeElement?.matches(".prompt input"));
        await this.page.send("Input.insertText", { text: query });
        await this.page.until("the palette to filter", (query) =>
            document.querySelector(".prompt input").value === query, [query]);
        await sleep(80);
    }

    /** What the command palette offers for `query`: each name, and whether it has an icon. */
    async paletteOffers(query) {
        await this.openPalette(query);
        const offers = await this.page.eval(() => [...document.querySelectorAll(".prompt .suggestion-item")].map((item) => ({
            name: item.querySelector(".suggestion-title")?.textContent ?? item.textContent,
            icon: !!item.querySelector("svg"),
        })));
        await this.page.key("Escape");
        await sleep(100);
        return offers;
    }

    async click(spot, options) {
        const point = await this.point(spot);
        assert.ok(point, `${JSON.stringify(spot)} is not on screen`);
        await this.page.click(point.x, point.y, options);
        await sleep(100);
    }

    /** The middle of the first element that shows, scrolled into sight. */
    place(selector, text = null) {
        return this.page.until(`${selector}${text ? ` "${text}"` : ""} on screen`, (selector, text) => {
            const el = [...document.querySelectorAll(selector)].find((e) => e.getClientRects().length > 0 && (text === null || e.textContent.trim() === text));
            if (!el) return null;
            el.scrollIntoView({ block: "nearest" });
            const box = el.getBoundingClientRect();
            return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        }, [selector, text]);
    }

    async clickOn(selector, text = null) {
        const point = await this.place(selector, text);
        await this.page.click(point.x, point.y);
        await sleep(100);
    }

    /** Right-clicks a spot and reads the menu: each item's section, words, and icon. */
    async rightClick(spot) {
        await this.click(spot);
        await this.click(spot, { button: "right" });
        await this.page.until("the right-click menu", () => !!document.querySelector(".menu .menu-item"));
        return this.page.eval(() => [...document.querySelectorAll(".menu .menu-item")].map((item) => ({
            title: item.querySelector(".menu-item-title")?.textContent,
            icon: item.querySelector("svg")?.getAttribute("class") ?? null,
            section: item.dataset.section,
            red: item.classList.contains("is-warning"),
        })));
    }

    chooseMenu(title) {
        return this.clickOn(".menu .menu-item-title", title);
    }

    // ---------- looking ----------

    text() {
        return this.page.eval(() => window.__live.view().editor.getValue());
    }

    async expectText(expected, what = "the note") {
        try {
            await this.page.until(what, () => window.__live.view().editor.getValue(), [], (text) => text === expected, 4000);
        } catch {
            assert.equal(await this.text(), expected, what);
        }
    }

    /** Asserts the note holds (or lacks) some text. */
    async expectHas(...parts) {
        for (const part of parts) {
            await this.page.until(`the note to hold ${JSON.stringify(part)}`, (part) => window.__live.view().editor.getValue().includes(part) || null, [part], undefined, 4000)
                .catch(async () => assert.fail(`the note lacks ${JSON.stringify(part)}:\n${await this.text()}`));
        }
    }

    async expectLacks(...parts) {
        const text = await this.text();
        for (const part of parts) assert.ok(!text.includes(part), `the note still holds ${JSON.stringify(part)}:\n${text}`);
    }

    /** The word or line around the caret, with "|" where the caret is. */
    caretLine() {
        return this.page.eval(() => {
            const { editor } = window.__live.view();
            const { line, ch } = editor.getCursor();
            const text = editor.getLine(line);
            return `${text.slice(0, ch)}|${text.slice(ch)}`;
        });
    }

    notices() {
        return this.page.eval(() => window.__live.notices.slice());
    }

    forgetNotices() {
        return this.page.eval(() => {
            window.__live.notices.length = 0;
            document.querySelectorAll(".notice").forEach((el) => el.remove());
        });
    }

    /** Waits for a toast that reads exactly `expected`, or matches a pattern. */
    async expectNotice(expected) {
        const fits = (text) => (expected instanceof RegExp ? expected.test(text) : text === expected);
        try {
            await this.page.until("the toast", () => window.__live.notices.slice(), [], (all) => all.some(fits), 4000);
        } catch {
            assert.fail(`no toast reads ${expected instanceof RegExp ? expected : JSON.stringify(expected)}; the toasts were ${JSON.stringify(await this.notices(), null, 1)}`);
        }
    }

    async expectNoNotice(pattern = /./) {
        await sleep(400);
        const shown = (await this.notices()).filter((text) => pattern.test(text));
        assert.deepEqual(shown, [], "no such toast should show");
    }

    /** Waits for the popup editor and returns the text in it. */
    async popup() {
        await this.page.until("the popup", () => {
            const popup = window.__live.popup();
            return !!popup && popup.contains(popup.ownerDocument.activeElement);
        });
        return this.page.eval(() => window.__live.popupText());
    }

    async popupGone() {
        await this.page.until("the popup to close", () => !window.__live.popup());
        await sleep(100);
    }

    /** Switches to Reading view and says what it drew. A long note is drawn only where it is scrolled to: `bottom` goes to its end. */
    async reading({ bottom = false } = {}) {
        await this.page.eval(() => window.__live.view().save());
        await this.page.key("Mod+E");
        await this.page.until("Reading view", () => window.__live.view().getMode() === "preview");
        let last = "";
        for (let same = 0, turn = 0; same < 3 && turn < 60; turn++) {
            await sleep(80);
            if (bottom) await this.page.eval(() => window.__live.view().containerEl.querySelector(".markdown-preview-view").scrollTo(0, 1e7));
            const html = await this.page.eval(() => window.__live.view().previewMode.containerEl.innerHTML);
            same = html === last && html !== "" ? same + 1 : 0;
            last = html;
        }
        return this.page.eval(() => {
            const root = window.__live.view().previewMode.containerEl.querySelector(".markdown-preview-sizer") ?? window.__live.view().previewMode.containerEl;
            const notes = [...root.querySelectorAll("section.footnotes > ol > li, .footnotes ol > li[data-footnote-id]")].map((li) => {
                const copy = li.cloneNode(true);
                const backArrows = copy.querySelectorAll(".footnote-backref").length;
                copy.querySelectorAll(".footnote-backref").forEach((el) => el.remove());
                return { text: copy.textContent.replace(/\s+/g, " ").trim(), html: copy.innerHTML, backArrows };
            });
            const body = root.cloneNode(true);
            body.querySelectorAll(".footnotes, .mod-footer, .metadata-container, .mod-header").forEach((el) => el.remove());
            // Obsidian 1.16 draws a footnote's number without brackets, and a
            // reference with no definition as a superscript of its name; 1.15
            // drew "[1]" and left the second as plain "[^name]" text. Both
            // read here as 1.15 drew them, so a check means the same on
            // either version (probed on 1.16.2, 2026-12-24).
            body.querySelectorAll("sup.footnote-ref").forEach((el) => {
                if (el.hasAttribute("data-footnote-id")) {
                    el.textContent = `[${el.textContent.trim().replace(/^\[|\]$/g, "")}]`;
                } else {
                    el.replaceWith(`[^${el.querySelector("[data-footref]")?.getAttribute("data-footref") ?? el.textContent.trim()}]`);
                }
            });
            return {
                references: [...body.querySelectorAll("sup.footnote-ref, .footnote-ref")].map((el) => el.textContent.trim()),
                notes,
                body: body.textContent.replace(/\s+/g, " ").trim(),
                bodyHtml: body.innerHTML,
            };
        });
    }

    async editing() {
        await this.page.key("Mod+E");
        await this.page.until("the editor", () => window.__live.view().getMode() === "source");
        await this.page.eval(() => window.__live.view().editor.focus());
        await sleep(100);
    }

    // ---------- the plugin's one-field dialogs ----------

    async dialog() {
        await this.page.until("the dialog", () => document.activeElement?.matches(".footnote-shortcut-text-modal input"));
        return this.page.eval(() => {
            const input = document.activeElement;
            return {
                title: document.querySelector(".footnote-shortcut-text-modal .modal-title").textContent,
                value: input.value,
                selected: input.value.slice(input.selectionStart, input.selectionEnd),
                error: document.querySelector(".footnote-shortcut-prefix-error").textContent,
            };
        });
    }

    async dialogGone() {
        await this.page.until("the dialog to close", () => !document.querySelector(".footnote-shortcut-text-modal"));
        await sleep(100);
    }

    /** Types over what the dialog's box holds. */
    async fill(text) {
        await this.page.eval(() => document.activeElement.select());
        await this.page.send("Input.insertText", { text });
        await sleep(50);
    }

    // ---------- other windows ----------

    /** Every later step happens in the window that just opened. */
    async followNewWindow() {
        const known = new Set(this.knownTargets);
        const deadline = Date.now() + 6000;
        while (Date.now() < deadline) {
            const target = (await listPages(this.port)).find((page) => !known.has(page.id) && page.type === "page");
            if (target) {
                const page = await Page.connect(target.webSocketDebuggerUrl);
                await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
                return page;
            }
            await sleep(100);
        }
        throw new Error("no new window opened");
    }

    async rememberWindows() {
        this.knownTargets = (await listPages(this.port)).map((page) => page.id);
    }

    // ---------- the settings page ----------

    /** Opens the plugin's settings, which Obsidian puts in a window of their own, and returns that window. */
    async openSettings() {
        await this.rememberWindows();
        await this.page.eval((id) => {
            app.setting.open();
            app.setting.openTabById(id);
        }, PLUGIN_ID);
        const ownWindow = await this.page.until("the settings", () => app.setting.modalEl?.isConnected && (app.setting.modalEl.ownerDocument === document ? "here" : "elsewhere"));
        const page = ownWindow === "here" ? this.page : await this.followNewWindow();
        await page.until("the plugin's settings", () => [...document.querySelectorAll(".setting-item-name")].some((el) => el.textContent === "Placement relative to punctuation"));
        await sleep(200);
        return page;
    }

    // ---------- the clipboard, as another app sees it ----------
    // Electron is the browser Obsidian is built on. Its newer versions keep
    // their clipboard away from the page, so these two ask the app's main
    // process for it, through "remote" (installer 1.16.2, 2026-12-28). Each
    // call is awaited, because the newer versions answer with a promise.

    /** What a plain-text app such as Notepad would receive from a paste. */
    clipboardText() {
        return this.page.eval(async () => await require("electron").remote.clipboard.readText());
    }

    /** Copies text from "another app": plain text and nothing else. */
    async copyElsewhere(text) {
        await this.page.eval(async (text) => {
            const { clipboard } = require("electron").remote;
            await clipboard.clear();
            await clipboard.writeText(text);
        }, text);
    }

    // ---------- evidence ----------

    /** Saves a picture for the page a person looks through afterwards. `selector` crops it to one element. */
    async shot(caption, { selector = null, page = this.page, pad = 12 } = {}) {
        const clip = selector === null ? undefined : await page.eval((selector, pad) => {
            const boxes = [...document.querySelectorAll(selector)].map((el) => el.getBoundingClientRect()).filter((b) => b.width > 0);
            if (boxes.length === 0) return null;
            const x = Math.max(0, Math.min(...boxes.map((b) => b.left)) - pad);
            const y = Math.max(0, Math.min(...boxes.map((b) => b.top)) - pad);
            return {
                x, y,
                width: Math.min(innerWidth, Math.max(...boxes.map((b) => b.right)) + pad) - x,
                height: Math.min(innerHeight, Math.max(...boxes.map((b) => b.bottom)) + pad) - y,
            };
        }, selector, pad);
        if (clip === null) throw new Error(`nothing to photograph at ${selector}`);
        this.shots.push({ caption, png: await page.screenshot(clip) });
        await this.holdFocus(page);
    }

    measure(what, ms) {
        this.measures.push(`${what}: ${Math.round(ms)} ms`);
    }
}
