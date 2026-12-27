import { describe, expect, it } from "vitest";

import { fakeEditor as sharedFakeEditor, FakeEditor } from "./helpers/fake-editor";

import {
    planFootnoteRename,
    RenameTargetNotice,
    renameTargetAtCursor,
} from "../src/commands/rename-footnote";
import { simulateChanges } from "../src/editor/insertion-liveness";

// The rename planner's exact wording, collisions, and edits. Written from
// mutation testing (2026-08-12), which changes the source on purpose and
// lists each change that no test noticed; test/rename-footnote.test.ts holds
// the behavior as a user sees it.

function renameDoc(lines: string[]): FakeEditor {
    return sharedFakeEditor(lines, { wholeDoc: true });
}

describe("renameTargetAtCursor", () => {
    // Other tests compare the toast with this constant, so the wording is pinned here.
    it("explains itself in exactly these words", () => {
        expect(RenameTargetNotice).toBe(
            "Place the cursor on a footnote reference or definition to rename it.",
        );
    });

    // Right after the label's colon the definition's text begins.
    it("sees nothing with the caret exactly at the label's end", () => {
        expect(
            renameTargetAtCursor(renameDoc(["[^x]: d"]), { line: 0, ch: 5 }),
        ).toBeNull();
        // one column earlier is still the label
        expect(
            renameTargetAtCursor(renameDoc(["[^x]: d"]), { line: 0, ch: 4 }),
        ).toBe("x");
    });

    // A label in a fence is plain text (#41).
    it("sees nothing in a code-fenced definition label", () => {
        expect(
            renameTargetAtCursor(renameDoc(["```", "[^x]: d", "```"]), {
                line: 1,
                ch: 3,
            }),
        ).toBeNull();
    });
});

describe("planFootnoteRename's refusals", () => {
    // one shared sentence for every character a name cannot hold (2026-09-05)
    it.each(["a#b", "a[b", "bad name", "tick`y"])("gives the exact reason for %s", (name) => {
        expect(planFootnoteRename(renameDoc(["a[^x]", "", "[^x]: d"]), "x", name)).toEqual({
            kind: "invalid",
            reason: 'Footnote names can\'t contain spaces, backticks, brackets, or "#".',
        });
    });

    // Only the definitions carry the new name here.
    it("refuses a name taken by a definition with no reference", () => {
        expect(
            planFootnoteRename(
                renameDoc(["a[^x]", "", "[^x]: d", "[^z]: e"]),
                "x",
                "z",
            ),
        ).toEqual({ kind: "collision" });
    });

    // Only a reference carries the new name here.
    it("refuses a name taken by a reference with no definition", () => {
        expect(
            planFootnoteRename(
                renameDoc(["a[^x] b[^z]", "", "[^x]: d"]),
                "x",
                "z",
            ),
        ).toEqual({ kind: "collision" });
    });
});

describe("planFootnoteRename's change set", () => {
    it("leaves every other footnote's references and label alone", () => {
        const lines = ["a[^x] b[^y]", "", "[^x]: d", "[^y]: e"];
        const plan = planFootnoteRename(renameDoc(lines), "x", "w");
        expect(plan).toMatchObject({ kind: "renamed", count: 2 });
        if (plan.kind !== "renamed") throw new Error("unreachable");
        expect(simulateChanges(lines, plan.changes)).toEqual([
            "a[^w] b[^y]",
            "",
            "[^w]: d",
            "[^y]: e",
        ]);
    });

    // The longer name moves the other reference along its line.
    it("survives a lengthening rename with occurrences on both sides of another", () => {
        const lines = ["a[^x] b[^y] c[^x]", "", "[^x]: d", "[^y]: e"];
        const plan = planFootnoteRename(renameDoc(lines), "x", "xx");
        expect(plan).toMatchObject({ kind: "renamed", count: 3 });
        if (plan.kind !== "renamed") throw new Error("unreachable");
        expect(simulateChanges(lines, plan.changes)).toEqual([
            "a[^xx] b[^y] c[^xx]",
            "",
            "[^xx]: d",
            "[^y]: e",
        ]);
    });
});
