import assert from "node:assert/strict";

export const theme = "Reference placement";

/** Presses the numbered key in one sentence and checks the line it leaves, then one undo. */
const press = (name, placement, sentence, caret, expected, rendered = null) => ({
    name,
    settings: { footnotePlacement: placement, enablePopupEditor: false },
    async run(t) {
        const text = `${sentence}\n`;
        await t.note(text);
        await t.caret(caret);
        await t.press("numbered");
        await t.expectText(`${expected}\n\n[^1]: `);
        if (rendered !== null) {
            await t.type("x");
            assert.equal((await t.reading()).body, rendered);
            await t.editing();
            await t.undo();
        }
        await t.undo();
        await t.expectText(text);
    },
});
const inline = "Content^[an inline note]. And \"quoted^[another]\". And a pair[^pair]^[third].\n\n[^pair]: for the pair\n";
const mixed = "Content^[an inline note]. And \"quoted^[another]\". And a pair[^pair]^[third].\n\n已有研究表明，该工艺可使能耗降低。[^gb] 他说「这是引文。」[^quote] An English sentence.[^en]\n\n[^pair]: for the pair\n[^gb]: GB/T 7714\n[^quote]: outside the bracket\n[^en]: English too\n";

export const checks = [
    press("after punctuation: past the closing quote and the full stop", "after", 'This is "some bravo". End.', 'some bra|vo"', 'This is "some bravo".[^1] End.'),
    press("before punctuation: past the quote, in front of the full stop", "before", 'This is "some bravo". End.', 'some bra|vo"', 'This is "some bravo"[^1]. End.'),
    press("before punctuation, Chinese: in front of 。", "before", "这是一个句子，引用来源。", "引用来|源。", "这是一个句子，引用来源[^1]。", "这是一个句子，引用来源[1]。"),
    press("before punctuation, quoted Chinese: outside 」", "before", "他说「引用来源。」", "引用来|源。", "他说「引用来源。」[^1]"),
    press("after punctuation, Chinese with the next sentence right after it", "after", "中文，英文。第三句。", "英|文。第", "中文，英文。[^1]第三句。", "中文，英文。[1]第三句。"),
    press("after punctuation, Chinese comma", "after", "中文，英文。第三句。", "中|文，", "中文，[^1]英文。第三句。"),
    press("Chinese bold with text right after it: outside the bold", "after", "这是**重点**内容", "重|点", "这是**重点**[^1]内容", "这是重点[1]内容"),
    press("bold inside a word: outside the bold", "after", "un**believ**able", "bel|iev", "un**believ**[^1]able", "unbeliev[1]able"),
    {
        name: "a press on a line that holds only a block id is refused, and a link to it still works",
        settings: { enablePopupEditor: false },
        async run(t) {
            const text = "- a\n- b\n\n^list1\n\nSee [[#^list1]].\n";
            await t.note(text);
            await t.caret("- b\n\n^list1|");
            await t.press("numbered");
            await t.expectNotice(/this line holds a block ID/);
            assert.equal(await t.text(), text);
            assert.ok(await t.page.eval(() => !!app.metadataCache.getFileCache(window.__live.view().file).blocks?.list1));
        },
    },
    {
        name: "lint moves whole inline footnotes past punctuation, bodies untouched",
        settings: {},
        async run(t) {
            await t.note(inline);
            await t.command("Lint footnotes");
            await t.expectHas('Content.^[an inline note] And "quoted".^[another] And a pair.[^pair]^[third]');
            assert.deepEqual((await t.reading()).references, ["[1]", "[2]", "[3]", "[4]"]);
            await t.editing();
            await t.undo();
            await t.expectText(inline);
        },
    },
    {
        name: "lint under Before punctuation moves every reference in front, and one undo takes it back",
        settings: { footnotePlacement: "before" },
        async run(t) {
            await t.note(mixed);
            await t.command("Lint footnotes");
            await t.expectHas("能耗降低[^gb]。", "「这是引文。」[^quote]", "An English sentence[^en].", 'Content^[an inline note]. And "quoted"^[another]. And a pair[^pair]^[third].');
            await t.undo();
            await t.expectText(mixed);
        },
    },
];
