import { describe, expect, it } from "vitest";

import { readNote } from "../src/parsing/note-reading";

describe("NoteReading.maskedLine", () => {
    it("returns an empty string for an out-of-range index", () => {
        expect(readNote(["only line"]).maskedLine(5)).toBe("");
        expect(readNote([]).maskedLine(0)).toBe("");
    });
});

// What the masked twin blots on a line, now read off the note reading
// (runtime swap, step 2, 2026-10-03; the one-line masker these tests used
// to drive is gone): code spans and comments claim content leftmost-first,
// as CommonMark and Obsidian read them, and a comment may run on into the
// lines of its paragraph.
describe("the masked twin of a line", () => {
    const NUL = (n: number) => "\0".repeat(n);

    it("masks frontmatter whole, and fenced lines in a quote", () => {
        const masked = (lines: string[]) => lines.map((_, i) => readNote(lines).maskedLine(i));
        expect(masked(["---", "footnote-prefix: 2.", "---", "body [^4]"])).toEqual([NUL(3), NUL(19), NUL(3), "body [^4]"]);
        expect(masked(["> ```", "> still [^6] fenced", "> ```", "after [^6]"])).toEqual([NUL(5), NUL(19), NUL(5), "after [^6]"]);
    });

    it("masks a comment from its opener to the end of the line when a later line of the paragraph closes it", () => {
        const lines = ["ab <!-- open", "gone --> live"];
        expect(readNote(lines).maskedLine(0)).toBe("ab " + NUL("<!-- open".length));
        expect(readNote(lines).regionOpenAt(1)).toBe(true);
        // the line the comment closes on is masked up to its closer
        expect(readNote(lines).maskedLine(1)).toBe(NUL("gone -->".length) + " live");
    });

    it("a comment claims backticks inside it; code claims openers inside it", () => {
        // comment first: its closer inside the backticks still closes it
        expect(readNote(["x <!-- a `--> ` b"]).maskedLine(0)).toBe("x " + NUL("<!-- a `-->".length) + " ` b");
        // code first: the opener inside the span never starts a comment
        expect(readNote(["`<!--` b", "after -->"]).regionOpenAt(1)).toBe(false);
    });

    it("escaped openers of both kinds are literal", () => {
        expect(readNote(["\\<!-- x"]).maskedLine(0)).toBe("\\<!-- x");
        expect(readNote(["\\`not code` x"]).maskedLine(0)).toBe("\\`not code` x");
    });

    it("a comment opener nothing in its paragraph closes is literal text", () => {
        expect(readNote(["a <!-- b", "c"]).maskedLine(0)).toBe("a <!-- b");
        expect(readNote(["a <!--> b", "c"]).regionOpenAt(1)).toBe(false);
        expect(readNote(["a <!---> b", "c"]).regionOpenAt(1)).toBe(false);
    });
});

// REVERSED 2026-08-10: Jason verified live that "$" inside a footnote
// reference is id text, not math - nearby dollar-signed ids never pair
describe("dollars inside references vs math", () => {
    it("two dollar-signed ids on one line never pair into math", () => {
        const line = "b[^a$9] a[^a$4] end";
        expect(readNote([line]).maskedLine(0)).toBe(line);
    });

    it("a reference BETWEEN two dollars is still math content", () => {
        const masked = readNote(["cost $[^7]$ real[^1]"]).maskedLine(0);
        expect(masked).toBe("cost " + "\0".repeat("$[^7]$".length) + " real[^1]");
    });
});
