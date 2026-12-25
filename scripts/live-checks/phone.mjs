// The desktop driver, plus what only a phone has: fingers, a keyboard that
// covers half the screen, the toolbar above it, and Android's own menu over
// selected text. Taps go through Android, not through the web view, so the
// system reacts to them as it does to a person's.

import assert from "node:assert/strict";
import { Driver, sleep } from "./driver.mjs";

// Fetched straight from the theme's own repository, not through Obsidian's
// installer, which would count every run as a new user's download.
const THEMES = { Minimal: "https://raw.githubusercontent.com/kepano/obsidian-minimal/HEAD" };
const fetched = new Map();
async function themeFile(name, file) {
    const url = `${THEMES[name]}/${file}`;
    if (!fetched.has(url)) {
        const answer = await fetch(url);
        if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
        fetched.set(url, await answer.text());
    }
    return fetched.get(url);
}

const keyboardButtons = {};

// the emulators whose keyboard already keeps a clipboard history
const historyOn = new Set();

export class Phone extends Driver {
    constructor(instance) {
        super(instance);
        this.adb = instance.adb;
    }

    async start() {
        await super.start();
        this.scale = await this.page.eval(() => devicePixelRatio);
        if (!historyOn.has(this.adb.serial)) await this.keepClipboardHistory();
        historyOn.add(this.adb.serial);
    }

    async reset(settings) {
        await super.reset(settings);
        await this.page.eval(() => app.customCss.setTheme(""));
    }

    /** Opens a note that was open before: a phone shows one at a time. */
    async reopen(path) {
        await this.page.eval(async (path) => {
            await window.__live.leaf.openFile(app.vault.getAbstractFileByPath(path));
            window.__live.view().editor.focus();
        }, path);
        await this.page.until("the note to come back", (path) => window.__live.view().file?.path === path && window.__live.cm().hasFocus, [path]);
        await this.keyboardUp();
    }

    /** Wears a community theme, or Obsidian's own look for "". */
    async theme(name) {
        if (name !== "") {
            const css = await themeFile(name, "theme.css");
            const manifest = await themeFile(name, "manifest.json");
            await this.page.eval(async (name, css, manifest) => {
                const folder = `${app.vault.configDir}/themes/${name}`;
                if (!await app.vault.adapter.exists(folder)) await app.vault.adapter.mkdir(folder);
                await app.vault.adapter.write(`${folder}/theme.css`, css);
                await app.vault.adapter.write(`${folder}/manifest.json`, manifest);
                await app.customCss.readThemes();
            }, name, css, manifest);
        }
        // choosing it again until it shows: Obsidian can miss a theme whose
        // folder it has not listed yet
        await this.page.until("the theme's styles", (name) => {
            if ((app.customCss.theme ?? "") === name && (name === "" || app.customCss.styleEl?.textContent.length > 1000)) return true;
            app.customCss.setTheme(name);
            return false;
        }, [name]);
        await sleep(400);
    }

    // ---------- fingers ----------

    /** A tap at a point in the page's pixels. */
    async tap({ x, y }) {
        await this.adb.shell(`input tap ${Math.round(x * this.scale)} ${Math.round(y * this.scale)}`);
        await sleep(250);
    }

    async longPress({ x, y }) {
        const at = `${Math.round(x * this.scale)} ${Math.round(y * this.scale)}`;
        await this.adb.shell(`input swipe ${at} ${at} 800`);
        await sleep(500);
    }

    async swipe(from, to, ms = 500) {
        const px = [from.x, from.y, to.x, to.y].map((n) => Math.round(n * this.scale)).join(" ");
        await this.adb.shell(`input swipe ${px} ${ms}`);
        await sleep(400);
    }

    /**
     * Selects the way a thumb does: a long press on its first real word, then each
     * round handle is dragged to its end of the text.
     */
    async selectByHand(text, through = text) {
        const word = text.search(/\w{2}/) + 1;
        const start = await this.find(text, 0);
        const end = (await this.find(through, 0)) + through.length;
        // a drag that misses its handle counts as a tap and drops the
        // selection, so a lost one is made again from the long press
        for (let tries = 1; ; tries++) {
            await this.putHandleAway();
            await this.longPress(await this.point(`${text.slice(0, word)}|${text.slice(word)}`));
            await this.page.until("the long press to select a word", () => window.__live.view().editor.getSelection() !== "");
            if (await this.dragHandle("to", end) && await this.dragHandle("from", start)) break;
            if (tries === 3) break;
        }
        assert.deepEqual(await this.selectedRange(), { from: start, to: end }, "the handles should reach the whole text");
    }

