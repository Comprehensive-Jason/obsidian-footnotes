import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { resetNotices } from "../helpers/notices";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { DEFAULT_SETTINGS } from "../../src/settings";

// Bug (wrong text written): a selection inside a list item left the item's
// indent on every line but its first, on top of the footnote's own indent.
//
// The note (the code sits under the item's words):
//     - A.
//       ```
//       code
//       ```
// Selection: the code block.
//
// What happened: the first fence lost the item's indent and the rest kept
// it, so the code showed two extra spaces. Indented with a tab, the closing
// fence sat too far in to close the block. Under "10. ", whose indent is
// four columns, a fence below the words turned into plain code showing its
// own backticks.
//
// What should happen: the item's indent is not the user's text, as a
// quote's ">" is not, so it stays behind on every line. Any indent past it
// belongs to the text and moves.
//
// Found while answering Jason's question about code in a quote; he chose to
// fix it (2026-12-24).

beforeEach(resetNotices);

/** Selects from `from` to the end of the note, presses the numbered key, and returns the note after. */
async function convert(lines: string[], from: { line: number; ch: number }) {
    const to = { line: lines.length - 1, ch: lines[lines.length - 1].length };
    const doc = fakeEditor([...lines], { cursor: to, selection: { anchor: from, head: to }, edits: true, wholeDoc: true, words: true });
    await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false }, doc));
    return doc.lines;
}

const code = ["[^1]: ", "    ```", "    code", "      deep", "    ```"];

describe("a selection inside a list item leaves the item's indent behind", () => {
    it("on code under the item's words", async () => {
        expect(await convert(["- A.", "", "  ```", "  code", "    deep", "  ```"], { line: 2, ch: 2 })).toEqual(["- A.", "", "  [^1]", "", ...code]);
    });

    it("on code indented with tabs", async () => {
        expect(await convert(["- A.", "\t```", "\tcode", "\t\tdeep", "\t```"], { line: 1, ch: 1 })).toEqual(["- A.", "\t[^1]", "", "[^1]: ", "    ```", "    code", "    \tdeep", "    ```"]);
    });

    it("on math", async () => {
        expect(await convert(["- A.", "", "  $$", "  x", "  $$"], { line: 2, ch: 2 })).toEqual(["- A.", "", "  [^1]", "", "[^1]: $$", "    x", "    $$"]);
    });

    it("on words with code under them, in a numbered item with a wide number", async () => {
        expect(await convert(["10. A.", "", "    ```", "    code", "      deep", "    ```"], { line: 0, ch: 4 })).toEqual(["10. [^1]", "", "[^1]: A.", "    ", ...code.slice(1)]);
    });

    it("on two paragraphs there, which were refused", async () => {
        expect(await convert(["10. A.", "", "    B."], { line: 0, ch: 4 })).toEqual(["10. [^1]", "", "[^1]: A.", "    ", "    B."]);
    });

    it("on a task's words, whose checkbox is no indent", async () => {
        expect(await convert(["- [ ] A.", "  ```", "  code", "    deep", "  ```"], { line: 0, ch: 6 })).toEqual(["- [ ] [^1]", "", "[^1]: A.", ...code.slice(1)]);
    });

    it("and keeps the shape of the lists under it", async () => {
        expect(await convert(["- A.", "\t- sub", "\t\t- deeper"], { line: 0, ch: 2 })).toEqual(["- [^1]", "", "[^1]: A.", "    - sub", "    \t- deeper"]);
    });

    it("on a whole list inside the item and the table under that list", async () => {
        const lines = ["10. A.", "", "    - one", "    - two", "", "    | a | b |", "    | - | - |", "    | 1 | 2 |"];
        expect(await convert(lines, { line: 2, ch: 4 })).toEqual(["10. A.", "", "    [^1]", "", "[^1]: - one", "    - two", "    ", "    | a | b |", "    | - | - |", "    | 1 | 2 |"]);
    });

    it("in a list inside a quote, together with the quote's marks", async () => {
        expect(await convert(["> - A.", ">   ```", ">   code", ">     deep", ">   ```"], { line: 0, ch: 4 })).toEqual(["> - [^1]", "", "[^1]: A.", ...code.slice(1)]);
    });

    it("but taken with its marker, the item moves whole", async () => {
        expect(await convert(["Intro.", "", "- A.", "  ```", "  code", "  ```"], { line: 2, ch: 0 })).toEqual(["Intro.", "", "[^1]", "", "[^1]: - A.", "      ```", "      code", "      ```"]);
    });

    // A slip in the first fix for quotes (2026-12-24): it looked for the
    // quote's mark at the start of the line, found "- ", and took the quote
    // for one the selection had started inside.
    it("and so does an item that holds a quote", async () => {
        expect(await convert(["Intro.", "", "- > One.", "  >", "  > Two."], { line: 2, ch: 0 })).toEqual(["Intro.", "", "[^1]", "", "[^1]: - > One.", "      >", "      > Two."]);
    });

    it("and the quote alone, from its first mark, keeps its marks", async () => {
        expect(await convert(["- A.", "", "  > One.", "  >", "  > Two."], { line: 2, ch: 2 })).toEqual(["- A.", "", "  [^1]", "", "[^1]: > One.", "    >", "    > Two."]);
    });
});
