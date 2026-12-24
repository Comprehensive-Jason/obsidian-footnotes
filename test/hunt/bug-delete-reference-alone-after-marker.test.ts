import { beforeEach, describe, expect, it } from "vitest";

import { judgeEdit } from "../../src/editor/result-gate";
import { deleteFootnote } from "../../src/commands/delete-footnote";
import { removeOrphanedFootnoteReferences } from "../../src/linting/rules/remove-orphaned-references";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";

// BUG: a footnote whose reference stands alone after a list marker, a task
// box, or a quote mark cannot be deleted, or takes the task box with it.
//
// What the user sees: turn a whole bullet into a footnote, which leaves
// "- [^1]", then run Delete footnote everywhere on it: "Nothing was deleted".
// The same goes for "1. [^1]", and for "> [^1]" between two lines of a quote.
// On "- [ ] [^1]" the deletion works, but the task box stops being one and
// shows as "[ ]". Delete orphaned references does the same to orphans.
//
// Cause: cutting a reference at the end of a line takes the spaces in front
// of it, and here that was the space that belongs to the marker. "- [ ]"
// without a space after it is no task box, and "-" without one reads
// differently from "- ". The quote line was left empty in the middle of its
// paragraph, which would split the paragraph in two.
//
// Source of the expected values: docs/obsidian-reading-rules.md, rule B8; the
// README ("the marker stays on the line"); and Jason's ruling Q28
// (2026-10-08), that a line left empty in the middle of a paragraph goes.
//
// Severity: medium. Review of 2026-12-24, seen in real Obsidian.

const settings = { ...DEFAULT_SETTINGS, enablePopupEditor: false };

beforeEach(() => {
    resetNotices();
});

