import assert from "node:assert/strict";
import { sleep } from "../driver.mjs";

export const theme = "Popup editor";
const settings = { enablePopupEditor: true };
const sentence = "Insert a footnote into this sentence, with more words after it.\n\nAnother paragraph to click in.\n";

/** Opens the note's tab in a window of its own and works there from now on. */
export async function popOut(t) {
    await t.rememberWindows();
    await t.page.eval(() => {
        app.workspace.moveLeafToPopout(window.__live.leaf);
        window.__live.watch(window.__live.leaf.view.containerEl.ownerDocument);
    });
    t.page = await t.followNewWindow();
    // the new window shares the app, so the same helpers work from it
    await t.page.eval(() => { window.__live ??= window.opener.__live; window.app ??= window.opener.app; });
    await t.page.until("the note in the new window", () => !!document.querySelector(".cm-content"));
    await sleep(300);
}

export const checks = [
    {
        name: "the popup opens at the caret",
        settings,
        async run(t) {
            await t.note(sentence);
            await t.caret("into this| sentence");
            await t.press("numbered");
            assert.equal(await t.popup(), "");
            await t.expectText("Insert a footnote into this[^1] sentence, with more words after it.\n\nAnother paragraph to click in.\n\n[^1]: ");
            const at = await t.page.eval(() => {
                const caret = window.__live.cm().coordsAtPos(window.__live.cm().state.selection.main.head);
                const box = window.__live.popup().getBoundingClientRect();
                return { across: box.left - caret.left, below: box.top - caret.bottom };
            });
            assert.ok(Math.abs(at.across) < 30 && at.below >= -2 && at.below < 30, `the popup is ${JSON.stringify(at)} pixels from the caret`);
            await t.shot("The popup sits right under the caret, after \"this[^1]\".");
        },
    },
    {
        name: "a click elsewhere in the note closes the popup",
        settings,
        async run(t) {
            await t.note(sentence);
            await t.caret("into this| sentence");
            await t.press("numbered");
            await t.popup();
            await t.click("Another par|agraph");
            await t.popupGone();
        },
    },
    {
        name: "in a second window, a click closes the popup and so does Esc",
        settings,
        async run(t) {
            await t.note(sentence);
            await popOut(t);
            await t.caret("into this| sentence");
            await t.press("numbered");
            await t.popup();
            await t.click("Another par|agraph");
            await t.popupGone();
            await t.caret("more words| after");
            await t.press("numbered");
            await t.popup();
            await t.key("Escape");
            await t.popupGone();
        },
    },
    {
        name: "closing a second window mid-popup leaves the main window's hotkey working",
        settings,
        async run(t) {
            const main = await t.note("The main window's note.\n");
            await t.note(sentence, { newPane: true });
            await popOut(t);
            await t.caret("into this| sentence");
            await t.press("numbered");
            await t.popup();
            await t.type("few words");
            await t.main.eval(() => window.__live.leaf.view.containerEl.ownerDocument.defaultView.close());
            t.page = t.main;
            await t.switchTo(main);
            await t.forgetNotices();
            await t.caret("main window's| note");
            await t.press("numbered");
            await t.popup();
            await t.expectHas("The main window's[^1] note.", "[^1]: ");
            await sleep(2500);
            const lingering = await t.page.eval(() => [...document.querySelectorAll(".notice")].map((n) => n.textContent));
            assert.deepEqual(lingering, [], "no toast should stay up");
        },
    },
    {
        name: "undoing inside the popup is settled by at most two undos in the note (accepted quirk)",
        settings,
        async run(t) {
            await t.note(sentence);
            await t.caret("into this| sentence");
            await t.press("numbered");
            await t.popup();
            await t.type("abc");
            await sleep(700);
            await t.undo();
            assert.equal(await t.page.eval(() => window.__live.popupText()), "");
            await t.key("Escape");
            await t.popupGone();
            await t.undo();
            await t.undo();
            await t.expectLacks("abc");
        },
    },
    {
        name: "Vim: the Esc that leaves insert mode keeps the popup, the next one closes it",
        settings,
        async run(t) {
            await t.page.eval(() => app.vault.setConfig("vimMode", true));
            await t.note(sentence);
            await sleep(300);
            await t.caret("into this| sentence");
            await t.press("numbered");
            await t.popup();
            await t.type("ihey");
            assert.equal(await t.page.eval(() => window.__live.popupText()), "hey");
            await t.key("Escape");
            await sleep(400);
            assert.ok(await t.page.eval(() => !!window.__live.popup()), "the first Esc closed the popup");
            await t.key("Escape");
            await t.popupGone();
        },
    },
    {
        name: "three fast rounds each keep their own text, without a long stall",
        settings,
        async run(t) {
            await t.note("From the end of this sentence.\n");
            await t.caret("this sentence|.");
            const opens = [];
            const closes = [];
            for (const word of ["one", "two", "three"]) {
                let began = Date.now();
                await t.key("Alt+1");
                await t.popup();
                opens.push(Date.now() - began);
                await t.type(word);
                began = Date.now();
                await t.key("Alt+1");
                await t.page.until("the popup to close", () => !window.__live.popup());
                closes.push(Date.now() - began);
            }
            t.measure("slowest popup to open", Math.max(...opens));
            t.measure("slowest popup to close", Math.max(...closes));
            await t.expectText("From the end of this sentence.[^1][^2][^3]\n\n[^1]: one\n[^2]: two\n[^3]: three");
            assert.ok(Math.max(...closes) < 400, `closing took ${closes} ms`);
            assert.ok(Math.max(...opens) < 1500, `opening took ${opens} ms`);
        },
    },
    {
        name: "going to another note with the popup open leaves that note's footnotes alone",
        settings,
        async run(t) {
            const other = "Another note[^1] with a first footnote.\n\n[^1]: its own definition\n";
            const otherPath = await t.note(other);
            const path = await t.note("This note[^1] has one too.\n\n[^1]: this definition\n");
            await t.caret("This note[^|1]");
            await t.press("numbered");
            await t.popup();
            await t.key("End");
            await t.type(" typed in the popup");
            await t.quickSwitch(otherPath);
            await t.popupGone();
            assert.equal(await t.onDisk(otherPath), other);
            assert.equal(await t.onDisk(path), "This note[^1] has one too.\n\n[^1]: this definition typed in the popup\n");
        },
    },
    {
        name: "going to another note with the popup open keeps what a sync tool added to the popup's note",
        settings,
        async run(t) {
            const otherPath = await t.note("Another note.\n");
            const path = await t.note("This note[^1] has one.\n\n[^1]: this definition\n");
            await t.caret("This note[^|1]");
            await t.press("numbered");
            await t.popup();
            await t.key("End");
            await t.type(" typed in the popup");
            await t.page.eval(async (path) => app.vault.adapter.write(path, `Added elsewhere.\n\n${await app.vault.adapter.read(path)}`), path);
            await sleep(1500);
            await t.quickSwitch(otherPath);
            await t.popupGone();
            assert.equal(await t.onDisk(path), "Added elsewhere.\n\nThis note[^1] has one.\n\n[^1]: this definition typed in the popup\n");
        },
    },
    {
        name: "the popup's own save two seconds after typing keeps what a sync tool added, and typing goes on where it was",
        settings,
        async run(t) {
            const path = await t.note("This note[^1] has one.\n\n[^1]: this definition\n");
            await t.caret("This note[^|1]");
            await t.press("numbered");
            await t.popup();
            await t.key("End");
            await t.type(" typed");
            await t.page.eval(async (path) => app.vault.adapter.write(path, `Added elsewhere.\n\n${await app.vault.adapter.read(path)}`), path);
            // past the embed's two-second timer, which writes the note
            await sleep(3500);
            assert.equal(await t.onDisk(path), "Added elsewhere.\n\nThis note[^1] has one.\n\n[^1]: this definition typed\n");
            await t.type(" in the popup");
            await t.press("numbered");
            await t.popupGone();
            await t.expectText("Added elsewhere.\n\nThis note[^1] has one.\n\n[^1]: this definition typed in the popup\n");
            // Obsidian 1.15 left the last words out of the file until the tab was left
            assert.equal(await t.onDisk(path), "Added elsewhere.\n\nThis note[^1] has one.\n\n[^1]: this definition typed in the popup\n");
        },
    },
    {
        name: "a sync tool's change during a pause in the popup leaves the caret where it was",
        settings,
        async run(t) {
            const path = await t.note("This note[^1] has one.\n\n[^1]: this definition\n");
            await t.caret("This note[^|1]");
            await t.press("numbered");
            await t.popup();
            await t.key("End");
            await t.type(" typed");
            // past the embed's own save, after which it reads the note again when it changes
            await sleep(3000);
            await t.page.eval(async (path) => app.vault.adapter.write(path, `Added elsewhere.\n\n${await app.vault.adapter.read(path)}`), path);
            await sleep(1500);
            await t.type(" after a pause");
            await t.press("numbered");
            await t.popupGone();
            await t.expectText("Added elsewhere.\n\nThis note[^1] has one.\n\n[^1]: this definition typed after a pause\n");
        },
    },
    {
        name: "an empty last line in the popup stays when a sync tool changes the note, and typing goes on there",
        settings,
        async run(t) {
            const path = await t.note("Oysters filter water[^1] all day.\n\n[^1]: First point.\n");
            await t.caret("Oysters filter water[^|1]");
            await t.press("numbered");
            await t.popup();
            await t.key("End");
            await t.key("Enter");
            // past the embed's own save, after which it reads the note again when it changes
            await sleep(3000);
            await t.page.eval(async (path) => app.vault.adapter.write(path, `Added on my phone.\n\n${await app.vault.adapter.read(path)}`), path);
            await sleep(1500);
            await t.type("Second point.");
            await t.key("Escape");
            await t.popupGone();
            assert.match(await t.onDisk(path), /^Added on my phone\.\n\nOysters filter water\[\^1\] all day\.\n\n\[\^1\]: First point\.\n(\t| {4})Second point\.\n$/);
        },
    },
    {
        name: "the same in a quoted footnote with Windows line endings",
        settings,
        async run(t) {
            const path = await t.note("This note[^1] has one.\n\n> [^1]: one\n");
            await t.page.eval((path) => app.vault.adapter.write(path, "This note[^1] has one, from Windows.\r\n\r\n> [^1]: one\r\n"), path);
            await t.page.until("the Windows line endings", () => app.workspace.activeLeaf.view.data.includes("\r\n"));
            await t.caret("This note[^|1]");
            await t.press("numbered");
            await t.popup();
            await t.key("End");
            await t.key("Enter");
            await sleep(3000);
            await t.page.eval(async (path) => app.vault.adapter.write(path, `Added elsewhere.\r\n\r\n${await app.vault.adapter.read(path)}`), path);
            await sleep(1500);
            await t.type("two");
            await t.key("Escape");
            await t.popupGone();
            assert.match(await t.onDisk(path), /^Added elsewhere\.\r\n\r\nThis note\[\^1\] has one, from Windows\.\r\n\r\n> \[\^1\]: one\r\n(\t| {4})two\r\n$/);
        },
    },
    {
        name: "an empty last line that a sync tool takes out of the footnote goes from the popup too",
        settings,
        async run(t) {
            const path = await t.note("This note[^1] has one.\n\n[^1]: one\n");
            await t.caret("This note[^|1]");
            await t.press("numbered");
            await t.popup();
            await t.key("End");
            await t.key("Enter");
            await sleep(3000);
            await t.page.eval((path) => app.vault.adapter.write(path, "This note[^1] has one.\n\n[^1]: one\n"), path);
            await sleep(1500);
            assert.equal(await t.page.eval(() => window.__live.popupText()), "one");
            await t.type(" two");
            await t.key("Escape");
            await t.popupGone();
            assert.equal(await t.onDisk(path), "This note[^1] has one.\n\n[^1]: one two\n");
        },
    },
    {
        name: "undo in the popup never brings back the text from before a sync tool changed it",
        settings,
        async run(t) {
            const path = await t.note("This note[^1] has one.\n\n[^1]: Year 2025\n");
            await t.caret("This note[^|1]");
            await t.press("numbered");
            await t.popup();
            await t.key("End");
            await t.page.eval(async (path) => app.vault.adapter.write(path, "This note[^1] has one.\n\n[^1]: Year 2026\n"), path);
            await t.page.until("the change in the popup", () => window.__live.popup().querySelector(".cm-content").innerText.includes("2026"));
            // right after it, since the editor undoes edits close in time as one
            await t.type(", spring");
            await t.key("Mod+Z");
            await t.key("Mod+Z");
            await t.type(".");
            await t.press("numbered");
            await t.popupGone();
            await t.expectText("This note[^1] has one.\n\n[^1]: Year 2026.\n");
        },
    },
    {
        name: "typing on in the popup after a sync tool's change, then going to another note, keeps both",
        settings,
        async run(t) {
            const otherPath = await t.note("Another note.\n");
            const path = await t.note("This note[^1] has one.\n\n[^1]: this definition\n");
            await t.caret("This note[^|1]");
            await t.press("numbered");
            await t.popup();
            await t.key("End");
            await t.type(" typed");
            await t.page.eval(async (path) => app.vault.adapter.write(path, `Added elsewhere.\n\n${await app.vault.adapter.read(path)}`), path);
            await sleep(700);
            await t.type(" in the popup");
            await t.quickSwitch(otherPath);
            await t.popupGone();
            assert.equal(await t.onDisk(path), "Added elsewhere.\n\nThis note[^1] has one.\n\n[^1]: this definition typed in the popup\n");
        },
    },
    {
        name: "Enter in the popup, a pause for its own save, and typing on leave no empty lines behind",
        settings,
        async run(t) {
            const path = await t.note("This note[^1] has one.\n\n[^1]: one\n\nLast line.\n");
            await t.caret("This note[^|1]");
            await t.press("numbered");
            await t.popup();
            await t.key("End");
            await t.key("Enter");
            await sleep(2600);
            await t.type("two");
            await t.key("Enter");
            await sleep(2600);
            await t.type("three");
            await t.key("Escape");
            await t.popupGone();
            assert.match(await t.onDisk(path), /^This note\[\^1\] has one\.\n\n\[\^1\]: one\n(\t| {4})two\n(\t| {4})three\n\nLast line\.\n$/);
        },
    },
    {
        name: "closing the popup right after a sync tool's change keeps both, and Enter before closing leaves one empty line",
        settings,
        async run(t) {
            const path = await t.note("This note[^1] has one.\n\n[^1]: one\n\nLast line.\n");
            await t.caret("This note[^|1]");
            await t.press("numbered");
            await t.popup();
            await t.key("End");
            await t.type(" typed");
            await t.key("Enter");
            await t.page.eval(async (path) => app.vault.adapter.write(path, `Added elsewhere.\n\n${await app.vault.adapter.read(path)}`), path);
            await t.key("Escape");
            await t.popupGone();
            const both = /^Added elsewhere\.\n\nThis note\[\^1\] has one\.\n\n\[\^1\]: one typed\n(\t| {4})\n\nLast line\.\n$/;
            assert.match(await t.onDisk(path), both);
        },
    },
    {
        name: "in a note with Windows line endings the popup opens as fast as in any other, for an old footnote and a new one",
        settings,
        async run(t) {
            const path = await t.note("This note[^1] has one.\n\n[^1]: one\n");
            await t.page.eval((path) => app.vault.adapter.write(path, "This note[^1] has one, from Windows.\r\n\r\n[^1]: one\r\n"), path);
            await t.page.until("the Windows line endings", () => app.workspace.activeLeaf.view.data.includes("\r\n"));
            await t.caret("This note[^|1]");
            let began = Date.now();
            await t.press("numbered");
            await t.popup();
            const old = Date.now() - began;
            await t.key("End");
            await t.type(" typed");
            await t.key("Escape");
            await t.popupGone();
            await t.caret("from Windows|.");
            began = Date.now();
            await t.press("numbered");
            await t.popup();
            const fresh = Date.now() - began;
            await t.type("two");
            await t.key("Escape");
            await t.popupGone();
            t.measure("popup on an old footnote", old);
            t.measure("popup on a new footnote", fresh);
            await t.expectText("This note[^1] has one, from Windows.[^2]\n\n[^1]: one typed\n[^2]: two\n");
            assert.ok(Math.max(old, fresh) < 1500, `opening took ${old} and ${fresh} ms`);
        },
    },
];
