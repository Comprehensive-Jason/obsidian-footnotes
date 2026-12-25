import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { DEFAULT_SETTINGS } from "../../src/settings";

// Bug (wrong text written): a selection that starts in a quote's text and
// runs past its first paragraph kept the "> " of every later line, so the
// footnote was half plain text and half quote.
//
// The note:
//     > Words here:
//     > ```
//     > code
//     > ```
// Selection: from "Words" to the end of the last line.
//
// What happened: the quote became "> [^1]", and the footnote read
//     [^1]: Words here:
//         > ```
//         > code
//         > ```
//
// What should happen: the text moves and the quote's marks do not, on every
// line, as they already did not inside one paragraph
// (bug-selection-in-quote-carries-quote-markers). A quote that starts
// deeper inside the selection is part of the text, and stays a quote.
// Selected from the left margin, the quote still moves whole.
//
// Jason's ruling, 2026-12-24 (option A).

beforeEach(resetNotices);

/** Selects from `from` to `to` (the note's end when left out), presses the numbered key, and returns the note after and the notices. */
async function convert(lines: string[], from: { line: number; ch: number }, to = { line: lines.length - 1, ch: lines[lines.length - 1].length }) {
    const doc = fakeEditor([...lines], { cursor: to, selection: { anchor: from, head: to }, edits: true, wholeDoc: true, words: true });
    await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false }, doc));
    return { after: doc.lines, notices: messages() };
}

describe("a selection from a quote's text past its first paragraph", () => {
    it.each([
        ["code", ["> Words here:", "> ```", "> code", "> ```"], ["[^1]: Words here:", "    ```", "    code", "    ```"]],
        ["code after a blank line", ["> Words here:", ">", "> ```", "> code", "> ```"], ["[^1]: Words here:", "    ", "    ```", "    code", "    ```"]],
        ["math", ["> Words here:", "> $$", "> x", "> $$"], ["[^1]: Words here:", "    $$", "    x", "    $$"]],
        ["a second paragraph", ["> One.", ">", "> Two."], ["[^1]: One.", "    ", "    Two."]],
        ["a list", ["> Words here:", "> - one", "> - two"], ["[^1]: Words here:", "    - one", "    - two"]],
        ["a table", ["> Words here:", ">", "> | a | b |", "> | - | - |", "> | 1 | 2 |"], ["[^1]: Words here:", "    ", "    | a | b |", "    | - | - |", "    | 1 | 2 |"]],
        ["a heading", ["> Words here:", "> ## Head", "> Body."], ["[^1]: Words here:", "    ## Head", "    Body."]],
        ["marks with no space after them", [">Words here:", ">```", ">code", ">```"], ["[^1]: Words here:", "    ```", "    code", "    ```"]],
        ["a lazy line in the second paragraph", ["> One.", ">", "> Two", "goes on."], ["[^1]: One.", "    ", "    Two", "    goes on."]],
    ])("takes %s without the quote's marks", async (_, lines, definition) => {
        const { after } = await convert(lines, { line: 0, ch: lines[0].indexOf(definition[0].slice(6)) });
        expect(after).toEqual([lines[0].startsWith("> ") ? "> [^1]" : ">[^1]", "", ...definition]);
    });

    it("keeps a \">\" and the spaces that belong to the code", async () => {
        const { after } = await convert(["> Words:", "> ```", "> > quoted in code", ">     indented", ">", "> a > b", "> ```"], { line: 0, ch: 2 });
        expect(after).toEqual(["> [^1]", "", "[^1]: Words:", "    ```", "    > quoted in code", "        indented", "    ", "    a > b", "    ```"]);
    });

    it("keeps a quote that starts deeper inside the selection", async () => {
        const { after } = await convert(["> Words:", ">", "> > inner", "> > more", ">", "> Last."], { line: 0, ch: 2 });
        expect(after).toEqual(["> [^1]", "", "[^1]: Words:", "    ", "    > inner", "    > more", "    ", "    Last."]);
    });

    it("takes the marks of both quotes off when it starts in the inner one", async () => {
        const { after } = await convert(["> > Words:", "> >", "> > ```", "> > code", "> > ```"], { line: 0, ch: 4 });
        expect(after).toEqual(["> > [^1]", "", "[^1]: Words:", "    ", "    ```", "    code", "    ```"]);
    });

    it("keeps a second inner quote, which is not the one it starts in", async () => {
        const { after } = await convert(["> > One.", ">", "> > Two."], { line: 0, ch: 4 });
        expect(after).toEqual(["> > [^1]", "", "[^1]: One.", "    ", "    > Two."]);
    });

    it("keeps a second quote after a blank line", async () => {
        const { after } = await convert(["> One.", "", "> Two."], { line: 0, ch: 2 });
        expect(after).toEqual(["> [^1]", "", "[^1]: One.", "    ", "    > Two."]);
    });

    it("works in a callout's body, from the middle of a line", async () => {
        const { after } = await convert(["> [!note] Title", "> Some words:", "> ```", "> code", "> ```"], { line: 1, ch: 7 });
        expect(after).toEqual(["> [!note] Title", "> Some[^1]", "", "[^1]: words:", "    ```", "    code", "    ```"]);
    });

    it("works in a quote inside a list item", async () => {
        const { after } = await convert(["- > Words:", "  > ```", "  > code", "  > ```"], { line: 0, ch: 4 });
        expect(after).toEqual(["- > [^1]", "", "[^1]: Words:", "    ```", "    code", "    ```"]);
    });

    it("from the left margin still moves the quote whole", async () => {
        const { after } = await convert(["Text.", "", "> Words:", "> ```", "> code", "> ```"], { line: 2, ch: 0 });
        expect(after).toEqual(["Text.", "", "[^1]", "", "[^1]: > Words:", "    > ```", "    > code", "    > ```"]);
    });
});
