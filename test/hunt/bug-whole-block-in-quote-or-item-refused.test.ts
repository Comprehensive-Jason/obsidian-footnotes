import { PartOfListNotice, SelectionFormattingNotice, TableSelectionNotice } from "../../src/commands/selection-footnote";
import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { DEFAULT_SETTINGS } from "../../src/settings";

// Bug (refused for no good reason): a whole heading, list, table, or quote
// that sits inside a quote or a list item, selected from its own first
// character, was refused, though the same block outside one converts.
//
// What should happen: a selection that takes a whole block converts,
// wherever the block sits. The quote or the item around it stays, and holds
// the reference (Jason's ruling, 2026-12-24: "always allow a complete
// footnote conversion of the full section"). Code and math in a quote came
// first (bug-selection-of-quoted-code-carries-quote-markers). A selection
// that takes only part of a block is refused as before.

type Pos = { line: number; ch: number };

beforeEach(resetNotices);

const end = (lines: string[], line = lines.length - 1): Pos => ({ line, ch: lines[line].length });

async function convert(lines: string[], from: Pos, to: Pos, heading: boolean) {
    const doc = fakeEditor([...lines], { cursor: to, selection: { anchor: from, head: to }, edits: true, wholeDoc: true, words: true });
    await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false, enableFootnoteSectionHeading: heading }, doc));
    return { after: doc.lines, notices: messages() };
}

const table = ["| a | b |", "| - | - |", "| 1 | 2 |"];
const tableBody = ["[^1]: | a | b |", "    | - | - |", "    | 1 | 2 |"];