describe("bug: deleting a footnote reference that stands alone after a list, task, or quote marker", () => {
    it("deletes a footnote from a bullet item (`- [^1]`)", async () => {
        const doc = fakeEditor(["- [^1]", "- second", "", "[^1]: moved point"], {
            wholeDoc: true,
            edits: true,
            cursor: { line: 0, ch: 4 },
        });

        await deleteFootnote(fakePlugin(settings, doc));

        expect(messages().some((m) => m.startsWith("Deleted "))).toBe(true);
        expect(doc.lines).toEqual(["- ", "- second"]);
    });

    it("deletes a footnote from a task item (`- [ ] [^1]`) without breaking the task checkbox", async () => {
        const doc = fakeEditor(["- [ ] [^1]", "- [ ] second", "", "[^1]: moved task"], {
            wholeDoc: true,
            edits: true,
            cursor: { line: 0, ch: 8 },
        });

        await deleteFootnote(fakePlugin(settings, doc));

        expect(messages().some((m) => m.startsWith("Deleted "))).toBe(true);
        // Rule B8: `- [ ]` without a trailing space is NOT a task box in Obsidian!
        expect(doc.lines).toEqual(["- [ ] ", "- [ ] second"]);
    });

    it("deletes a footnote from an ordered list item (`1. [^1]`)", async () => {
        const doc = fakeEditor(["1. [^1]", "2. second", "", "[^1]: moved step"], {
            wholeDoc: true,
            edits: true,
            cursor: { line: 0, ch: 5 },
        });

        await deleteFootnote(fakePlugin(settings, doc));

        expect(messages().some((m) => m.startsWith("Deleted "))).toBe(true);
        expect(doc.lines).toEqual(["1. ", "2. second"]);
    });

    it("deletes a footnote standing alone on a middle line of a blockquote (`> [^1]`)", async () => {
        const doc = fakeEditor(["> first line", "> [^1]", "> third line", "", "[^1]: moved line"], {
            wholeDoc: true,
            edits: true,
            cursor: { line: 1, ch: 4 },
        });

        await deleteFootnote(fakePlugin(settings, doc));

        expect(messages().some((m) => m.startsWith("Deleted "))).toBe(true);
        expect(doc.lines).toEqual(["> first line", "> third line"]);
    });

    it("the deleted reference was the quote's last line, or stood next to a blank one", async () => {
        for (const [before, after] of [
            [["> first line", "> [^1]", "", "[^1]: x"], ["> first line", ">"]],
            [["> first line", "> [^1]", ">", "> third line", "", "[^1]: x"], ["> first line", ">", ">", "> third line"]],
            [["- item", "  [^1]", "", "[^1]: x"], ["- item"]],
        ]) {
            const doc = fakeEditor([...before], { wholeDoc: true, edits: true, cursor: { line: 1, ch: 3 } });
            await deleteFootnote(fakePlugin(settings, doc));
            expect(doc.lines).toEqual(after);
        }
    });

    // Obsidian draws each of these as a paragraph and a list with one empty
    // item (Reading view, 2026-12-24)
    it.each(["- ", "* ", "1. ", "- [ ] "])("right under a paragraph, %j stays a list item", async (marker) => {
        const doc = fakeEditor(["Sources:", `${marker}[^1]`, "", "[^1]: x"], { wholeDoc: true, edits: true, cursor: { line: 1, ch: marker.length + 2 } });
        await deleteFootnote(fakePlugin(settings, doc));
        expect(doc.lines).toEqual(["Sources:", marker]);
    });

    it("text on the item's next line keeps the deletion from splitting it", async () => {
        // the text after an emptied first line would start a paragraph of its
        // own, so the deletion is refused, as it was
        const before = ["- [^1]", "  more", "", "[^1]: x"];
        const doc = fakeEditor([...before], { wholeDoc: true, edits: true, cursor: { line: 0, ch: 4 } });
        await deleteFootnote(fakePlugin(settings, doc));
        expect(doc.lines).toEqual(before);
    });

    it("removeOrphanedFootnoteReferences preserves the task box space on `- [ ] [^9]` (Rule B8)", () => {
        const before = "- [ ] [^9]\n- [ ] keep";
        const after = removeOrphanedFootnoteReferences(before);
        expect(after).toBe("- [ ] \n- [ ] keep");
    });

    it("removeOrphanedFootnoteReferences deletes an orphaned reference from `- [^9]`", () => {
        const before = "- [^9]\n- keep";
        const after = removeOrphanedFootnoteReferences(before);
        expect(after).toBe("- \n- keep");
    });

    it("control: deletes a footnote when another word sits on the bullet line (`- word [^1]`)", async () => {
        const doc = fakeEditor(["- word [^1]", "- second", "", "[^1]: note"], {
            wholeDoc: true,
            edits: true,
            cursor: { line: 0, ch: 9 },
        });

        await deleteFootnote(fakePlugin(settings, doc));

        expect(messages().some((m) => m.startsWith("Deleted "))).toBe(true);
        expect(doc.lines).toEqual(["- word", "- second"]);
    });
});

// The first version of the fix kept the space after every kind of marker, and
// its exception in the result gate asked too little (review of the fix,
// 2026-12-24).
describe("only a list marker or a task box keeps its space, and only a footnote's own line may be left with its marker alone", () => {
    // rule E2: "[^a]: " with a space takes in the line written under it, and
    // "[^a]:" does not
    it.each([
        ["a definition's label", "See[^a].\n\n[^a]: [^9]", "See[^a].\n\n[^a]:"],
        ["a callout's title", "> [!note] [^9]\n> body", "> [!note]\n> body"],
    ])("%s loses the space with the reference", (_name, before, after) => {
        expect(removeOrphanedFootnoteReferences(before)).toBe(after);
    });

    it.each([
        ["a placeholder", ["- [^]"], ["- "]],
        ["a name with a space, which is plain text", ["- [^my note]"], ["- "]],
        ["the same in a quote", ["> [^my note]"], [">"]],
        ["the same in a task", ["- [ ] [^my note]"], ["- [ ] "]],
    ])("the gate refuses an edit that takes %s nobody asked about", (_name, before, after) => {
        expect(judgeEdit(before, after, {}).pass).toBe(false);
    });

    it("the gate refuses a marker left without its space", () => {
        expect(judgeEdit(["- [^1]", "- second"], ["-", "- second"], { removed: ["1"] }).pass).toBe(false);
        expect(judgeEdit(["- [^1]", "- second"], ["- ", "- second"], { removed: ["1"] }).pass).toBe(true);
    });
});
