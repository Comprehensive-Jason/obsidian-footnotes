import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeEditor, type FakeEditor } from "../helpers/fake-editor";
import type FootnotePlugin from "../../src/main";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { convertSelectionToNamed, ConvertedSelection, SelectionChangedNotice, selectionPressHandled } from "../../src/commands/selection-footnote";
import { Modal } from "obsidian";
import { DEFAULT_SETTINGS } from "../../src/settings";

// BUG: the named key never works on a selection over several lines of a
// quote or callout.
//
// What the user sees: select from the middle of one quote line to the middle
// of the next, press the named key, type a name, and press Enter. The dialog
// closes with "The note changed while naming the footnote. Reselect the text
// and try again.", though nothing changed, and trying again gives the same.
// The numbered key converts the same selection.
//
// Cause: when the name comes in, the plugin checks that the note still holds
// the selected text. It compared the note's lines, with the "> " that starts
// each one, with the footnote's text, which leaves those marks out (since
// 675f798, 2026-11-11). It now remembers the note's own text for the check.
//
// Source of the expected values: the README ("The named hotkey asks you for a
// name first, then does the same"), and the numbered key on the same
// selection (bug-selection-in-quote-carries-quote-markers).
//
// Severity: medium. Review of 2026-12-24, seen in real Obsidian.

beforeEach(resetNotices);
afterEach(() => {
    vi.restoreAllMocks();
});

/** Presses the named key, and gives back the selection it hands to its dialog, which the tests then submit by hand. */
function namedPress(plugin: FootnotePlugin, doc: FakeEditor, to: { line: number; ch: number }): ConvertedSelection {
    const open = vi.spyOn(Modal.prototype, "open").mockImplementation(() => {});
    expect(selectionPressHandled(plugin, doc, null, "named", to)).toBe(true);
    const { target } = open.mock.contexts[0] as { target: { selection: ConvertedSelection } };
    return target.selection;
}

describe("bug: named selection conversion inside a multi-line quote or callout paragraph", () => {
    it("converts a two-line selection in a quote paragraph under the typed name", () => {
        const before = ["Intro.", "", "> The tide rose early", "> and fell late that day.", "", "After."];
        const from = { line: 2, ch: 11 }; // "rose early"
        const to = { line: 3, ch: 15 }; // "and fell late"
        const doc = fakeEditor([...before], { cursor: to, selection: { anchor: from, head: to }, edits: true, wholeDoc: true, words: true });
        const plugin = fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false }, doc);

        const captured = namedPress(plugin, doc, to);

        // Submit the modal with an unchanged note.
        const problem = convertSelectionToNamed(plugin, doc, captured, "tide");
        expect(problem).toBeNull();
        expect(messages()).not.toContain(SelectionChangedNotice);
        expect(doc.lines).toEqual(["Intro.", "", "> The tide[^tide] that day.", "", "After.", "", "[^tide]: rose early", "    and fell late"]);
    });

    it("the same inside a callout body", () => {
        const before = ["> [!note] Title", "> The tide rose early", "> and fell late that day.", "", "After."];
        const from = { line: 1, ch: 11 };
        const to = { line: 2, ch: 15 };
        const doc = fakeEditor([...before], { cursor: to, selection: { anchor: from, head: to }, edits: true, wholeDoc: true, words: true });
        const plugin = fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false }, doc);

        const captured = namedPress(plugin, doc, to);

        const problem = convertSelectionToNamed(plugin, doc, captured, "tide");
        expect(problem).toBeNull();
        expect(messages()).not.toContain(SelectionChangedNotice);
        expect(doc.lines).toEqual(["> [!note] Title", "> The tide[^tide] that day.", "", "After.", "", "[^tide]: rose early", "    and fell late"]);
    });

    it("control: the numbered hotkey converts the exact same selection in a quote", async () => {
        const before = ["Intro.", "", "> The tide rose early", "> and fell late that day.", "", "After."];
        const from = { line: 2, ch: 11 };
        const to = { line: 3, ch: 15 };
        const doc = fakeEditor([...before], { cursor: to, selection: { anchor: from, head: to }, edits: true, wholeDoc: true, words: true });
        await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false }, doc));
        expect(doc.lines).toEqual(["Intro.", "", "> The tide[^1] that day.", "", "After.", "", "[^1]: rose early", "    and fell late"]);
    });

    it("control: named selection conversion works on a two-line plain paragraph", () => {
        const before = ["The tide rose early", "and fell late that day."];
        const from = { line: 0, ch: 9 };
        const to = { line: 1, ch: 13 };
        const doc = fakeEditor([...before], { cursor: to, selection: { anchor: from, head: to }, edits: true, wholeDoc: true, words: true });
        const plugin = fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false }, doc);

        const captured = namedPress(plugin, doc, to);
        expect(convertSelectionToNamed(plugin, doc, captured, "tide")).toBeNull();
        expect(doc.lines).toEqual(["The tide[^tide] that day.", "", "[^tide]: rose early", "    and fell late"]);
    });
});