    /**
     * A tap leaves a teardrop handle hanging under the caret, big enough to
     * catch a press meant for the line below. Moving the caret without a
     * finger takes it off the screen.
     */
    async putHandleAway() {
        await this.page.eval(() => {
            const { editor } = window.__live.view();
            editor.focus();
            editor.setCursor(editor.lastLine());
        });
        await sleep(150);
    }

    /** Where a word is on screen inside an element, in whichever of its copies is showing. */
    wordIn(selector, word) {
        return this.page.until(`"${word}" on screen`, (selector, word) => {
            for (const root of document.querySelectorAll(selector)) {
                const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
                for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                    const at = node.data.indexOf(word);
                    if (at === -1) continue;
                    const range = document.createRange();
                    range.setStart(node, at);
                    range.setEnd(node, at + word.length);
                    const { left, right, top, bottom, width } = range.getBoundingClientRect();
                    if (width > 0) return { left, right, bottom, x: (left + right) / 2, y: (top + bottom) / 2 };
                }
            }
            return null;
        }, [selector, word]);
    }

    /** Selects a table cell's two words by hand: tap into the cell, long press the first, drag the handle over the second. */
    async selectCell(selector, first, last) {
        await this.tap(await this.wordIn(selector, last));
        await this.page.until("the cell to open for editing", () => !!document.activeElement?.closest(".cm-table-widget .cm-content"));
        await sleep(300);
        await this.longPress(await this.wordIn(selector, first));
        const selected = () => this.page.eval(() => document.getSelection().toString());
        for (let tries = 0; tries < 4 && await selected() !== `${first} ${last}`; tries++) {
            const from = await this.wordIn(selector, first);
            const to = await this.wordIn(selector, last);
            await this.swipe({ x: from.right + 7, y: from.bottom + 12 }, { x: to.right + 5 + 3 * tries, y: to.bottom + 12 });
        }
        assert.equal(await selected(), `${first} ${last}`);
    }

    /** Android's Back key, which puts away the keyboard, a menu, or a dialog, one at a time. */
    async backUntilGone(selector) {
        for (let tries = 0; tries < 3; tries++) {
            await this.adb.shell("input keyevent KEYCODE_BACK");
            await sleep(400);
            if (await this.page.eval((selector) => !document.querySelector(selector), selector)) return;
        }
        assert.fail(`${selector} would not close`);
    }

    selectedRange() {
        return this.page.eval(() => {
            const { editor } = window.__live.view();
            return { from: editor.posToOffset(editor.getCursor("from")), to: editor.posToOffset(editor.getCursor("to")) };
        });
    }

    /**
     * Drags one selection handle to a place in the note. Android makes a
     * growing selection jump whole words and a shrinking one go letter by
     * letter, so an overshoot is corrected by a second, backward drag.
     */
    async dragHandle(side, goal) {
        const outward = side === "to" ? 1 : -1;
        const edge = (at) => this.page.eval((at, side) => {
            const box = window.__live.cm().coordsAtPos(at, side);
            return { x: box.left, y: box.bottom };
        }, at, -outward);
        // the round handles hang just under the line
        const hang = ({ x, y }, dx = 0) => ({ x: Math.min(398, Math.max(2, x + outward * 7 + dx)), y: y + 12 });
        let nudge = 0;
        let step = 4;
        let before = 0;
        let aim = await edge(goal);
        for (let tries = 0; tries < 12; tries++) {
            const { [side]: now, from, to } = await this.settledRange();
            if (from === to) return false;
            if (now === goal) return true;
            // a reference unfolds into its Markdown when the selection
            // reaches it, which moves the goal: aim afresh
            const at = await edge(goal);
            if (Math.abs(at.x - aim.x) > 1) [nudge, step, before] = [0, 4, 0];
            aim = at;
            const direction = Math.sign(goal - now);
            // it went past: come back by half as much
            if (before !== 0 && direction !== before) step = Math.max(1, step / 2);
            before = direction;
            nudge += direction * step;
            await this.swipe(hang(await edge(now)), hang(at, nudge));
        }
        return false;
    }

    /**
     * The selected range once it holds still. A busy phone goes on moving it
     * for a moment after the finger is up.
     */
    async settledRange() {
        let range = await this.selectedRange();
        for (let tries = 0; tries < 20; tries++) {
            await sleep(150);
            const was = range;
            range = await this.selectedRange();
            if (range.from === was.from && range.to === was.to) break;
        }
        return range;
    }

    /**
     * Taps one of the keyboard's own buttons. Looking at the whole screen
     * takes Android two seconds and these never move, so each is looked up
     * once.
     */
    async tapKeyboard(name) {
        const known = (keyboardButtons[name] ??= (await this.screenTexts()).find((n) => n.app.includes("inputmethod") && n.label === name));
        assert.ok(known, `the keyboard shows no "${name}" button`);
        await this.tap(known);
        await sleep(150);
    }

    /** Google's keyboard keeps no clipboard history until it is told to, once. */
    async keepClipboardHistory() {
        await this.reset();
        await this.note("Warming up.\n");
        await this.tap(await this.point("Warm|ing"));
        await this.keyboardUp();
        if (!(await this.screenTexts()).some((n) => n.label === "Clipboard")) await this.tapSystem("Open features menu");
        await this.tapSystem("Clipboard");
        await sleep(300);
        if ((await this.screenTexts()).some((n) => n.text === "Turn on Clipboard" || n.label === "Turn on Clipboard")) await this.tapSystem("Turn on Clipboard");
        await this.tapSystem("Hide clipboard");
    }

    /** Pastes one entry from the history Google's keyboard keeps of everything copied. */
    async pasteFromHistory(startsWith) {
        await this.keyboardUp();
        // Until the menu is open, its Clipboard button is a word suggestion,
        // and a tap there types that word into the note. The tap that opens
        // the menu is sometimes lost, so the screen is read after it, and it
        // is made again, where the button is now, until the menu is there
        // (2026-12-24: a fixed wait failed about one time in three).
        const keyboardShows = async (label) => (await this.screenTexts()).find((n) => n.app.includes("inputmethod") && n.label === label);
        for (let tries = 0; tries < 6 && !await keyboardShows("Clipboard"); tries++) {
            const menu = await keyboardShows("Open features menu");
            if (menu) await this.tap(menu);
            await sleep(500);
        }
        await this.tapKeyboard("Clipboard");
        await sleep(300);
        const seen = await this.screenTexts();
        const entry = seen.find((n) => n.app.includes("inputmethod") && n.text.startsWith(startsWith));
        assert.ok(entry, `the keyboard's clipboard history has no entry starting ${JSON.stringify(startsWith)}; it shows ${JSON.stringify(seen.filter((n) => n.app.includes("inputmethod")).map((n) => n.text || n.label).filter(Boolean))}`);
        await this.tap(entry);
        await sleep(400);
    }

    /** The middle of the first element that shows, scrolled into sight. */
    place(selector, text = null) {
        return this.page.until(`${selector}${text ? ` "${text}"` : ""} on screen`, (selector, text) => {
            const el = [...document.querySelectorAll(selector)].find((e) => e.getClientRects().length > 0 && (text === null || e.textContent.trim() === text));
            if (!el) return null;
            el.scrollIntoView({ block: "nearest", inline: "nearest" });
            const box = el.getBoundingClientRect();
            return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        }, [selector, text]);
    }

    async tapOn(selector, text = null) {
        // a dialog slides up with the keyboard, and a tap sent to where its
        // button was a moment ago misses, so wait until it holds still. A busy
        // computer makes the slide pause on its way, so three looks in a row
        // must find the button in the same place (2026-12-18)
        let at = await this.place(selector, text);
        let still = 0;
        for (let tries = 0; tries < 30 && still < 3; tries++) {
            await sleep(150);
            const was = at;
            at = await this.place(selector, text);
            still = Math.abs(at.x - was.x) < 1 && Math.abs(at.y - was.y) < 1 ? still + 1 : 0;
        }
        await this.tap(at);
    }

    /** Where the on-screen keyboard's top edge is, or null while it is down. */
    keyboardTop() {
        return this.page.eval(() => {
            const height = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--keyboard-height"));
            return height > 0 ? innerHeight - height : null;
        });
    }

    async keyboardUp() {
        await this.page.until("the keyboard to come up", () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--keyboard-height")) > 0);
        await sleep(300);
    }

    // ---------- Obsidian's toolbar above the keyboard ----------

    async setToolbar(...commands) {
        await this.page.eval((commands) => {
            app.vault.setConfig("mobileToolbarCommands", commands);
            // the toolbar reads its list only when it comes up
            if (app.mobileToolbar.isVisible) {
                app.mobileToolbar.hide();
                app.mobileToolbar.show();
            }
        }, commands);
    }

    /**
     * Whether this Obsidian keeps the commands someone chose for the toolbar
     * in a list behind its Commands button (from 1.16) instead of showing
     * them as icons of their own.
     */
    async toolbarHasList() {
        return this.page.until("the toolbar", () => {
            const shown = [...document.querySelectorAll(".mobile-toolbar-option")].filter((el) => el.getClientRects().length > 0);
            return shown.length > 0 && { list: shown.some((el) => el.getAttribute("aria-label") === "Commands") };
        }).then(({ list }) => list);
    }

    /** Opens the list behind the Commands button. A tap made while the toolbar comes up can be lost, so it is made again. */
    async openCommandList() {
        const open = () => document.querySelector(".mobile-toolbar-list")?.getClientRects().length > 0;
        for (let tries = 0; tries < 3 && !await this.page.eval(open); tries++) {
            await this.tapOn(".mobile-toolbar-option[aria-label='Commands']");
            await sleep(1000);
        }
        await this.page.until("the list of commands", open);
    }

    /** Runs a toolbar command by its name, from its own icon or from the list. */
    async toolbar(name) {
        const icon = `.mobile-toolbar-option[aria-label$="${name}"]`;
        const shows = (icon) => document.querySelector(icon)?.getClientRects().length > 0;
        if (await this.toolbarHasList() && !await this.page.eval(shows, icon)) {
            await this.openCommandList();
            // the chosen commands come first in the list, so the first match is theirs
            const row = await this.page.until(`"${name}" in the list of commands`, (name) => [...document.querySelectorAll(".mobile-toolbar-list-item")].map((el) => el.textContent.trim()).find((text) => text.endsWith(name)), [name]);
            await this.tapOn(".mobile-toolbar-list-item", row);
        } else {
            await this.tapOn(icon);
        }
    }

    // ---------- Android's own windows ----------

    /** Every piece of text on the screen, the system's menus and the keyboard included, with where it is. */
    async screenTexts() {
        await this.adb.shell("uiautomator dump --windows /data/local/tmp/ui.xml");
        const xml = await this.adb.shell("cat /data/local/tmp/ui.xml");
        return [...xml.matchAll(/<node [^>]*>/g)].map(([node]) => {
            const read = (name) => node.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? "";
            const [left, top, right, bottom] = (read("bounds").match(/-?\d+/g) ?? [0, 0, 0, 0]).map(Number);
            return { text: read("text"), label: read("content-desc"), id: read("resource-id"), app: read("package"), x: (left + right) / 2 / this.scale, y: (top + bottom) / 2 / this.scale };
        });
    }

    /** Taps a button in one of Android's own menus. */
    async tapSystem(name) {
        let seen;
        for (let i = 0; i < 4; i++) {
            seen = await this.screenTexts();
            const button = seen.find((n) => n.text === name || n.label === name);
            if (button) return this.tap(button);
            await sleep(300);
        }
        assert.fail(`no "${name}" on the screen; there is ${JSON.stringify(seen.map((n) => n.text || n.label).filter(Boolean))}`);
    }

    // ---------- evidence ----------

    /** A picture of the whole phone screen, keyboard and all. */
    async shot(caption) {
        this.shots.push({ caption, png: (await this.adb.call("exec-out", "screencap", "-p")).toString("base64") });
    }
}
