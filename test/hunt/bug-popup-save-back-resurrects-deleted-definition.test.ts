import { popupRound } from "./popup-save";
import { usePopupWindow } from "./popup";
import { describe, expect, it } from "vitest";

// Bug (data loss, popup save-back family): when the popup closes while
// the definition it edits is no longer in the note, the embed's fallback
// save writes the WHOLE FILE as the embed last knew it, wiping every edit
// the user made in the main editor meanwhile and resurrecting the
// definition they deleted.
//
// Note text (creation flow, popup open on footnote 1):
//   Text[^1] more
//
//   [^1]:
// The user types "the definition" in the popup (embed dirty), and the
// embed's own 2-second debounced save is IN FLIGHT when they close the
// popup with the hotkey. The teardown then waits seconds for that save
// (the `embed.saving` loop in domTeardown), and in that window the user
// deletes the definition line (an undo of the creation, or a hand delete)
// and types " typed" in the prose above.
//
// Observed: the note comes back as the embed's stale join:
//   Text[^1] more
//
//   [^1]: the definition
// The user's " typed" is gone and the deleted definition is back.
//
// Expected: the user's edits survive. This is the same rule the pinned
// U3/U4/U5 family (test/hunt/bug-popup-save-back-wipes-main-editor-edits)
// established for the main editor being "the only writer once the popup
// closes": whatever the popup's own text does, edits the user made after
// closing are never wiped by the popup's save. For a definition that is
// gone, dropping the popup's text (a notice saying so would be best) is
// the only outcome that keeps that promise; the probe asserts the " typed"
// edit survives, whichever way the definition is settled.
//
// Cause: writeThroughMainEditor returns false when definitionSection
// finds no definition of the name (src/commands/footnote-popup.ts,
// "Reports false only when the definition is gone from the note, in which
// case the embed stays the writer"), and the fallback then calls
// embed.save(text, true), whose join uses the embed's STALE before/after.
// The header comment on writeThroughMainEditor says that save-back used to
// wipe the user's typing and the fix re-finds the definition in the
// CURRENT note; this shape (the definition deleted while the popup was up)
// still takes the old stale whole-file write.
//
// The shared popup holds the save open until the main editor changes.
//
// Found by the GLM 5.3 review (2026-11-11); Jason chose to fix it.

usePopupWindow();

describe("the popup's save-back and a definition deleted while the popup was up", () => {
    it("an undo that removes the definition (and the user's typing after it) is not wiped by the popup's fallback save", async () => {
        const result = await popupRound({
            note: ["Text[^1] more", "", "[^1]: "],
            caret: { line: 0, ch: 8 },
            name: "1",
            popupText: "the definition",
            edit: (ed) => {
                // what a Ctrl+Z of the creation leaves, plus typing carried on:
                // the definition line deleted, and " typed" added in the prose
                ed.removeLine(2);
                ed.insertAt("Text[^1]".length, " typed");
            },
        });
        // Before the fix: "Text[^1] more\n\n[^1]: the definition" - " typed"
        // is gone and the deleted definition is back.
        // Expected: the note exactly as the user left it (the blank line
        // above the deleted definition stays); the popup's text has no
        // definition to land in, so it is dropped.
        expect(result).toBe("Text[^1] typed more\n");
    });
});
