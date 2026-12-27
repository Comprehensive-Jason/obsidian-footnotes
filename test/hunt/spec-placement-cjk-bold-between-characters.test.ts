import { describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";

// A letter after the closing marks does not make them openers. Putting
// the reference inside can turn the marks into literal text (hunt L4).
describe("formatting between letters", () => {
    it.each([
        ["这是**重点**内容", 4, "这是**重点**[^1]内容"],
        ["un**believ**able", 6, "un**believ**[^1]able"],
        ["这是*重点*内容", 4, "这是*重点*[^1]内容"],
        ["这是***重点***内容", 6, "这是***重点***[^1]内容"],
        ["这是~~重点~~内容", 5, "这是~~重点~~[^1]内容"],
        ["这是==重点==内容", 5, "这是==重点==[^1]内容"],
        ["这是**重点**内容", 1, "这是[^1]**重点**内容"],
    ] as const)("lands outside the formatting in %s at column %i", async (text, ch, expected) => {
        const doc = fakeEditor([text], { cursor: { line: 0, ch }, edits: true, wholeDoc: true, words: true });
        await insertAutonumFootnote(
            fakePlugin(
                {
                    insertAtEndOfWord: true,
                    footnotePlacement: "after",
                    enablePopupEditor: false,
                    enableFootnotePrefix: false,
                    enableFootnoteSectionHeading: false,
                },
                doc,
            ),
        );
        expect(doc.lines[0]).toBe(expected);
    });
});
