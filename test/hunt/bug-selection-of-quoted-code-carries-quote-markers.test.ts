import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";
import { SelectionFormattingNotice } from "../../src/commands/selection-footnote";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { DEFAULT_SETTINGS } from "../../src/settings";

// Bug (wrong text written): with the section heading setting on, selecting a
// code block in a quote from the text of its first line puts the later
// lines' ">" into the footnote's code.
//
// The note:
//     > ```
//     > code
//     > ```
// Selection: from the first backtick to the end of the last line.
//
// What happened: the note became "> [^1]", and the footnote's code block
// read "> code" and "> ```", with nothing closing it.
//
// What should happen: the same as with the setting off, which refuses the
// selection. Selected from the left margin, the quote moves into the
// footnote whole, with either setting.
//
// Cause: the result gate judges a stretch of edited lines leniently when it
// holds text the action writes from outside the note. The section heading
// is such text, and in a short note it falls in the same stretch as the
// line the selection was on.
//
// Found by the property "converting a selection moves EXACTLY the selected
// text" on seed 763395423 (2026-12-24). Older than beta.10.

beforeEach(resetNotices);

/** Selects from `from` to the end of the note, presses the numbered key, and returns the note after and the notices. */
async function convert(lines: string[], from: { line: number; ch: number }, enableFootnoteSectionHeading: boolean) {
    return convertTo(lines, from, { line: lines.length - 1, ch: lines[lines.length - 1].length }, { enableFootnoteSectionHeading });
}

async function convertTo(lines: string[], from: { line: number; ch: number }, to: { line: number; ch: number }, settings: { enableFootnoteSectionHeading: boolean; expandSelectionToWholeWords?: boolean }) {
    const doc = fakeEditor([...lines], { cursor: to, selection: { anchor: from, head: to }, edits: true, wholeDoc: true, words: true });
    await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false, ...settings }, doc));
    return { after: doc.lines, notices: messages() };
}

describe.each([true, false])("a selection of a quote's code, with the section heading setting %s", (heading) => {
    it.each([
        ["from just after the quote marker", ["Text.", "", "> ```", "> code", "> ```"], { line: 2, ch: 1 }],
        ["from its first backtick", ["Text.", "", "> ```", "> code", "> ```"], { line: 2, ch: 2 }],
        ["in a callout", ["> [!note] Title", "> ```", "> code", "> ```"], { line: 1, ch: 2 }],
        ["in a quote inside a quote", ["Text.", "", "> > ```", "> > code", "> > ```"], { line: 2, ch: 4 }],
        ["that is a math block", ["Text.", "", "> $$", "> x", "> $$"], { line: 2, ch: 2 }],
    ])("%s is refused, and the note stays as it was", async (_, lines, from) => {
        const { after, notices } = await convert(lines, from, heading);
        expect(after).toEqual(lines);
        expect(notices).toEqual([SelectionFormattingNotice]);
    });

    it("from the left margin moves the quote whole", async () => {
        const { after } = await convert(["Text.", "", "> ```", "> code", "> ```"], { line: 2, ch: 0 }, heading);
        expect(after).toEqual(["Text.", "", "[^1]", "", ...(heading ? ["# Footnotes", ""] : []), "[^1]: > ```", "    > code", "    > ```"]);
    });

    it("code outside a quote still converts", async () => {
        const { after } = await convert(["Text.", "", "```", "code", "```"], { line: 2, ch: 0 }, heading);
        expect(after).toEqual(["Text.", "", "[^1]", "", ...(heading ? ["# Footnotes", ""] : []), "[^1]: ", "    ```", "    code", "    ```"]);
    });
});

// The same cause in two more places, found by comparing the two settings over
// random notes (2026-12-24): what a selection leaves of its last line was
// not looked at, and what it leaves of a heading was let through as text.
describe.each([true, false])("a selection that leaves the rest of a block behind, with the section heading setting %s", (heading) => {
    it("does not leave the rest of a heading as plain text", async () => {
        const lines = ["Alpha.", "", "## Key results"];
        const { after, notices } = await convertTo(lines, { line: 2, ch: 0 }, { line: 2, ch: 6 }, { enableFootnoteSectionHeading: heading });
        expect(after).toEqual(lines);
        expect(notices).toEqual([SelectionFormattingNotice]);
    });

    // It is also the heading the press writes, and the check took the one
    // for the other. Only a selection that may stop inside a word gets here.
    it("nor the rest of the note's own section heading", async () => {
        const lines = ["Alpha.", "", "# Footnotes"];
        const { after, notices } = await convertTo(lines, { line: 2, ch: 0 }, { line: 2, ch: 3 }, { enableFootnoteSectionHeading: heading, expandSelectionToWholeWords: false });
        expect(after).toEqual(lines);
        expect(notices).toEqual([SelectionFormattingNotice]);
    });

    it("does not join the rest of a paragraph to a quote", async () => {
        const lines = ["Text.", "", "> A quoted line", "", "alpha beta"];
        const { after, notices } = await convertTo(lines, { line: 2, ch: 9 }, { line: 4, ch: 5 }, { enableFootnoteSectionHeading: heading });
        expect(after).toEqual(lines);
        expect(notices).toEqual([SelectionFormattingNotice]);
    });

    it("a heading's words still convert, and the heading stays", async () => {
        const { after } = await convertTo(["Alpha.", "", "## Key results"], { line: 2, ch: 7 }, { line: 2, ch: 14 }, { enableFootnoteSectionHeading: heading });
        expect(after).toEqual(["Alpha.", "", "## Key[^1]", "", ...(heading ? ["# Footnotes", ""] : []), "[^1]: results"]);
    });
});
