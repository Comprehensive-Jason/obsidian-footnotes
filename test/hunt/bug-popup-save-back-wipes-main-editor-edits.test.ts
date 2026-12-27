import { popupRound } from "./popup-save";
import { usePopupWindow } from "./popup";
import { describe, expect, it } from "vitest";

// BUG (data loss, narrow window): when the footnote popup closes, its
// save-back can wipe what the user did in the main editor in the moment
// after.
//
// What the user would see: they write a definition in the popup, close it,
// and carry straight on in the note. In three shapes the edit they just
// made disappears a moment later:
// - U3: the popup's definition is the note's last line and something lands
//   below it right after closing (a carried paste appends its definition
//   there). The appended definition is deleted.
// - U4: a fenced code example or a %% comment further down holds a copy of
//   the same label ("[^1]: example"). Typing done above the definitions is
//   wiped.
// - U5: the definitions sit in a callout above the prose ("> [^1]: ").
//   Typing done below the callout is wiped.
// The window is narrow: the popup must close while its own two-second save
// is still being worked out, and the main note must change within about
// 80 ms. A smoke test in the B31 style (scripts/smoke-test.mjs, the test
// "typing right after the popup closes is never wiped by the popup's own
// save (B31, 2026-09-16)", which closes the popup and edits in one eval)
// would reproduce each one deterministically. U5 also needs a live check
// that the popup opens on a quoted definition at all.
//
// Hunt 2026-10-02, round 4, lens plumbing. Clusters U3, U4, and U5. They
// share one cause and one fake popup, so they share this file.
//
// Source of truth: the comment above writeThroughMainEditor in
// src/commands/footnote-popup.ts ("The note is read AFTER that join,
// because the user may already be typing in it: that typing is the whole
// point, and it must survive. The section is found by its label rather
// than by its old offset for the same reason"), and commit 590ca79 ("the
// main editor is the only writer once the popup closes ... found by its
// label so typing above it survives").
//
// Severity: high when it happens (the user's own text is lost), but rare.
//
// Cause: writeThroughMainEditor finds the end of the popup's section by
// two shortcuts. When the note still ends with the text that followed the
// section (`after`), the section is taken to run up to that text; with an
// empty `after` (U3) that is the end of the note, so whatever was appended
// below goes. When the label has moved, it is searched for with
// lastIndexOf on the raw text, which does not know about code or comments,
// so the fenced or commented copy is found instead (U4); and the fallback
// reads only left-margin definition blocks, so a quoted label forms no
// block (U5). In U4 and U5 the save-back gives up, and the popup's own
// stale save writes the whole file as it last knew it.
//
// The fake popup follows the shape obsidian-internals.ts documents:
// `before` is the file up to and including the label ("...[^1]: "),
// `after` the file after the section, save(text, false) fills `data` with
// before + text + after and writes nothing, and save(text, true) writes
// that joined text to disk, which Obsidian folds back into the open view.
// Obsidian's lookup takes the FIRST matching label (pinned in
// bug-duplicate-definition-popup).

// The popup reaches for `window` and MutationObserver, which the test
// environment lacks; stand-ins go in for the run and come out after.
usePopupWindow();

describe("U3: the popup's save-back and a definition appended below its own", () => {
    it("a definition that lands BELOW the popup's own (a carried paste right after closing) is not wiped", async () => {
        // The popup's definition is the note's last line, so the embed's
        // `after` is "" and every note ends with it.
        const result = await popupRound({
            note: ["Text[^1] more", "", "[^1]: "],
            caret: { line: 0, ch: 8 },
            name: "1",
            popupText: "the definition",
            edit: (ed) => {
                // What the carried paste writes for a clipboard "pasted[^2]"
                // carrying "[^2]: carried": the text at the caret, and the
                // definition appended after the last definition block.
                const value = ed.getValue();
                ed.setValue(value + "\n[^2]: carried");
                ed.insertAt("Text[^1]".length, " pasted[^2]");
            },
        });
        // Before the fix: the "[^2]: carried" line is gone.
        expect(result).toBe(["Text[^1] pasted[^2] more", "", "[^1]: the definition", "[^2]: carried"].join("\n"));
    });
});

describe("U4: the popup's save-back and a copy of the label below the definitions", () => {
    it("control: typing ABOVE the definition survives and the definition gets the popup's text", async () => {
        const result = await popupRound({
            note: ["Text[^1] more", "", "[^1]: "],
            caret: { line: 0, ch: 8 },
            name: "1",
            popupText: "the definition",
            edit: (ed) => {
                ed.insertAt("Text[^1]".length, " typed");
            },
        });
        expect(result).toBe(["Text[^1] typed more", "", "[^1]: the definition"].join("\n"));
    });

    it("typing above survives when a fenced example of the same label sits below the definitions", async () => {
        // In Reading view the fenced "[^1]: example" is code, not a definition
        // (a fence at the left margin after a blank line ends the footnote),
        // so the popup's [^1] is the only definition.
        const result = await popupRound({
            note: ["Text[^1] more", "", "[^1]: ", "", "```", "[^1]: example", "```"],
            caret: { line: 0, ch: 8 },
            name: "1",
            popupText: "the definition",
            edit: (ed) => {
                ed.insertAt("Text[^1]".length, " typed");
            },
        });
        // Before the fix: " typed" is gone.
        expect(result).toBe(
            ["Text[^1] typed more", "", "[^1]: the definition", "", "```", "[^1]: example", "```"].join("\n"),
        );
    });

    it("typing above survives when a commented-out copy of the label sits below the definitions", async () => {
        const result = await popupRound({
            note: ["Text[^1] more", "", "[^1]: ", "", "%%", "[^1]: an old draft", "%%"],
            caret: { line: 0, ch: 8 },
            name: "1",
            popupText: "the definition",
            edit: (ed) => {
                ed.insertAt("Text[^1]".length, " typed");
            },
        });
        // Before the fix: " typed" is gone.
        expect(result).toBe(
            ["Text[^1] typed more", "", "[^1]: the definition", "", "%%", "[^1]: an old draft", "%%"].join("\n"),
        );
    });
});

describe("U5: the popup's save-back and a definition inside a callout", () => {
    it("typing BELOW a quoted definition survives (definitions in a callout above the prose)", async () => {
        // The popup opened from the reference below the callout; after
        // closing it, the user carries on typing after the reference.
        const result = await popupRound({
            note: ["> [!note] Sources", "> [^1]: ", "", "Text[^1] more"],
            caret: { line: 3, ch: 8 },
            name: "1",
            popupText: "the definition",
            edit: (ed) => {
                ed.insertAt(ed.getValue().length - " more".length, " typed");
            },
        });
        // Before the fix: " typed" is gone.
        expect(result).toBe(["> [!note] Sources", "> [^1]: the definition", "", "Text[^1] typed more"].join("\n"));
    });

    it("control: typing BELOW a column-0 definition survives (issue #55 layout)", async () => {
        const result = await popupRound({
            note: ["Intro.", "", "[^1]: ", "", "## Next", "Text[^1] more"],
            caret: { line: 5, ch: 8 },
            name: "1",
            popupText: "the definition",
            edit: (ed) => {
                ed.insertAt(ed.getValue().length - " more".length, " typed");
            },
        });
        expect(result).toBe(["Intro.", "", "[^1]: the definition", "", "## Next", "Text[^1] typed more"].join("\n"));
    });
});
