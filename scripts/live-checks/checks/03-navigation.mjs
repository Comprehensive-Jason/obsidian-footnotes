import assert from "node:assert/strict";

export const theme = "Navigation";
const filler = Array.from({ length: 60 }, (_, i) => `Filler paragraph ${i + 1}, so the note is taller than the window.`).join("\n\n");

export const checks = [
    {
        name: "a jump to the definition puts it in the middle of the window",
        settings: { enablePopupEditor: false },
        async run(t) {
            await t.note(`Jump from this numbered reference[^1] here.\n\n${filler}\n\n[^1]: the first numbered definition\n\nEnd line.\n\n${filler.replaceAll("Filler", "Later")}\n`);
            await t.caret("reference[^|1]");
            await t.press("numbered");
            assert.equal(await t.caretLine(), "[^1]: the first numbered definition|");
            const place = await t.page.until("the scroll to settle", () => {
                const cm = window.__live.cm();
                const caret = cm.coordsAtPos(cm.state.selection.main.head);
                const box = cm.scrollDOM.getBoundingClientRect();
                return caret && (caret.top - box.top) / box.height;
            }, [], (value) => value > 0.35 && value < 0.65, 3000);
            t.measures.push(`${Math.round(place * 100)}% down the window`);
        },
    },
    {
        name: "the popup opens on a definition written inside a list item",
        settings: { enablePopupEditor: true },
        async run(t) {
            const text = "- [^la]: a definition written right after the list marker\n- item two\n\nUses: alpha[^la].\n";
            await t.note(text);
            await t.caret("alpha[^|la]");
            await t.press("numbered");
            assert.equal(await t.popup(), "a definition written right after the list marker");
            assert.equal(await t.text(), text);
        },
    },
];
