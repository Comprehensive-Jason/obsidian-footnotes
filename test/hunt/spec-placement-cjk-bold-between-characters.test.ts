import { describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { insertInTableCell } from "../../src/commands/create-footnote";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import type { TableCellEditor } from "../../src/editor/table-cursor";
import { footnoteAfterPunctuation } from "../../src/linting/rules/footnote-after-punctuation";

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

/** The lines after a press where "|" marks the caret. */
async function press(marked: string, footnotePlacement: "after" | "before"): Promise<string> {
    const caret = marked.indexOf("|");
    const before = marked.slice(0, caret).split("\n");
    const lines = (marked.slice(0, caret) + marked.slice(caret + 1)).split("\n");
    const cursor = { line: before.length - 1, ch: before[before.length - 1].length };
    const doc = fakeEditor([...lines], { cursor, edits: true, wholeDoc: true, words: true });
    await insertAutonumFootnote(fakePlugin({ insertAtEndOfWord: true, footnotePlacement }, doc));
    return doc.lines.slice(0, lines.length).join("\n");
}

// Every other place that lands a reference asks the same question.
describe("formatting between letters, elsewhere", () => {
    it("holds with the caret behind the punctuation inside the bold", async () => {
        expect(await press("**重点。|**内容", "before")).toBe("**重点。**[^1]内容");
    });

    it("holds after a link that ends on the next line", async () => {
        expect(await press("**[重|点\n内容](https://example.com)**然后", "after")).toBe("**[重点\n内容](https://example.com)**[^1]然后");
    });

    it("holds in a table cell", () => {
        const text = "这是**重点**内容";
        let written = text;
        const cell: TableCellEditor = {
            state: { doc: { toString: () => text }, selection: { main: { head: 5, anchor: 5 } } },
            dispatch: (spec) => {
                const { from, to, insert } = (spec as { changes: { from: number; to: number; insert: string } }).changes;
                written = text.slice(0, from) + insert + text.slice(to);
            },
        };
        insertInTableCell(cell, fakePlugin({ insertAtEndOfWord: true, footnotePlacement: "after" }), "[^1]", 4);
        expect(written).toBe("这是**重点**[^1]内容");
    });

    it.each([
        ["after", "这是**重点[^1]**内容", "这是**重点**[^1]内容"],
        ["before", "**重点[^1]。**然后", "**重点。**[^1]然后"],
    ] as const)("holds when a lint moves a reference, placement %s", (placement, note, expected) => {
        const definition = "\n\n[^1]: one";
        expect(footnoteAfterPunctuation(note + definition, placement)).toBe(expected + definition);
    });
});
