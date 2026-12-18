import assert from "node:assert/strict";

export const theme = "Named footnotes";
export const checks = [
    {
        name: "one undo takes the definition away and leaves the typed reference",
        settings: { enablePopupEditor: false },
        async run(t) {
            await t.note("In this sentence a claim needs a source.\n");
            await t.caret("a claim| needs");
            await t.press("named");
            assert.equal(await t.caretLine(), "In this sentence a claim[^|] needs a source.");
            await t.type("cite");
            await t.press("named");
            await t.expectText("In this sentence a claim[^cite] needs a source.\n\n[^cite]: ");
            assert.equal(await t.caretLine(), "[^cite]: |");
            await t.undo();
            await t.expectText("In this sentence a claim[^cite] needs a source.\n");
        },
    },
];
