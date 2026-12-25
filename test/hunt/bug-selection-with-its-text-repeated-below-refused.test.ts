import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { resetNotices } from "../helpers/notices";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { DEFAULT_SETTINGS } from "../../src/settings";

// Bug (refused for no good reason): with the section heading setting on, a
// selection of whole blocks was refused when one of its lines stood again
// further down the note.
//
// The note: "Start." / "Alpha beta." / "- one" / "- two" / "Alpha beta.",
// a blank line between the blocks. Selection: from "Start." to "- two".
//
// What happened: "No footnote was created: it would break the line's
// formatting", though nothing would have broken, and with the setting off
// the selection converts.
//
// Cause: to look only at what an edit can have changed, the result gate
// first lines the two notes up by their text (editWindows). The "Alpha
// beta." left in the note was taken for the one the selection took, so the
// list was compared with the section heading. The lines a selection took
// are now marked there too, as the later line-up already marked them.
//
// Found by comparing notes in and out of quotes (2026-12-24). In beta.11 too.

beforeEach(resetNotices);

describe.each([true, false])("a selection whose text stands again below, with the section heading setting %s", (heading) => {
    it.each<[string, string[], number]>([
        ["a paragraph", ["Start.", "", "Alpha beta.", "", "- one", "- two", "", "Alpha beta."], 5],
        ["math", ["$$", "x", "$$", "", "- one", "- two", "", "$$", "x", "$$"], 5],
        ["a heading", ["Start.", "", "## Head", "", "1. one", "2. two", "", "## Head"], 5],
        ["a quote's code", ["Start.", "", "> ```", "> q", "> ```", "", "Same.", "", "> ```", "> q", "> ```"], 6],
    ])("%s: converts", async (_, lines, last) => {
        const to = { line: last, ch: lines[last].length };
        const doc = fakeEditor([...lines], { cursor: to, selection: { anchor: { line: 0, ch: 0 }, head: to }, edits: true, wholeDoc: true, words: true });
        await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false, enableFootnoteSectionHeading: heading }, doc));
        const rest = lines.slice(last + 1);
        expect(doc.lines.slice(0, 1 + rest.length)).toEqual(["[^1]", ...rest]);
        expect(doc.lines.join("\n")).toContain(`[^1]: ${lines.slice(0, last + 1).map((line, i) => (i === 0 ? line : `    ${line}`)).join("\n")}`);
    });

    // The same setting refused this one too, for a cause of its own: the
    // items taken out were compared with the heading written below them.
    it.each<[string, string[], number, string[], string[]]>([
        ["the last items of a list", ["- one", "- two", "- three"], 0, ["- one[^1]"], ["[^1]: - two", "    - three"]],
        ["the items under the last item", ["- one", "  - two", "  - three"], 2, ["- one[^1]"], ["[^1]: - two", "    - three"]],
    ])("%s, at the end of the note: move", async (_, lines, ch, left, definition) => {
        const to = { line: 2, ch: lines[2].length };
        const doc = fakeEditor([...lines], { cursor: to, selection: { anchor: { line: 1, ch }, head: to }, edits: true, wholeDoc: true, words: true });
        await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false, enableFootnoteSectionHeading: heading }, doc));
        expect(doc.lines).toEqual([...left, "", ...(heading ? ["# Footnotes", ""] : []), ...definition]);
    });

    // Two more of the same family. The items taken lined up with the same
    // items left below them; and a lone ">" between the two halves of a
    // quoted list, part of the list before and of the quote alone after,
    // counted as a line that reads differently.
    it.each<[string, string[], number, number, string[], string[]]>([
        ["the first half of a list whose halves match", ["Start.", "", "- one", "- two", "", "- one", "- two"], 2, 0, ["Start.[^1]", "", "- one", "- two"], ["[^1]: - one", "    - two"]],
        ["the last half of a quoted list, more of the quote below", ["> - one", "> - two", ">", "> - six", "> - ten", ">", "> End."], 3, 2, ["> - one", "> - two[^1]", ">", "> End."], ["[^1]: - six", "    - ten"]],
        ["the same in a quote inside an item", ["- > - one", "  > - two", "  >", "  > - six", "  > - ten", "  >", "  > End."], 3, 4, ["- > - one", "  > - two[^1]", "  >", "  > End."], ["[^1]: - six", "    - ten"]],
    ])("%s: moves", async (_, lines, first, ch, left, definition) => {
        const to = { line: first + 1, ch: lines[first + 1].length };
        const doc = fakeEditor([...lines], { cursor: to, selection: { anchor: { line: first, ch }, head: to }, edits: true, wholeDoc: true, words: true });
        await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false, enableFootnoteSectionHeading: heading }, doc));
        expect(doc.lines).toEqual([...left, "", ...(heading ? ["# Footnotes", ""] : []), ...definition]);
    });
});
