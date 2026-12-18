import assert from "node:assert/strict";
import { sleep } from "../driver.mjs";

// A new footnote writes in two places, the reference and the definition, and
// Obsidian copies both into a second pane as one replacement. Without help the
// second pane's caret falls to the reference and its window scrolls after it
// (2026-12-18).

export const theme = "Second pane and folds";
const paragraphs = (word, count) => Array.from({ length: count }, (_, i) => `${word} ${i + 1}. ${"Some words to wrap. ".repeat((i * 7) % 11)}`.trim()).join("\n\n");
const noteWith = (press) => `Old[^x] at the top.\n\nA second place here.\n\n${paragraphs("Above", 30)}\n\n${press}\n\n${paragraphs("Between", 40)}\n\n### Fold me\n\nInside the fold.\n\n[^x]: existing\n\n### After\n\n${paragraphs("Below", 40)}\n`;
const prose = noteWith("The press goes here now.");
const table = noteWith("| The press goes here now. | b |\n| --- | --- |\n| c | d |");

/** Where the second pane is: the line its caret is on, and the line at the top of its window. */
const secondPane = () => {
    const { editor } = window.__live.other.view;
    const top = editor.cm.lineBlockAtHeight(editor.cm.scrollDOM.scrollTop);
    const caret = editor.getCursor();
    const topLine = editor.cm.state.doc.lineAt(top.from).number - 1;
    // the paragraph at the top or just under it, since the top line may be an empty one
    const topText = editor.getLine(topLine) || `above ${editor.getLine(topLine + 1)}`;
    return { caret: editor.getLine(caret.line), column: caret.ch, top: topText };
};
const folds = () => {
    const view = window.__live.view();
    return (view.currentMode.getFoldInfo()?.folds ?? []).map((fold) => view.editor.getLine(fold.from));
};

/** Opens `text` in two panes, folds "Fold me" in the first, and scrolls the second to `at`, with its caret there. */
async function twoPanes(t, text, at) {
    const path = await t.note(text);
    await t.page.eval(async (path) => {
        const other = app.workspace.getLeaf("split", "vertical");
        await other.openFile(app.vault.getAbstractFileByPath(path), { state: { mode: "source", source: false } });
        window.__live.other = other;
    }, path);
    await t.page.eval((at) => {
        const { other, leaf } = window.__live;
        const { editor } = other.view;
        const place = editor.offsetToPos(editor.getValue().indexOf(at));
        editor.setCursor({ line: place.line, ch: 3 });
        editor.scrollIntoView({ from: place, to: place }, true);
        app.workspace.setActiveLeaf(leaf, { focus: true });
        leaf.view.editor.setCursor({ line: leaf.view.editor.getValue().split("\n").indexOf("### Fold me"), ch: 0 });
        app.commands.executeCommandById("editor:toggle-fold");
    }, at);
    await sleep(400);
    assert.deepEqual(await t.page.eval(folds), ["### Fold me"], "the heading did not fold");
    const was = await t.page.eval(secondPane);
    assert.ok(was.caret.startsWith(at), "the second pane's caret is not in place");
    return was;
}

/** The second pane has the new footnote and has not moved. */
async function unmoved(t, was) {
    await t.page.until("the second pane to catch up", () => window.__live.other.view.editor.getValue() === window.__live.view().editor.getValue());
    await sleep(700);
    assert.deepEqual(await t.page.eval(secondPane), was, "the second pane moved");
}

const numbered = async (t) => {
    await t.caret("goes here| now");
    await t.press("numbered");
};
const ways = [
    { what: "a numbered footnote", text: prose, at: "Between 22.", press: numbered, reference: "goes here[^1] now" },
    { what: "a numbered footnote with the lint after it, seen from below it", text: prose, at: "Below 22.", press: numbered, reference: "goes here[^1] now", settings: { lintOnFootnoteCreation: true }, reference2: "wrap.\n\n[^x]: existing\n[^1]: " },
    {
        what: "selected text made a footnote", text: prose, at: "Between 22.", reference: "press[^1] now", body: "goes here",
        async press(t) {
            await t.select("goes here");
            await t.press("numbered");
        },
    },
    {
        what: "one footnote at two carets", text: prose, at: "Between 22.", reference: "goes here[^1] now", reference2: "second place[^1] here",
        async press(t) {
            await t.caret("goes here| now");
            await t.page.eval(() => {
                const { editor } = window.__live.view();
                const after = (words) => editor.offsetToPos(editor.getValue().indexOf(words) + words.length);
                editor.setSelections(["second place", "goes here"].map((words) => ({ anchor: after(words), head: after(words) })));
            });
            await t.press("numbered");
        },
    },
    {
        what: "a footnote in a table cell", text: table, at: "Between 22.", reference: "goes here[^1] now",
        async press(t) {
            await t.caret("goes here| now");
            await t.click("goes here| now");
            await t.press("numbered");
        },
    },
];

export const checks = ways.flatMap(({ what, text, at, press, reference, reference2 = reference, body = "", settings = {} }) => [
    {
        name: `${what}, with the popup: the other pane stays and the fold stays shut`,
        settings: { enablePopupEditor: true, ...settings },
        async run(t) {
            const was = await twoPanes(t, text, at);
            await press(t);
            await t.popup();
            await t.expectHas(reference, reference2, `[^1]: ${body}`);
            await unmoved(t, was);
            assert.deepEqual(await t.page.eval(folds), ["### Fold me"], "the fold opened");
            await t.key("End");
            await t.type(" typed");
            await t.key("Escape");
            await t.popupGone();
            await t.expectHas("typed");
            await unmoved(t, was);
            assert.deepEqual(await t.page.eval(folds), ["### Fold me"], "the fold opened when the popup closed");
        },
    },
    {
        name: `${what}, without the popup: the other pane stays and the caret goes to the definition`,
        settings: { enablePopupEditor: false, ...settings },
        async run(t) {
            const was = await twoPanes(t, text, at);
            await press(t);
            await t.expectHas(reference, reference2);
            await unmoved(t, was);
            assert.equal(await t.caretLine(), `[^1]: ${body}|`);
            assert.ok(await t.page.eval(() => {
                const box = window.__live.cm().coordsAtPos(window.__live.cm().state.selection.main.head);
                return !!box && box.bottom > 0 && box.top < innerHeight;
            }), "the definition is not on screen");
        },
    },
]);
