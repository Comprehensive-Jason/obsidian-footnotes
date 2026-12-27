import { resolve, pressInCell } from "./table-press";
import { describe, expect, it } from "vitest";

// A caret just inside a reference after an escaped pipe (\|) resolves one source column short, reads as OUTSIDE the reference, and insertAutonumFootnote nests a new reference inside the existing one.
// Hunt: 2026-08-09. Lens: offsets.
// Root cause: resolveTableCellCursor doesn't account for the escape byte before an escaped pipe when mapping a cell caret that sits after it back to source.

describe("table source-to-cell offset accounts for escape bytes (fixed 2026-08-10)", () => {
    it("leaves a caret BEFORE the escape unshifted", () => {
        // head 3 sits after "lef", before any escape - the mapping must not
        // shift carets that no escape byte precedes
        expect(resolve("| left \\| [^note] | tail |", "left | [^note]", 3)).toEqual({
            line: 7,
            ch: 5,
        });
    });

    it("accounts for the escape byte before a pipe when the caret is after it", () => {
        // Cell editor text omits table-source escaping. Its head 8 is just
        // inside the reference, after "["; in the raw row the same caret is one
        // column later because the pipe is represented as "\\|". Returning
        // ch 10 puts it on the reference's opening bracket, which the command
        // deliberately treats as outside and can therefore nest a new reference.
        expect(resolve("| left \\| [^note] | tail |", "left | [^note]", 8)).toEqual({
            line: 7,
            ch: 11,
        });
    });

    it("does not treat a cell caret just inside a post-escape reference as outside", async () => {
        const lines = ["| Header |", "| --- |", "| left \\| [^note] |"];
        const { cellChanges, appliedChanges } = await pressInCell(lines, "left | [^note]", 8);

        expect(cellChanges).toEqual([]);
        expect(appliedChanges.map((change) => change.text)).toEqual(["\n\n[^note]: "]);
    });
});
