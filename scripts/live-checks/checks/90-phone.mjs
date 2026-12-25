// The phone sheet, done on an Android emulator with real taps, long presses,
// selection handles, and Google's keyboard. They run with --phone.

import assert from "node:assert/strict";
import { sleep } from "../driver.mjs";
import { VAULT } from "../phone-app.mjs";

export const theme = "Phone";
export const phone = true;

const PLUGIN = "obsidian-footnotes:";
const ALL_COMMANDS = ["insert-autonumbered-footnote", "insert-named-footnote", "insert-inline-footnote", "paste-inline-footnote", "rename-footnote", "delete-footnote", "convert-inline-to-normal", "convert-normal-to-inline", "set-footnote-prefix", "lint-footnotes"].map((id) => PLUGIN + id);

const phrase = "a phrase with its own footnote[^carry]";
const fixture = [
    "Fixture reference[^menu] for the long-press check.", "",
    "An inline footnote^[an inline note] and a normal one[^convert].", "",
    `Take ${phrase} and the rest.`, "",
    "[^menu]: the definition to rename", "[^convert]: a normal note", "[^carry]: only the carry fixture uses this one", "",
].join("\n");
const carryLine = `Take ${phrase} and the rest.`;
const carryDefinition = "[^carry]: only the carry fixture uses this one";

/** Opens the fixture with the keyboard up and the named commands on the toolbar. */
async function open(t, { toolbar = [], text = fixture } = {}) {
    await t.setToolbar("editor:undo", ...toolbar);
    const path = await t.note(text);
    await t.tap(await t.point(`${text.slice(0, 5)}|${text.split("\n")[0].slice(5)}`));
    await t.keyboardUp();
    return path;
}

/** Every toast on screen lies inside the phone's width and shows all its text. */
async function toastFits(t, caption) {
    const boxes = await t.page.until("the toast on screen", () => {
        const all = [...document.querySelectorAll(".notice")].map((el) => {
            const box = el.getBoundingClientRect();
            return { left: box.left, right: box.right, cut: el.scrollWidth > el.clientWidth + 1, text: el.textContent };
        });
        return all.length > 0 && all;
    });
    for (const box of boxes) {
        assert.ok(box.left >= 0 && box.right <= 400 && !box.cut, `the toast runs off the screen: ${JSON.stringify(box)}`);
    }
    await t.shot(caption);
}

/** Copies another word, so the phrase is no longer the newest thing on the clipboard. */
async function copyAnotherWord(t) {
    await t.selectByHand("Fixture");
    await t.tapSystem("Copy");
    await sleep(200);
}

const sheet = (t) => t.page.eval(() => {
    const modal = document.querySelector(".modal");
    const box = (el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return { left: Math.round(left), top: Math.round(top), right: Math.round(right), bottom: Math.round(bottom) };
    };
    const style = getComputedStyle(modal);
    return {
        ...box(modal),
        corner: parseFloat(style.borderTopLeftRadius),
        closeCross: [...modal.querySelectorAll(".modal-close-button")].some((el) => el.getClientRects().length > 0 && getComputedStyle(el).display !== "none"),
        field: box(modal.querySelector("input, textarea")),
        error: box(modal.querySelector(".footnote-shortcut-prefix-error") ?? modal),
        buttons: [...modal.querySelectorAll("button")].filter((el) => el.getClientRects().length > 0 && el.textContent).map((el) => ({ text: el.textContent, ...box(el) })),
    };
});

/** The popup's label and its text: size and height on the screen. */
const popupLine = (t) => t.page.eval(() => {
    const popup = window.__live.popup();
    const label = popup.querySelector(".footnote-shortcut-popup-label");
    const line = popup.querySelector(".cm-content .cm-line");
    const range = document.createRange();
    range.selectNodeContents(line);
    return {
        label: label.textContent.trim(),
        sizes: [getComputedStyle(label).fontSize, getComputedStyle(line).fontSize],
        apart: Math.abs(label.getBoundingClientRect().top - line.getBoundingClientRect().top),
        sideBySide: range.getClientRects()[0].left >= label.getBoundingClientRect().right - 1,
    };
});

/** A sync app's write: another app changes the note's file in the phone's storage, and Obsidian finds out by itself. */
async function writeAsAnotherApp(t, path, text) {
    const encoded = Buffer.from(text).toString("base64");
    await t.adb.shell(`echo ${encoded} | base64 -d > '${VAULT}/${path}'`);
}

