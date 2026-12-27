import { usePopupWindow, openPopup, closePopup } from "./popup";
import { clipboardEvent } from "./clipboard";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { noticed, resetNotices } from "../helpers/notices";
import { handlePaste, resetCarryRegister } from "../../src/commands/carry-footnotes-hooks";
import { dismissFootnotePopup, settleFootnotePopupWithFeedback } from "../../src/commands/footnote-popup";
import { PasteNestedNotice } from "../helpers/toasts";

// spec question: should a paste that carries footnotes be allowed to land
// inside another footnote, with the caret in a definition's body or
// inside an inline footnote?
//
// What it does now: the paste is taken over as anywhere else. The pasted
// reference lands inside the other footnote, so one footnote is nested in
// another, and its definition is added at the bottom as usual. Inside an
// inline footnote ("^[inline ]") this happens with no word at all.
// What a user might expect: the plugin prevents nesting everywhere else
// (ADR 0001), so either the paste is refused with a toast, or the text
// lands without the footnote machinery, or it lands and lint flags it.
// Why it is a question and not a bug: ADR 0001 covers what the plugin
// creates, and a paste is the user's own text arriving. The ADR also says
// hand-typed nesting is "surfaced by lint, never" destroyed, so landing it
// and leaving lint to speak is one defensible reading. Which way pastes go
// is Jason's call.
//
// Hunt 2026-10-02, round 1, lens carry-hook. Cluster C20.
//
// Answered for the first two cases (Jason's rulings B4 and 4, 2026-10-07
// and 2026-10-08, stage 3 of the result gate design): the result gate
// refuses the paste as nested, nothing is pasted, and the notice says
// "Nothing was pasted: the pasted footnotes would land inside another
// footnote." They were it.fails until then.
//
// Source of truth: docs/adr/0001-no-nested-footnotes.md ("We refuse to
// create nesting anywhere") and GLOSSARY.md's Nested footnote entry
// ("Prevented plugin-wide").
//
// Added 2026-10-06 (hunt 2026-10-06, cycle 3, lens carry, cluster K7):
// two more cases of the same question, where the pasted footnote is
// merged into the very definition the paste lands in, so that definition
// ends up citing itself. See the last describe block. Origin: the
// main-editor case is pre-existing; the popup case is new since cec4352,
// from 1c6a871, which plans a paste in the popup against the whole note
// (before it, the popup's paste saw no definition to merge into).

// A fake editor holding `lines`, with the selection running from `from`
// to `to` (the same place when nothing is selected).
function editor(lines: string[], from: { line: number; ch: number }, to = from) {
    return fakeEditor(lines, { wholeDoc: true, edits: true, cursor: from, selection: { anchor: from, head: to } });
}

const on = { carryFootnotesOnCopy: true };

beforeEach(() => {
    resetNotices();
    resetCarryRegister();
});

describe("spec question: a paste that carries footnotes, with the caret inside another footnote", () => {
    it("a paste with the caret on a definition line does not nest a footnote inside that definition: nothing is pasted", () => {
        const dest = editor(["a[^1]", "", "[^1]: one "], { line: 2, ch: 10 });
        const event = clipboardEvent("c[^7]\n\n[^7]: seven");
        handlePaste(fakePlugin(on, dest), event as never, dest);
        // Before the ruling line 2 became "[^1]: one c[^7]".
        expect(dest.lines[2]).not.toContain("[^7]");
        expect(dest.lines).toEqual(["a[^1]", "", "[^1]: one "]);
        expect(event.defaultPrevented).toBe(true);
        expect(noticed(PasteNestedNotice)).toBe(true);
    });

    it("a paste inside an inline footnote does not nest a footnote: nothing is pasted", () => {
        const dest = editor(["a^[inline ] b"], { line: 0, ch: 10 });
        handlePaste(fakePlugin(on, dest), clipboardEvent("c[^7]\n\n[^7]: seven") as never, dest);
        // Before the ruling line 0 became "a^[inline c[^7]] b".
        expect(dest.lines[0]).not.toMatch(/\^\[inline c\[\^7\]/);
        expect(dest.lines).toEqual(["a^[inline ] b"]);
        expect(noticed(PasteNestedNotice)).toBe(true);
    });
});

// The cases added 2026-10-06 (hunt 2026-10-06, cycle 3, lens carry,
// cluster K7). The pasted footnote's definition has the same text as the
// definition the paste lands in, so the paste reuses that very
// definition: the pasted reference takes its name, and the definition
// ends up citing itself ("[^1]: the source see[^1]"). It happens with the
// caret at the end of a definition line in the note, and in the footnote
// popup open on that footnote. The same question as above: should a
// paste be allowed to nest a footnote inside another, here inside itself?
//
// The popup case opens the popup over a modelled embed, the same model as
// the pin bug-carry-paste-into-popup-ignores-note: the embed holds one
// definition's text in the popup's editor and joins it back into the note
// on every change, with a tab after each line break. The popup reaches
// for `window` and MutationObserver, which the test environment lacks;
// stand-ins go in for the run and come out after.
usePopupWindow();
afterEach(async () => {
    dismissFootnotePopup();
    await settleFootnotePopupWithFeedback();
});

// These two pass since the fix for cluster M2 (hunt 2026-10-06 cycle 3,
// pin bug-cut-kept-definition-lazy-join-paste-back): the paste reads the
// note's definitions with the pasted text already in place, so the
// definition the paste lands in no longer reads "the source" and is not
// offered for a merge. That is option (a) of the triage's Q7, which
// Jason has not ruled on yet; if he picks (b), these change.
describe("spec question: a paste merged into the very definition it lands in", () => {
    it("a paste inside a definition's own text is not merged into that same definition (no self-citing definition)", () => {
        const dest = editor(["Mine[^1].", "", "[^1]: the source"], { line: 2, ch: "[^1]: the source".length });
        handlePaste(fakePlugin(on, dest), clipboardEvent(" see[^7]\n\n[^7]: the source") as never, dest);
        const def = dest.lines.find((l) => l.startsWith("[^1]:")) ?? "";
        // Today the line reads "[^1]: the source see[^1]".
        expect(def.slice(5)).not.toContain("[^1]");
    });

    it("a pasted footnote is not merged into the very footnote the popup is editing (no self-citing definition)", async () => {
        const { editor: main, popup, plugin } = await openPopup("Mine[^1].\n\n[^1]: the source", "1");
        handlePaste(plugin, clipboardEvent(" see[^7]\n\n[^7]: the source") as never, popup);
        await closePopup();
        // [^1]'s own definition does not cite [^1]; today it reads "[^1]: the source see[^1]"
        const def = main.getValue().split("\n").find((l) => l.startsWith("[^1]:")) ?? "";
        expect(def.slice(5)).not.toContain("[^1]");
    });
});
