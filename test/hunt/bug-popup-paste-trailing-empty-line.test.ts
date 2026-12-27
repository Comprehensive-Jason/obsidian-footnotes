import { usePopupWindow, openPopup, closePopup, clipboardEvent } from "./popup";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { handlePaste, resetCarryRegister } from "../../src/commands/carry-footnotes-hooks";
import { dismissFootnotePopup, settleFootnotePopupWithFeedback } from "../../src/commands/footnote-popup";
import { resetNotices } from "../helpers/notices";

// BUG (wrong output): a carried paste into the footnote popup whose text
// ends in an empty line is left to the editor, and the pasted definition
// goes into the footnote's own text.
//
// What the user would see: the note reads "Mine[^1] and more[^2]." with
// "[^1]: my own source", and [^2]'s definition is "first" with an empty
// line under it (the user pressed Enter at the end of it in the popup).
// With the popup open on [^2] and the caret back at the end of "first",
// they paste " see x[^1]" copied from another note with its own
// "[^1]: their source". The plugin does not take the paste over, so the
// editor pastes the raw clipboard: the definition line lands inside
// [^2]'s text, and the note now defines [^1] twice. Obsidian shows only
// the last definition of a name, so the user's own source is hidden.
// This is the bug the pin bug-carry-paste-into-popup-ignores-note fixed,
// back again for this shape of popup.
//
// Hunt 2026-10-06, cycle 3, lens carry. Cluster K4.
//
// Origin: pre-existing (a new face of the popup paste path 1c6a871 added).
//
// Source of truth: the pin bug-carry-paste-into-popup-ignores-note (a
// carried paste in the popup is planned against the whole note, and its
// definitions go into the note where a creation press would put them),
// and the carry docstring in src/commands/carry-footnotes-hooks.ts.
//
// Cause: landCarriedText plans the definitions against the whole note,
// and the append (planDefinitionAppend) puts the new definition between
// the popup's two lines, after "first" and before the empty last line.
// PopupSection.around in src/commands/footnote-popup.ts then finds the
// popup's new text neither right after the text before it nor right
// before the text after it, returns null, and landCarriedText gives the
// paste back to the editor.

// The popup reaches for `window` and MutationObserver, which the test
// environment lacks; stand-ins go in for the run and come out after.
usePopupWindow();
beforeEach(() => {
    resetNotices();
    resetCarryRegister();
});
afterEach(async () => {
    dismissFootnotePopup();
    await settleFootnotePopupWithFeedback();
});

describe("bug: a carried paste in a popup whose text ends in an empty line", () => {
    it("a paste in a popup whose text ends in an empty line still takes the paste over and lands the definition in the note", async () => {
        // the popup holds "first" and an empty second line (Enter pressed at its end); the caret is back at the end of "first"
        const at = { line: 0, ch: "first".length };
        const { editor, popup, plugin } = await openPopup("Mine[^1] and more[^2].\n\n[^1]: my own source\n[^2]: first\n\t", "2", { selection: { anchor: at, head: at } });
        expect(popup.getValue()).toBe("first\n");
        const took = handlePaste(plugin, clipboardEvent(" see x[^1]\n\n[^1]: their source") as never, popup);
        // When the plugin declines, the editor pastes the raw clipboard, and
        // the definition line goes into the popup. Today `took` is false.
        expect(took).toBe(true);
        await closePopup();
        const note = editor.getValue();
        expect(note.split("\n").filter((l) => /^\s*\[\^1\]:/.test(l))).toEqual(["[^1]: my own source"]);
    });
});