describe.each([true, false])("a whole block inside a quote or a list item, with the section heading setting %s", (heading) => {
    const section = heading ? ["# Footnotes", ""] : [];

    it.each<[string, string[], Pos, string[], string[]]>([
        ["a heading in a quote", ["> ## Head"], { line: 0, ch: 2 }, ["> [^1]"], ["[^1]: ## Head"]],
        ["a heading and the text under it in a quote", ["> ## Head", "> Body."], { line: 0, ch: 2 }, ["> [^1]"], ["[^1]: ## Head", "    Body."]],
        ["a list in a quote", ["> Intro.", ">", "> - one", "> - two"], { line: 2, ch: 2 }, ["> Intro.", ">", "> [^1]"], ["[^1]: - one", "    - two"]],
        ["a numbered list in a callout", ["> [!note] Title", "> 1. one", ">    more", "> 2. two"], { line: 1, ch: 2 }, ["> [!note] Title", "> [^1]"], ["[^1]: 1. one", "       more", "    2. two"]],
        ["a table in a quote", ["> Intro.", ">", ...table.map((row) => `> ${row}`)], { line: 2, ch: 2 }, ["> Intro.", ">", "> [^1]"], tableBody],
        ["a table in a list item", ["- Intro.", "", ...table.map((row) => `  ${row}`)], { line: 2, ch: 2 }, ["- Intro.", "", "  [^1]"], tableBody],
        ["a list in a quote with another list above it", ["> 1. one", "> 2. two", ">", "> - three", "> - four"], { line: 3, ch: 2 }, ["> 1. one", "> 2. two", ">", "> [^1]"], ["[^1]: - three", "    - four"]],
        ["a list in an item, under a rule", ["- Intro.", "", "  ***", "", "  - one", "  - two"], { line: 4, ch: 2 }, ["- Intro.", "", "  ***", "", "  [^1]"], ["[^1]: - one", "    - two"]],
        ["a quote in a quote", ["> Intro.", ">", "> > One.", "> > Two."], { line: 2, ch: 2 }, ["> Intro.", ">", "> [^1]"], ["[^1]: > One.", "    > Two."]],
        ["code right after a bullet", ["- ```", "  code", "  ```"], { line: 0, ch: 2 }, ["- [^1]"], ["[^1]: ", "    ```", "    code", "    ```"]],
        ["a heading right after a bullet", ["- ## Head"], { line: 0, ch: 2 }, ["- [^1]"], ["[^1]: ## Head"]],
        ["a list whose first bullet has its text on the next line, in an item", ["- ## Head", "  -", "    one", "    two"], { line: 1, ch: 2 }, ["- ## Head", "  [^1]"], ["[^1]: -", "      one", "      two"]],
        ["code in a quote in a list item", ["- > ```", "  > code", "  > ```"], { line: 0, ch: 4 }, ["- > [^1]"], ["[^1]: ", "    ```", "    code", "    ```"]],
    ])("%s converts", async (_, lines, from, left, definition) => {
        const { after } = await convert(lines, from, end(lines), heading);
        expect(after).toEqual([...left, "", ...section, ...definition]);
    });

    it("with more of the quote under it, which stays as it was", async () => {
        const lines = ["> - one", "> - two", ">", "> After."];
        const { after } = await convert(lines, { line: 0, ch: 2 }, end(lines, 1), heading);
        expect(after).toEqual(["> [^1]", ">", "> After.", "", ...section, "[^1]: - one", "    - two"]);
    });

    it("a list in an item together with the paragraph under it", async () => {
        const lines = ["- Intro.", "", "  - one", "  - two", "", "  After."];
        const { after } = await convert(lines, { line: 2, ch: 2 }, end(lines), heading);
        expect(after).toEqual(["- Intro.", "", "  [^1]", "", ...section, "[^1]: - one", "    - two", "    ", "    After."]);
    });

    it("the first items of a quoted list with blank lines between its items move out of it", async () => {
        const lines = ["> Intro.", ">", "> - one", ">", "> - two", ">", "> - three"];
        const { after } = await convert(lines, { line: 2, ch: 2 }, end(lines, 4), heading);
        expect(after).toEqual(["> Intro.[^1]", ">", "> - three", "", ...section, "[^1]: - one", "    ", "    - two"]);
    });

    it("a quoted list with another list under it leaves that one alone", async () => {
        const lines = ["> 1. one", "> 2. two", ">", "> - three"];
        const { after } = await convert(lines, { line: 0, ch: 2 }, end(lines, 1), heading);
        expect(after).toEqual(["> [^1]", ">", "> - three", "", ...section, "[^1]: 1. one", "    2. two"]);
    });

    it("one bullet alone keeps its bullet, as outside a quote", async () => {
        const { after } = await convert(["> - one"], { line: 0, ch: 2 }, { line: 0, ch: 7 }, heading);
        expect(after).toEqual(["> - [^1]", "", ...section, "[^1]: one"]);
    });

    it("some whole items of a quoted list move out of it, as outside a quote", async () => {
        const lines = ["> - one", "> - two", "> - three"];
        const { after } = await convert(lines, { line: 1, ch: 2 }, end(lines), heading);
        expect(after).toEqual(["> - one[^1]", "", ...section, "[^1]: - two", "    - three"]);
    });

    it("converts one whole line of a nested quote and keeps its marks (Q27)", async () => {
        const lines = ["> Intro.", ">", "> > One.", "> > Two."];
        const { after, notices } = await convert(lines, { line: 2, ch: 2 }, { line: 2, ch: 8 }, heading);
        expect(after).toEqual(["> Intro.", ">", "> > [^1]", "> > Two.", "", ...section, "[^1]: One."]);
        expect(notices).toEqual([]);
    });

    it.each<[string, string[], Pos, Pos, string]>([
        ["part of a heading", ["> ## Key results"], { line: 0, ch: 2 }, { line: 0, ch: 8 }, SelectionFormattingNotice],
        ["a table without its last row", ["> | a | b |", "> | - | - |", "> | 1 | 2 |"], { line: 0, ch: 2 }, { line: 1, ch: 11 }, TableSelectionNotice],
        ["a quote in a quote without its last paragraph", ["> > One.", "> > more", "> >", "> > Two."], { line: 0, ch: 2 }, { line: 1, ch: 8 }, SelectionFormattingNotice],
        ["an item from the middle of its number", ["1) one"], { line: 0, ch: 1 }, { line: 0, ch: 6 }, SelectionFormattingNotice],
        ["part of an item with the item under it", ["> - one here", "> - two"], { line: 0, ch: 8 }, { line: 1, ch: 7 }, PartOfListNotice],
    ])("%s keeps what it holds", async (_name, lines, from, to, notice) => {
        const { after, notices } = await convert(lines, from, to, heading);
        expect(after).toEqual(lines);
        expect(notices).toEqual([notice]);
    });
});
