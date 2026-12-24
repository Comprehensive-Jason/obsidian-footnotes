import assert from "node:assert/strict";
import { sleep } from "../driver.mjs";

export const theme = "Rename footnote";
const text = "A footnote[^alpha] to rename, and a right-click fixture here[^menu].\n\n[^alpha]: first definition\n[^menu]: the definition to rename\n";
const renamed = text.replaceAll("[^alpha]", "[^gamma]");

async function rename(t, to) {
    await t.command("Rename footnote");
    await t.dialog();
    await t.fill(to);
    await t.key("Enter");
    await t.dialogGone();
}

export const checks = [
    {
        name: "the dialog opens with the name filled in, selected, and ready to type over",
        settings: {},
        async run(t) {
            await t.note(text);
            await t.caret("footnote[^al|pha]");
            await t.command("Rename footnote");
            const dialog = await t.dialog();
            assert.equal(dialog.value, "alpha");
            assert.equal(dialog.selected, "alpha");
            await t.shot("The Rename footnote dialog, with the old name selected.", { selector: ".footnote-shortcut-text-modal" });
            await t.type("gamma");
            assert.equal((await t.dialog()).value, "gamma");
            await t.key("Enter");
            await t.expectText(renamed);
        },
    },
    {
        name: "the toast counts the places, and one undo takes the whole rename back",
        settings: {},
        async run(t) {
            await t.note(text);
            await t.caret("footnote[^al|pha]");
            await rename(t, "gamma");
            await t.expectText(renamed);
            await t.expectNotice(/\[\^gamma\].*2/);
            t.measures.push((await t.notices()).join(" / "));
            await t.shot("The rename toast: is the count clear at a glance?", { selector: ".notice" });
            await t.undo();
            await t.expectText(text);
        },
    },
    {
        name: "with the popup open, the command first settles the popup",
        settings: { enablePopupEditor: true },
        async run(t) {
            await t.note(text);
            await t.caret("footnote[^al|pha]");
            await t.press("numbered");
            await t.popup();
            await t.command("Rename footnote");
            await sleep(500);
            if (await t.page.eval(() => !!document.querySelector(".footnote-shortcut-text-modal"))) {
                await t.dialog();
                await t.fill("gamma");
                await t.key("Enter");
                await t.dialogGone();
                await t.expectText(renamed);
            }
            await t.popupGone();
        },
    },
    {
        name: "right-click offers Rename footnote with a pencil, and it opens the same dialog",
        settings: {},
        async run(t) {
            await t.note(text);
            const items = await t.rightClick("here[^me|nu]");
            const item = items.find((entry) => entry.title === "Rename footnote");
            assert.ok(item, JSON.stringify(items));
            assert.match(item.icon, /footnote-rename/);
            await t.shot("The right-click menu on a footnote.", { selector: ".menu" });
            await t.chooseMenu("Rename footnote");
            assert.equal((await t.dialog()).value, "menu");
        },
    },
    {
        name: "on a definition label, where Obsidian adds no item of its own, the footnote items end the menu",
        settings: {},
        async run(t) {
            await t.note(text);
            // the caret goes onto the label line first: Live Preview redraws
            // the line once the caret is on it, and on Obsidian 1.15 a click
            // made before that landed somewhere else
            await t.caret("[^me|nu]: the definition");
            await sleep(200);
            const items = await t.rightClick("[^me|nu]: the definition");
            const titles = items.map((item) => item.title);
            assert.deepEqual(titles.slice(-2), ["Rename footnote", "Delete footnote everywhere"], JSON.stringify(titles));
            await t.shot("The right-click menu on a definition label.", { selector: ".menu" });
            await t.key("Escape");
        },
    },
    {
        name: "a rename leaves folds folded and the second pane where it was",
        settings: {},
        async run(t) {
            const filler = Array.from({ length: 60 }, (_, i) => `Filler ${i + 1}.`).join("\n\n");
            const long = `A footnote[^alpha] to rename.\n\n${filler}\n\n### Fold me\n\nA line inside the fold that cites [^alpha] again.\n\n[^alpha]: first definition\n`;
            const path = await t.note(long);
            await t.page.eval(async (path) => {
                const other = app.workspace.getLeaf("split", "vertical");
                await other.openFile(app.vault.getAbstractFileByPath(path), { state: { mode: "source", source: false } });
                window.__live.other = other;
            }, path);
            await t.page.eval(async () => {
                const { other, leaf } = window.__live;
                const { editor } = other.view;
                editor.setCursor({ line: 60, ch: 3 });
                editor.scrollIntoView({ from: { line: 60, ch: 0 }, to: { line: 60, ch: 0 } }, true);
                const line = leaf.view.editor.getValue().split("\n").indexOf("### Fold me");
                app.workspace.setActiveLeaf(leaf, { focus: true });
                leaf.view.editor.setCursor({ line, ch: 0 });
                app.commands.executeCommandById("editor:toggle-fold");
            });
            await sleep(400);
            const folded = () => window.__live.view().currentMode.getFoldInfo?.()?.folds?.length ?? 0;
            assert.equal(await t.page.eval(folded), 1, "the heading did not fold");
            const otherPane = () => {
                const { editor } = window.__live.other.view;
                return { caret: editor.getCursor(), scroll: Math.round(editor.getScrollInfo().top), text: editor.getValue() };
            };
            const was = await t.page.eval(otherPane);
            assert.ok(was.scroll > 200, "the second pane is not scrolled");
            await t.caret("A footnote[^al|pha] to");
            await rename(t, "delta");
            await t.expectText(long.replaceAll("[^alpha]", "[^delta]"));
            await t.page.until("the second pane to catch up", () => window.__live.other.view.editor.getValue().includes("[^delta]"));
            await sleep(700);
            const now = await t.page.eval(otherPane);
            assert.deepEqual({ foldedHeadings: await t.page.eval(folded), secondPane: now.caret, scrolledBy: Math.abs(now.scroll - was.scroll) <= 3 ? 0 : now.scroll - was.scroll },
                { foldedHeadings: 1, secondPane: was.caret, scrolledBy: 0 });
        },
    },
    {
        name: "a link that opens another note while the dialog is open renames nothing there",
        settings: {},
        async run(t) {
            const other = "Another note[^alpha] with the same name.\n\n[^alpha]: its own definition\n";
            const otherPath = await t.note(other);
            const path = await t.note(text);
            await t.caret("footnote[^al|pha]");
            await t.command("Rename footnote");
            await t.dialog();
            await t.fill("gamma");
            await t.followLink(otherPath);
            await t.key("Enter");
            await t.dialogGone();
            await t.expectNotice("Nothing was renamed: the note was closed while the dialog was open.");
            await t.shot("The toast when the note was closed under the Rename footnote dialog.", { selector: ".notice" });
            assert.equal(await t.onDisk(otherPath), other);
            assert.equal(await t.onDisk(path), text);
        },
    },
    {
        name: "a note moved to another name while the dialog is open is still renamed",
        settings: {},
        async run(t) {
            const path = await t.note(text);
            await t.caret("footnote[^al|pha]");
            await t.command("Rename footnote");
            await t.dialog();
            await t.fill("gamma");
            const moved = `Moved ${path}`;
            await t.page.eval((path, moved) => app.fileManager.renameFile(app.vault.getAbstractFileByPath(path), moved), path, moved);
            await t.showsNote(moved);
            await t.key("Enter");
            await t.dialogGone();
            await t.expectText(renamed);
        },
    },
];