const readAsAnotherApp = async (t, path) => (await t.adb.call("shell", `cat '${VAULT}/${path}'`)).toString();

const numbered = "Numbered footnote (insert / navigate)";

/** Opens a note, presses the toolbar button on its "[^1]", and types at the end of the popup's text. */
async function typeInPopup(t, text, words, toolbar = []) {
    const path = await open(t, { toolbar: [`${PLUGIN}insert-autonumbered-footnote`, ...toolbar], text });
    await t.caret("This note[^|1]");
    await t.toolbar(numbered);
    await t.popup();
    await typeWords(t, words);
    return path;
}

async function typeWords(t, words) {
    await t.adb.shell(`input keyevent KEYCODE_MOVE_END; input text '${words.replaceAll(" ", "%s")}'`);
    await t.page.until("the typed words in the popup", (words) => window.__live.popupText()?.includes(words), [words]);
}

export const checks = [
    {
        name: "the dialogs are bottom sheets like Obsidian's Rename heading, clear of the keyboard",
        settings: { enableFootnotePrefix: true },
        async run(t) {
            await open(t, { toolbar: [`${PLUGIN}set-footnote-prefix`, `${PLUGIN}rename-footnote`, "editor:rename-heading"], text: `# A heading\n\n${fixture}` });
            await t.caret("# A head|ing");
            await t.toolbar("Rename this heading...");
            await t.page.until("Obsidian's own dialog", () => !!document.querySelector(".modal input, .modal textarea"));
            await sleep(500);
            const own = await sheet(t);
            await t.shot("For comparison: Obsidian's own Rename heading sheet.");
            await t.tapOn(".modal button", "Cancel");
            await t.page.until("the sheet to close", () => !document.querySelector(".modal"));

            for (const { command, title, button } of [
                { command: "Set footnote prefix", title: "Set footnote prefix", button: "Save" },
                { command: "Rename footnote", title: "Rename footnote", button: "Rename" },
            ]) {
                await t.caret("[^me|nu] for");
                await t.keyboardUp();
                await t.toolbar(command);
                assert.equal((await t.dialog()).title, title);
                await t.keyboardUp();
                await t.fill("two words");
                await t.tapOn(".modal button", button);
                await t.page.until("the error under the field", () => document.querySelector(".footnote-shortcut-prefix-error").textContent !== "");
                await t.keyboardUp();
                const ours = await sheet(t);
                const keyboard = await t.keyboardTop();
                assert.deepEqual([ours.left, ours.right, ours.bottom, ours.corner, ours.closeCross], [own.left, own.right, own.bottom, own.corner, own.closeCross], "the sheet should have the shape of Obsidian's own");
                assert.ok(ours.corner > 0 && !ours.closeCross, "rounded corners, no cross");
                assert.deepEqual(ours.buttons.map((b) => b.text), [button, "Cancel"]);
                assert.ok(ours.buttons[1].top >= ours.buttons[0].bottom, "Cancel should sit under the main button");
                for (const part of [ours.field, ours.error, ...ours.buttons]) assert.ok(part.top >= 0 && part.bottom <= keyboard, `hidden behind the keyboard: ${JSON.stringify(part)}, keyboard from ${keyboard}`);
                await t.shot(`${title}: a bottom sheet with its error showing, everything above the keyboard.`);
                await t.tapOn(".modal button", "Cancel");
                await t.dialogGone();
            }
        },
    },
    {
        name: "a long press on a reference offers only Obsidian's own item, and Rename footnote then opens prefilled",
        async run(t) {
            await open(t, { toolbar: [`${PLUGIN}rename-footnote`] });
            await t.longPress(await t.point("[^me|nu] for"));
            await t.page.until("the menu", () => !!document.querySelector(".menu .menu-item-title"));
            await sleep(300);
            assert.deepEqual(await t.page.eval(() => [...document.querySelectorAll(".menu .menu-item-title")].map((el) => el.textContent)), ["Delete footnote and reference"]);
            await t.shot("Long press on a reference: Obsidian's menu with its one item.");
            await t.backUntilGone(".menu");
            await t.page.eval(() => window.__live.view().editor.focus());
            await t.toolbar("Rename footnote");
            assert.equal((await t.dialog()).value, "menu");
            await t.keyboardUp();
            await t.tapOn(".modal button", "Cancel");
            await t.dialogGone();
        },
    },
    {
        name: "a long press on a definition's label opens no menu, and with the caret in the label Rename footnote opens prefilled",
        async run(t) {
            await open(t, { toolbar: [`${PLUGIN}rename-footnote`] });
            await t.longPress(await t.point("[^me|nu]: the"));
            await sleep(800);
            assert.equal(await t.page.eval(() => document.querySelectorAll(".menu").length), 0);
            // the long press selected the label's word outside the text being
            // edited, which put the keyboard and the toolbar away
            assert.equal(await t.page.eval(() => document.getSelection().toString()), "menu");
            await t.caret("[^me|nu]: the");
            await t.tap(await t.point("the defi|nition"));
            await t.keyboardUp();
            await t.caret("[^me|nu]: the");
            await t.toolbar("Rename footnote");
            assert.equal((await t.dialog()).value, "menu");
            await t.keyboardUp();
            await t.tapOn(".modal button", "Cancel");
            await t.dialogGone();
        },
    },
    {
        name: "a refused name keeps the keyboard up, the field focused, and its text selected",
        async run(t) {
            await open(t, { toolbar: [`${PLUGIN}rename-footnote`] });
            await t.caret("[^me|nu] for");
            await t.toolbar("Rename footnote");
            await t.dialog();
            await t.keyboardUp();
            await t.fill("two words");
            await t.tapOn(".modal button", "Rename");
            await t.page.until("the error", () => document.querySelector(".footnote-shortcut-prefix-error").textContent !== "");
            await t.keyboardUp();
            const { selected, value } = await t.dialog();
            assert.deepEqual([value, selected], ["two words", "two words"]);
            // typed at once, with no tap first
            await t.adb.shell("input text menu2");
            await t.page.until("the typed name", () => document.activeElement?.value === "menu2");
            await t.tapOn(".modal button", "Rename");
            await t.expectHas("reference[^menu2] for", "[^menu2]: the definition");
        },
    },
    {
        name: "Delete footnote everywhere from the toolbar, after a long press",
        async run(t) {
            await open(t, { toolbar: [`${PLUGIN}delete-footnote`] });
            await t.longPress(await t.point("[^me|nu] for"));
            await sleep(500);
            await t.backUntilGone(".menu");
            await t.page.eval(() => window.__live.view().editor.focus());
            await t.toolbar("Delete footnote everywhere");
            await t.expectHas("Fixture reference for the long-press check.");
            await t.expectLacks("[^menu]");
            await toastFits(t, "The toast after Delete footnote everywhere.");
            await t.toolbar("Undo");
            await t.expectText(fixture);
        },
    },
    {
        name: "both convert commands from the toolbar, each toast inside the screen, and undo",
        async run(t) {
            await open(t, { toolbar: [`${PLUGIN}convert-inline-to-normal`, `${PLUGIN}convert-normal-to-inline`] });
            await t.toolbar("Convert inline footnotes to normal footnotes");
            await t.expectNotice("Converted 1 inline footnote into 1 normal footnote.");
            await t.expectLacks("^[an inline note]");
            await toastFits(t, "Convert inline to normal.");
            await t.toolbar("Undo");
            await t.expectText(fixture);
            await t.forgetNotices();
            await t.toolbar("Convert normal footnotes to inline footnotes");
            await t.expectHas("reference^[the definition to rename]", "one^[a normal note]");
            await t.expectNotice("Converted 3 footnotes into inline footnotes at 3 references.");
            await toastFits(t, "Convert normal to inline.");
            await t.toolbar("Undo");
            await t.expectText(fixture);
        },
    },
    {
        name: "Copy and Paste from Android's menu carry the definition into another note",
        async run(t) {
            await open(t);
            await t.selectByHand(phrase);
            await t.tapSystem("Copy");
            await t.note("Scratch note\n\n\n");
            await t.forgetNotices();
            await t.caret("note|");
            await t.tap(await t.point("note|"));
            await t.longPress(await t.point("Scr|atch"));
            await t.tapSystem("Paste");
            await t.expectHas(phrase, carryDefinition);
            await t.expectLacks("Scratch");
            await t.expectNotice(/^Pasted with 1 footnote definition/);
            await toastFits(t, "The paste toast.");
        },
    },
    {
        name: "the same from the keyboard's clipboard history",
        async run(t) {
            await open(t);
            await t.selectByHand(phrase);
            await t.tapSystem("Copy");
            await copyAnotherWord(t);
            await t.note("Scratch: \n");
            await t.forgetNotices();
            await t.caret("Scratch: |");
            await t.pasteFromHistory("a phrase with its own");
            await t.expectText(`Scratch: ${phrase}\n\n${carryDefinition}`);
            await t.expectNotice(/^Pasted with 1 footnote definition/);
            await toastFits(t, "A paste from the keyboard's clipboard history.");
        },
    },
    {
        name: "a whole line from the clipboard history lands as a line of its own",
        async run(t) {
            await open(t, { toolbar: ["editor:copy"] });
            // the line and its line break, as the handles select it when the
            // second one is dragged to the start of the next line
            await t.select(`${carryLine}\n`);
            await t.toolbar("Copy");
            await copyAnotherWord(t);
            await t.note("first line\nsecond line\n");
            await t.caret("|second line");
            await t.pasteFromHistory("Take a phrase");
            await t.expectText(`first line\n${carryLine}\nsecond line\n\n${carryDefinition}`);
        },
    },
    {
        name: "a cut pasted straight back from the clipboard history restores the note",
        async run(t) {
            await open(t);
            await t.selectByHand(phrase);
            await t.tapSystem("Cut");
            await t.expectLacks(phrase, carryDefinition);
            await t.forgetNotices();
            await t.pasteFromHistory("a phrase with its own");
            await t.expectText(fixture);
            await t.expectNoNotice();
        },
    },
    {
        name: "Cut from Android's menu takes the definition along, and one undo brings both back",
        async run(t) {
            await open(t);
            await t.selectByHand(phrase);
            await t.tapSystem("Cut");
            await t.expectHas("Take  and the rest.");
            await t.expectLacks("[^carry]");
            await t.toolbar("Undo");
            await t.expectText(fixture);
        },
    },
    {
        name: "Obsidian's own Cut, Copy, and Paste toolbar buttons carry definitions too",
        async run(t) {
            const path = await open(t, { toolbar: ["editor:cut", "editor:copy", "editor:paste"] });
            // selected without the handles, which the checks of Android's menu drag
            await t.select(phrase);
            await t.toolbar("Copy");
            await t.note("Scratch: \n");
            await t.tap(await t.point("Scr|atch: "));
            await t.keyboardUp();
            await t.caret("Scratch: |");
            await t.toolbar("Paste");
            await t.expectText(`Scratch: ${phrase}\n\n${carryDefinition}`);
            await t.reopen(path);
            await t.select(phrase);
            await t.toolbar("Cut");
            await t.expectLacks("[^carry]");
            await t.toolbar("Undo");
            await t.expectText(fixture);
        },
    },
    {
        name: "Cut does nothing in Reading view",
        async run(t) {
            await open(t, { toolbar: ["editor:cut"] });
            await t.selectByHand(phrase);
            await t.tapOn(".view-action[aria-label^='Current view: editing']");
            await t.page.until("Reading view", () => window.__live.view().getMode() === "preview");
            await sleep(500);
            const shows = await t.page.eval(() => document.querySelector(".mobile-toolbar-option[aria-label$='Cut']")?.getClientRects().length > 0);
            t.measures.push(`the toolbar ${shows ? "shows" : "is hidden"} in Reading view`);
            if (shows) await t.toolbar("Cut");
            // the command itself, for a tap that lands while the toolbar is leaving
            await t.page.eval(() => app.commands.executeCommandById("editor:cut"));
            await sleep(300);
            assert.equal(await t.text(), fixture);
        },
    },
    {
        name: "a cut inside a table cell takes only the cell's text",
        async run(t) {
            const table = `${carryLine}\n\n| plain cell | other cell |\n| --- | --- |\n| more | text |\n\n${carryDefinition}\n`;
            for (const how of ["toolbar", "menu"]) {
                await open(t, { toolbar: ["editor:cut"], text: table });
                await t.select(phrase);
                await t.selectCell(".cm-table-widget th", "plain", "cell");
                if (how === "toolbar") await t.toolbar("Cut");
                else await t.tapSystem("Cut");
                await t.page.until("the cell to empty", () => !window.__live.view().editor.getValue().includes("plain cell"));
                await t.expectHas(carryLine, carryDefinition, "other cell", "more");
                await t.shot(`A cut inside a table cell, from the ${how}: only the cell is empty.`);
            }
        },
    },
    {
        name: "a refused paste from the clipboard history leaves the note as it was",
        async run(t) {
            await open(t);
            await t.selectByHand(phrase);
            await t.tapSystem("Copy");
            await copyAnotherWord(t);
            await t.forgetNotices();
            await t.caret("[^menu]: the definition to rename|");
            await t.pasteFromHistory("a phrase with its own");
            await t.expectNotice("Nothing was pasted: footnotes can't be nested inside other footnotes.");
            await toastFits(t, "The refused paste.");
            await t.expectText(fixture);
        },
    },
    {
        name: "a list item selected with the handles becomes a footnote and keeps its bullet",
        settings: { enablePopupEditor: false },
        async run(t) {
            const list = "- First point\n- Second point\n- Third point\n\nEnd of the list.\n";
            await open(t, { toolbar: [`${PLUGIN}insert-autonumbered-footnote`], text: list });
            await t.selectByHand("Second point");
            await t.toolbar("Numbered footnote (insert / navigate)");
            await t.expectText("- First point\n- [^1]\n- Third point\n\nEnd of the list.\n\n[^1]: Second point");
        },
    },
    {
        name: "the popup's label and text share one line and one size, in the default theme and in Minimal",
        settings: { enablePopupEditor: true },
        async run(t) {
            for (const look of ["", "Minimal"]) {
                await t.theme(look);
                await open(t, { toolbar: [`${PLUGIN}insert-autonumbered-footnote`] });
                await t.caret("reference[^me|nu]");
                await t.toolbar("Numbered footnote (insert / navigate)");
                assert.equal(await t.popup(), "the definition to rename");
                await sleep(300);
                const line = await popupLine(t);
                assert.equal(line.label, "[^menu]:");
                assert.equal(line.sizes[0], line.sizes[1], "label and text should be the same size");
                assert.ok(line.apart < 4 && line.sideBySide, `label and text should share a line: ${JSON.stringify(line)}`);
                await t.shot(`The popup in ${look || "the default theme"}.`);
                await t.toolbar("Numbered footnote (insert / navigate)");
                await t.popupGone();
            }
        },
    },
    {
        name: "in Minimal, the prefix sheet draws no box around the field or the buttons",
        settings: { enableFootnotePrefix: true },
        async run(t) {
            await t.theme("Minimal");
            await open(t, { toolbar: [`${PLUGIN}set-footnote-prefix`] });
            await t.toolbar("Set footnote prefix");
            await t.dialog();
            await sleep(400);
            const boxed = await t.page.eval(() => {
                const modal = document.querySelector(".modal");
                const found = [];
                for (const start of modal.querySelectorAll("input, button")) {
                    for (let el = start.parentElement; el && el !== modal; el = el.parentElement) {
                        const style = getComputedStyle(el);
                        const border = ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(style[`border${side}Width`]) > 0 && style[`border${side}Style`] !== "none" && !/, 0\)$/.test(style[`border${side}Color`]));
                        const outline = parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== "none";
                        if (border || outline || style.boxShadow !== "none") found.push(el.className);
                    }
                }
                return found;
            });
            assert.deepEqual(boxed, []);
            await t.shot("Minimal theme: the Set footnote prefix sheet, with only the field's own border.");
            await t.tapOn(".modal button", "Cancel");
            await t.dialogGone();
        },
    },
    {
        name: "fast popup rounds: every definition ends up with exactly its own text",
        settings: { enablePopupEditor: true },
        async run(t) {
            await t.page.eval(() => {
                window.__liveErrors = [];
                window.addEventListener("error", (event) => window.__liveErrors.push(event.message));
                window.addEventListener("unhandledrejection", (event) => window.__liveErrors.push(String(event.reason)));
            });
            await open(t, { toolbar: [`${PLUGIN}insert-autonumbered-footnote`], text: "A line to press on.\n\nAnother.\n" });
            await t.caret("press on.|");
            const name = "Numbered footnote (insert / navigate)";
            const button = await t.toolbarHasList() ? null : await t.place(`.mobile-toolbar-option[aria-label$='${name}']`);
            const press = () => button ? t.adb.shell(`input tap ${Math.round(button.x * t.scale)} ${Math.round(button.y * t.scale)}`) : t.toolbar(name);
            for (const word of ["first", "second", "third"]) {
                await press();
                await t.popup();
                await t.adb.shell(`input text ${word}`);
                await press();
                await t.popupGone();
            }
            await t.expectHas("press on.[^1][^2][^3]", "[^1]: first\n[^2]: second\n[^3]: third");
            assert.deepEqual(await t.page.eval(() => window.__liveErrors.splice(0)), []);
        },
    },
    {
        name: "typing on in the popup after a sync app's change, then going to another note, keeps both",
        settings: { enablePopupEditor: true },
        async run(t) {
            const other = "Another note[^1] with a first footnote.\n\n[^1]: its own definition\n";
            const otherPath = await t.note(other);
            const path = await typeInPopup(t, "This note[^1] has one.\n\n[^1]: this definition\n", " typed", ["switcher:open"]);
            await writeAsAnotherApp(t, path, `Added elsewhere.\n\n${await readAsAnotherApp(t, path)}`);
            await sleep(700);
            await typeWords(t, " in the popup");
            await t.toolbar("Open quick switcher");
            await t.page.until("the quick switcher", () => document.activeElement?.matches(".prompt input"));
            await t.adb.shell(`input text '${otherPath.replace(/\.md$/, "").replaceAll(" ", "%s")}'`);
            await t.tapOn(".prompt .suggestion-item .suggestion-title", otherPath.replace(/\.md$/, ""));
            await t.showsNote(otherPath);
            await t.popupGone();
            await sleep(2500);
            assert.equal(await readAsAnotherApp(t, path), "Added elsewhere.\n\nThis note[^1] has one.\n\n[^1]: this definition typed in the popup\n");
            assert.equal(await readAsAnotherApp(t, otherPath), other);
        },
    },
    {
        name: "leaving Obsidian for the home screen with the popup open, and a sync there meanwhile, loses nothing",
        settings: { enablePopupEditor: true },
        async run(t) {
            const path = await typeInPopup(t, "This note[^1] has one.\n\n[^1]: this definition\n", " typed");
            await t.adb.shell("input keyevent KEYCODE_HOME");
            await sleep(3500);
            const away = await readAsAnotherApp(t, path);
            await writeAsAnotherApp(t, path, `Added elsewhere.\n\n${away}`);
            await sleep(500);
            await t.adb.shell("monkey -p md.obsidian -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1");
            await sleep(2000);
            assert.equal(away, "This note[^1] has one.\n\n[^1]: this definition typed\n", "the file while Obsidian was away");
            if (await t.page.eval(() => !!window.__live.popup())) {
                await t.toolbar(numbered);
                await t.popupGone();
            }
            await sleep(2500);
            assert.equal(await readAsAnotherApp(t, path), "Added elsewhere.\n\nThis note[^1] has one.\n\n[^1]: this definition typed\n");
            await t.expectText("Added elsewhere.\n\nThis note[^1] has one.\n\n[^1]: this definition typed\n");
        },
    },
    {
        name: "in a note with Windows line endings the popup opens without the two-second wait",
        settings: { enablePopupEditor: true },
        async run(t) {
            const path = await open(t, { toolbar: [`${PLUGIN}insert-autonumbered-footnote`], text: "This note[^1] has one.\n\n[^1]: one\n" });
            await writeAsAnotherApp(t, path, "This note[^1] has one, from Windows.\r\n\r\n[^1]: one\r\n");
            await t.page.until("the Windows line endings", () => window.__live.view().data.includes("\r\n"), [], undefined, 10_000);
            await t.caret("This note[^|1]");
            // timed inside the app, because the taps themselves take seconds here
            await t.page.eval(() => {
                window.__opened = null;
                const run = app.commands.executeCommandById;
                app.commands.executeCommandById = function (id, ...rest) {
                    const began = performance.now();
                    const look = () => window.__live.popup()?.querySelector(".cm-content") ? (window.__opened = performance.now() - began) : setTimeout(look, 10);
                    app.commands.executeCommandById = run;
                    look();
                    return run.call(this, id, ...rest);
                };
            });
            await t.toolbar(numbered);
            await t.popup();
            const took = Math.round(await t.page.until("the popup's editor", () => window.__opened));
            t.measure("popup in a note with Windows line endings", took);
            assert.ok(took < 1500, `opening took ${took} ms`);
            await t.toolbar(numbered);
            await t.popupGone();
        },
    },
    {
        name: "every command has its own toolbar icon, and the popup stays open when one is tapped",
        settings: { enablePopupEditor: true, enableFootnotePrefix: true },
        async run(t) {
            await open(t, { toolbar: ALL_COMMANDS });
            const list = await t.toolbarHasList();
            if (list) await t.openCommandList();
            const icons = await t.page.eval((buttons) => [...document.querySelectorAll(buttons)].map((el) => {
                const svg = el.querySelector("svg");
                const box = svg?.getBoundingClientRect();
                return { name: el.getAttribute("aria-label") ?? el.textContent, drawing: svg?.innerHTML ?? "", width: box?.width ?? 0 };
            }).filter(({ name }) => name.startsWith("Footnote Shortcut")), list ? ".mobile-toolbar-list-item" : ".mobile-toolbar-option");
            assert.equal(icons.length, ALL_COMMANDS.length);
            for (const icon of icons) assert.ok(icon.width >= 16 && icon.drawing.length > 20, `no icon for ${icon.name}`);
            assert.equal(new Set(icons.map((icon) => icon.drawing)).size, icons.length, "two commands share an icon");
            await t.shot("The plugin's icons on the toolbar, first half.");
            await t.place(list ? ".mobile-toolbar-list-item" : ".mobile-toolbar-option[aria-label$='Set footnote prefix']", list ? "Footnote Shortcut: Set footnote prefix" : null);
            await t.shot("The plugin's icons on the toolbar, second half.");
            if (list) await t.tapOn(".mobile-toolbar-option[aria-label='Commands']");
            await t.caret("reference[^me|nu]");
            await t.toolbar("Numbered footnote (insert / navigate)");
            await t.popup();
            await t.adb.shell("input text X");
            await t.page.until("the typed letter", () => window.__live.popupText().includes("X"));
            await t.toolbar("Undo");
            await t.page.until("the undo", () => !window.__live.popupText()?.includes("X"));
            assert.ok(await t.page.eval(() => !!window.__live.popup()), "the popup should stay open");
            await t.toolbar("Numbered footnote (insert / navigate)");
            await t.popupGone();
        },
    },
    {
        name: "the settings page reads well at phone width",
        async run(t) {
            await open(t);
            await t.page.eval(() => {
                app.setting.open();
                app.setting.openTabById("obsidian-footnotes");
            });
            await t.page.until("the settings", () => [...document.querySelectorAll(".setting-item-name")].some((el) => el.textContent === "Placement relative to punctuation"));
            await t.page.eval(() => document.activeElement.blur());
            await t.page.until("the plugin's page to slide in", () => {
                const el = [...document.querySelectorAll(".setting-item-name")].find((e) => e.textContent === "Edit footnotes in a popup");
                const box = el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(box.left + 5, box.top + 5));
            });
            await sleep(500);
            const lists = await t.page.eval(() => [...document.querySelectorAll(".footnote-setting-list")].map((el) => {
                const { right } = el.getBoundingClientRect();
                return { of: el.closest(".setting-item").querySelector(".setting-item-name").textContent, indent: parseFloat(getComputedStyle(el).paddingLeft), right, cut: el.scrollWidth > el.clientWidth + 1 };
            }));
            assert.ok(lists.length >= 4, `expected four lists, found ${JSON.stringify(lists)}`);
            for (const list of lists) assert.ok(list.indent <= 32 && list.right <= 400 && !list.cut, `a list does not fit: ${JSON.stringify(list)}`);
            const cut = await t.page.eval(() => [...document.querySelectorAll(".setting-item-name, .setting-item-description")].filter((el) => el.getClientRects().length > 0 && (el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth)).map((el) => el.textContent.slice(0, 60)));
            assert.deepEqual(cut, [], "cut-off text");
            for (const name of ["Preferred footnote naming style", "Placement relative to punctuation", "Per-note footnote prefix"]) {
                await t.page.eval((name) => [...document.querySelectorAll(".setting-item-name")].find((el) => el.textContent === name).scrollIntoView({ block: "start" }), name);
                await sleep(300);
                await t.shot(`Settings on the phone, from "${name}".`);
            }
            await t.page.eval(() => app.setting.close());
        },
    },
];
