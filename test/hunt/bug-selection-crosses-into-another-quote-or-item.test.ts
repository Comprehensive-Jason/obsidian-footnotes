import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { judgeEdit } from "../../src/editor/result-gate";
import { DEFAULT_SETTINGS } from "../../src/settings";

// Bugs (the rest of the note changed), found by the Gemini Neon review of
// 2026-12-24. Letting whole blocks inside a quote or a list item convert
// (Jason's ruling, 2026-12-24) had loose edges: two lines counted as inside
// the same quote or item when they were in two that look alike.
//
// - A sub-item selected with the next item left that item's own sub-items
//   under the wrong item.
// - A block selected with a callout's title, or with the first line of the
//   next quote, left the rest as more of the first quote, and the callout
//   was gone. From outside a quote, beta.11 let the title go too.
// - Items moved out of a quoted list handed their reference to a paragraph
//   in the quote above theirs, or took an empty inner quote away.
// - Two empty lines of an inner quote made the check itself crash.
//
// What should happen: the selection is refused, or converts where it
// stands. Never released; beta.11 refused all but the ones that say so.

type Pos = [line: number, ch: number];

beforeEach(resetNotices);

async function convert(lines: string[], from: Pos, to: Pos, heading: boolean) {
    const head = { line: to[0], ch: to[1] };
    const doc = fakeEditor([...lines], { cursor: head, selection: { anchor: { line: from[0], ch: from[1] }, head }, edits: true, wholeDoc: true, words: true });
    await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false, enableFootnoteSectionHeading: heading }, doc));
    return doc.lines;
}

describe.each([true, false])("a selection from one quote or item into another, with the section heading setting %s", (heading) => {
    const section = heading ? ["# Footnotes", ""] : [];

    it.each<[string, string[], Pos, Pos]>([
        ["a sub-item and the next item, whose sub-item stays", ["- item 1", "  - sub 1", "- item 2", "  - sub 2", "- item 3"], [1, 2], [2, 8]],
        ["the same with a blank line above what stays", ["- item 1", "  - sub 1", "- item 2", "", "  - sub 2", "- item 3"], [1, 2], [2, 8]],
        ["an item's quoted list and the next item's quote, cut", ["- item 1", "  > - a1", "  > - a2", "- > other", "  > more"], [1, 4], [3, 9]],
        ["a heading and the next callout's title", ["> ## Heading 1", "", "> [!note] Title", "> Body"], [0, 2], [2, 15]],
        ["a heading and the next quote's heading", ["> ## Heading 1", "", "> ## Heading 2", "> Body"], [0, 2], [2, 14]],
        ["a heading and an inner callout's title", ["> ## Heading", ">", "> > [!note] Title", "> > Body."], [0, 0], [2, 17]],
        ["a paragraph and an inner callout's title (beta.11 too)", ["> Para.", ">", "> > [!note] Title", "> > Body."], [0, 2], [2, 17]],
        ["a paragraph and the title of the callout under it (beta.11 too)", ["Para.", "", "> [!note] Title", "> Body."], [0, 0], [2, 15]],
        ["a heading and the title of the callout under it (beta.11 too)", ["## Head", "", "> [!note] Title", ">", "> Body."], [0, 0], [2, 15]],
        ["a callout's title and text without its first mark, more below", ["> [!note] Title", "> One.", ">", "> End."], [0, 2], [1, 6]],
        ["a whole callout without its first mark", ["> [!note] Title", "> One."], [0, 2], [1, 6]],
        ["words of one quote into the words of the next (beta.11 too)", ["> One two", "", "> three four"], [0, 6], [2, 7]],
        // found by random notes: what is left of the two quotes became one
        ["the end of one quote and the start of the next (beta.11 too)", ["> One.", ">", "> Two.", "", "> Three.", ">", "> Four."], [2, 2], [4, 8]],
        ["the same from the left margin (beta.11 too)", ["> One.", "> two", "", "> Three.", ">", "> - four"], [1, 0], [4, 1]],
        ["the end of one inner quote and the start of the next", ["> > One.", "> >", "> > Two.", ">", "> > Three.", "> >", "> > Four."], [2, 2], [4, 10]],
        ["a bullet with a rule, the quote under it left behind", ["- One", "- ***", "  > Two."], [1, 0], [1, 5]],
        ["the first items of a quoted list, a paragraph in the quote above", ["> Intro.", "", "> - one", "> - two", "> - three"], [2, 2], [3, 7]],
        ["the last items of a quoted list with an empty inner quote above them", ["> - one", "> >", "> - two", "> - three"], [2, 2], [3, 9]],
        ["the mark of an inner quote's empty line, another below", ["> > Intro.", "> >", "> >"], [1, 2], [1, 3]],
    ])("%s: refused", async (_, lines, from, to) => {
        expect(await convert(lines, from, to, heading)).toEqual(lines);
        expect(messages()).toHaveLength(1);
    });

    it("a whole quoted list in an item, with another quote above it, converts where it stands", async () => {
        const after = await convert(["- Item", "", "  > Quote 1.", "", "  > - one", "  > - two"], [4, 4], [5, 9], heading);
        expect(after).toEqual(["- Item", "", "  > Quote 1.", "", "  > [^1]", "", ...section, "[^1]: - one", "    - two"]);
    });

    it("a whole callout, marks and all, converts as before", async () => {
        const after = await convert(["Para.", "", "> [!note] Title", "> Body.", "", "End."], [0, 0], [3, 7], heading);
        expect(after).toEqual(["[^1]", "", "End.", "", ...section, "[^1]: Para.", "    ", "    > [!note] Title", "    > Body."]);
    });

    it("words of a quote with the whole next quote convert, as before", async () => {
        const after = await convert(["> One two", "", "> three four"], [0, 6], [2, 12], heading);
        expect(after).toEqual(["> One[^1]", "", ...section, "[^1]: two", "    ", "    > three four"]);
    });
});

// The gate skips a line taken out whole paired with one written in whole,
// since they are two different lines. Next to text from outside the note it
// compares only the first pair, so a skipped pair used up the one look, and
// a line damaged right under it went unseen. No command is known to have
// made such an edit.
it("a line damaged under a replaced one is seen by the result gate", () => {
    const at = (line: number, from: number, to: number) => ({ from: { line, ch: from }, to: { line, ch: to } });
    const verdict = judgeEdit(["> one", "> two"], ["foo[^1]", "damaged", "", "[^1]: def"], {
        created: [{ kind: "footnote", name: "1", references: [], definition: { line: 3, lines: 1 } }],
        removedText: [at(0, 0, 5)],
        insertedText: [at(0, 0, 7), at(3, 0, 9)],
    });
    expect(verdict.pass).toBe(false);
});
