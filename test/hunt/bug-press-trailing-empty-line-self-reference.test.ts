import { beforeEach, describe, expect, it } from "vitest";

import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { fakeEditor, FakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { resetNotices } from "../helpers/notices";

// BUG (wrong output on default settings): a numbered press on the empty
// last line of a note with no footnotes yet writes the new reference
// inside its own definition.
//
// What the user would see: the note reads "Alpha bravo, charlie." and then
// an empty line, the usual state after pressing Enter. They press the
// numbered key on that empty line. The note ends with the line
// "[^1]: [^1]": the reference sits inside the footnote it points at, and
// the prose has no reference at all. The same happens with two empty lines
// at the end and the caret on the middle one, and with a second caret on
// the empty line during a two-caret press.
//
// Hunt 2026-10-02, round 3, lens press. Cluster R1. Checked against the
// real @codemirror/state as well as the fake editor (it writes
// "Alpha bravo, charlie.\n\n[^1]: [^1]"). This is the press twin of round
// 2's paste bug, bug-paste-trailing-blank-glues-body.
//
// Source of truth: ADR 0001 (the plugin never creates a nested footnote).
// A reference belongs in the prose, outside every definition.
//
// Cause: with Remove blank last lines on (the default), the definition
// append trims the note's trailing empty lines, and that trimmed range ends
// at the caret. The reference is written at the caret, so CodeMirror puts
// it after the new label instead of before it.
//
// Characterization of the repair for #75. The reference stays in the prose.

/** A fake editor holding `lines` with one caret at line, ch. */
function ed(lines: string[], line: number, ch: number): FakeEditor {
    return fakeEditor(lines, { cursor: { line, ch }, edits: true, wholeDoc: true, words: true });
}

/** The plugin on its shipped defaults, with the popup off so the caret stays in the note. */
function pl(doc: FakeEditor) {
    return fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false }, doc);
}

beforeEach(resetNotices);

describe("a numbered press on the note's trailing empty line", () => {
    it("keeps the reference out of its own definition", async () => {
        const lines = ["Alpha bravo, charlie.", ""];
        const doc = ed(lines, 1, 0);
        await insertAutonumFootnote(pl(doc));
        expect(doc.lines).toEqual(["Alpha bravo, charlie.", "[^1]", "", "[^1]: "]);
    });

    it("on the middle of two trailing empty lines keeps the reference out of its own definition", async () => {
        const lines = ["Alpha", "", ""];
        const doc = ed(lines, 1, 0);
        await insertAutonumFootnote(pl(doc));
        expect(doc.lines).toEqual(["Alpha", "[^1]", "", "[^1]: "]);
    });

    // Issue #75 (2026-12-08), reported on 0.2.0: the same bug in a note
    // with no text at all, only empty lines, on the reporter's settings
    // (a "---" section heading, lint on creation with move-to-bottom and
    // reindex). 0.2.0 wrote "\n---\n\n[^1]: [^1]"; the reporter expected,
    // and the fix gives, the reference on the caret's line above the
    // heading. These cases were added after the fix, so they guard
    // against its return rather than having been red first.
    const reporterSettings = {
        ...DEFAULT_SETTINGS,
        enablePopupEditor: false,
        enableFootnoteSectionHeading: true,
        footnoteSectionHeading: "---",
        lintOnFootnoteCreation: true,
        lintMoveToBottom: true,
        lintReindex: true,
    };
    for (const [lines, line, expected] of [
        [["", ""], 1, ["", "[^1]", "", "---", "", "[^1]: "]],
        [["", "", ""], 2, ["", "", "[^1]", "", "---", "", "[^1]: "]],
    ] as [string[], number, string[]][]) {
        it(`in a note of ${lines.length} empty lines, on line ${line}, keeps the reference above the heading (issue #75)`, async () => {
            const doc = ed([...lines], line, 0);
            await insertAutonumFootnote(fakePlugin(reporterSettings, doc));
            expect(doc.lines).toEqual(expected);
        });
    }

    it("two carets, one of them on the trailing empty line: no reference ends up inside the definition", async () => {
        const lines = ["Alpha bravo", ""];
        const doc = fakeEditor(lines, {
            carets: [
                { line: 0, ch: 5 },
                { line: 1, ch: 0 },
            ],
            edits: true,
            wholeDoc: true,
            words: true,
        });
        await insertAutonumFootnote(pl(doc));
        expect(doc.lines).toEqual(["Alpha[^1] bravo", "[^1]", "", "[^1]: "]);
    });
});
