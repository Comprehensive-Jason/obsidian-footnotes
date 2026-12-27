import type { Editor, EditorChange, EditorPosition } from "obsidian";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import FootnotePlugin from "../src/main";
import {
    adjustFootnotePosition,
    endOfWordOffset,
    moveCursorAndSetJumpPoint,
} from "../src/editor/cursor-motion";
import {
    caretInsideMaskedSpan,
    safeInsertionCh,
    simulateChanges,
} from "../src/editor/insertion-liveness";
import { readNote } from "../src/parsing/note-reading";

// The caret and insertion helpers, tested directly: which calls a jump
// makes, where a word ends, and which columns are safe to write at. Written
// from mutation testing (2026-08-12), which changes the source on purpose
// and lists each change that no test noticed.

// ---------- moveCursorAndSetJumpPoint harness ----------

interface MotionRecord {
    focusCalls: number;
    transactions: {
        changes?: EditorChange[];
        selection?: { from: EditorPosition };
    }[];
    setCursorCalls: EditorPosition[];
    scrollCalls: { range: unknown; center: unknown }[];
}

/** The CM5-compatibility editor the vim jumplist is handed ("SIC two levels deep"): identity is all that matters. */
const CM_FIVE = { id: "cm5-compat" };

/**
 * A main editor that records every call the primitive can make. `focus`
 * chooses what nestedSubEditorOwnsFocus will see: no `cm` at all, a cell
 * sub-editor holding focus (a nested, contained element), or the main
 * editor holding it itself (activeElement IS contentDOM).
 */
function motionEditor(
    focus: "no-cm" | "cell-owns-focus" | "main-owns-focus" = "main-owns-focus",
): { doc: Editor; record: MotionRecord } {
    const record: MotionRecord = {
        focusCalls: 0,
        transactions: [],
        setCursorCalls: [],
        scrollCalls: [],
    };
    const nestedEl = {};
    const contentDOM: {
        ownerDocument: { activeElement: unknown };
        contains: (el: unknown) => boolean;
    } = {
        ownerDocument: { activeElement: null },
        contains: (el: unknown) => el === nestedEl,
    };
    contentDOM.ownerDocument.activeElement =
        focus === "cell-owns-focus" ? nestedEl : contentDOM;
    const cm = {
        contentDOM,
        cm: CM_FIVE,
        focus() {
            record.focusCalls++;
        },
    };
    const doc = {
        cm: focus === "no-cm" ? undefined : cm,
        transaction(spec: {
            changes?: EditorChange[];
            selection?: { from: EditorPosition };
        }) {
            record.transactions.push(spec);
        },
        setCursor(pos: EditorPosition) {
            record.setCursorCalls.push(pos);
        },
        scrollIntoView(range: unknown, center: unknown) {
            record.scrollCalls.push({ range, center });
        },
    };
    return { doc: doc as unknown as Editor, record };
}

function motionPlugin(vimMode = false): FootnotePlugin {
    return {
        app: {
            vault: {
                // only the real key reports vim mode - a mutated key literal
                // reads as "off"
                getConfig: (key: string) => key === "vimMode" && vimMode,
            },
        },
    } as unknown as FootnotePlugin;
}

const OLD_POS: EditorPosition = { line: 1, ch: 2 };
const NEW_POS: EditorPosition = { line: 4, ch: 0 };
const CHANGES: EditorChange[] = [{ from: { line: 0, ch: 0 }, text: "[^1]" }];

// `activeWindow` is an Obsidian-supplied global with no stand-in under
// vitest; the vim tests install a fake and (isolate: false) put the slot
// back exactly as they found it so no other file in the worker sees it.
const globalSlot = globalThis as unknown as { activeWindow?: unknown };
let hadActiveWindow = false;
let savedActiveWindow: unknown;
const vimJumps: { cm: unknown; from: EditorPosition; to: EditorPosition }[] = [];

beforeEach(() => {
    hadActiveWindow = "activeWindow" in globalSlot;
    savedActiveWindow = globalSlot.activeWindow;
    vimJumps.length = 0;
});

afterEach(() => {
    if (hadActiveWindow) globalSlot.activeWindow = savedActiveWindow;
    else delete globalSlot.activeWindow;
});

function installVimAdapter(withAdapter = true): void {
    globalSlot.activeWindow = withAdapter
        ? {
              CodeMirrorAdapter: {
                  Vim: {
                      getVimGlobalState_: () => ({
                          jumpList: {
                              add(
                                  cm: unknown,
                                  from: EditorPosition,
                                  to: EditorPosition,
                              ) {
                                  vimJumps.push({ cm, from, to });
                              },
                          },
                      }),
                  },
              },
          }
        : // vim mode on, but a future Obsidian without the CM5 adapter
          {};
}

describe("moveCursorAndSetJumpPoint: sub-editor focus handoff", () => {
    // Without it, typing after the jump would still go to the table cell.
    it("hands focus back to the main editor when a cell sub-editor owns it", () => {
        const { doc, record } = motionEditor("cell-owns-focus");
        moveCursorAndSetJumpPoint(doc, OLD_POS, NEW_POS, motionPlugin());
        expect(record.focusCalls).toBe(1);
    });

    it("does not re-focus when the main editor already owns focus", () => {
        const { doc, record } = motionEditor("main-owns-focus");
        moveCursorAndSetJumpPoint(doc, OLD_POS, NEW_POS, motionPlugin());
        expect(record.focusCalls).toBe(0);
    });
});

describe("moveCursorAndSetJumpPoint: one transaction, never two dispatches", () => {
    // The issue-#28 corruption class: text edits and the caret move must
    // leave as a SINGLE transaction, the selection resolved against the
    // post-change document.
    it("sends the changes and the selection in one transaction, with no setCursor", () => {
        const { doc, record } = motionEditor();
        moveCursorAndSetJumpPoint(doc, OLD_POS, NEW_POS, motionPlugin(), CHANGES);
        expect(record.transactions).toEqual([
            { changes: CHANGES, selection: { from: NEW_POS } },
        ]);
        expect(record.setCursorCalls).toEqual([]);
    });

    // An empty list must not send an empty transaction.
    it("moves with setCursor when the change list is empty", () => {
        const { doc, record } = motionEditor();
        moveCursorAndSetJumpPoint(doc, OLD_POS, NEW_POS, motionPlugin(), []);
        expect(record.transactions).toEqual([]);
        expect(record.setCursorCalls).toEqual([NEW_POS]);
    });

    it("moves with setCursor when no changes are passed at all", () => {
        const { doc, record } = motionEditor();
        moveCursorAndSetJumpPoint(doc, OLD_POS, NEW_POS, motionPlugin());
        expect(record.transactions).toEqual([]);
        expect(record.setCursorCalls).toEqual([NEW_POS]);
    });
});

describe("moveCursorAndSetJumpPoint: centering", () => {
    // A cursor left at the edge of the view is nearly off screen on a phone.
    it("center=true scrolls the target range into view, centered", () => {
        const { doc, record } = motionEditor();
        moveCursorAndSetJumpPoint(
            doc,
            OLD_POS,
            NEW_POS,
            motionPlugin(),
            undefined,
            true,
        );
        expect(record.scrollCalls).toEqual([
            { range: { from: NEW_POS, to: NEW_POS }, center: true },
        ]);
    });

    it("center=false (the default) leaves the viewport alone", () => {
        const { doc, record } = motionEditor();
        moveCursorAndSetJumpPoint(doc, OLD_POS, NEW_POS, motionPlugin());
        expect(record.scrollCalls).toEqual([]);
    });
});

describe("moveCursorAndSetJumpPoint: vim jump list", () => {
    // Vim's '' and Ctrl-o need the entry to go back to where the jump began.
    it("records the jump with the CM5 editor and both positions while vim mode is on", () => {
        installVimAdapter();
        const { doc } = motionEditor();
        moveCursorAndSetJumpPoint(doc, OLD_POS, NEW_POS, motionPlugin(true));
        expect(vimJumps).toEqual([
            { cm: CM_FIVE, from: OLD_POS, to: NEW_POS },
        ]);
    });

    it("records nothing while vim mode is off", () => {
        installVimAdapter();
        const { doc } = motionEditor();
        moveCursorAndSetJumpPoint(doc, OLD_POS, NEW_POS, motionPlugin(false));
        expect(vimJumps).toEqual([]);
    });

    // A future Obsidian may drop the adapter; the press must still work.
    it("survives vim mode without a CodeMirrorAdapter", () => {
        installVimAdapter(false);
        const { doc } = motionEditor();
        expect(() =>
            { moveCursorAndSetJumpPoint(doc, OLD_POS, NEW_POS, motionPlugin(true)); },
        ).not.toThrow();
        expect(vimJumps).toEqual([]);
    });

    it("passes an undefined CM5 editor rather than throwing when the editor has no cm", () => {
        installVimAdapter();
        const { doc } = motionEditor("no-cm");
        expect(() =>
            { moveCursorAndSetJumpPoint(doc, OLD_POS, NEW_POS, motionPlugin(true)); },
        ).not.toThrow();
        expect(vimJumps).toEqual([
            { cm: undefined, from: OLD_POS, to: NEW_POS },
        ]);
    });
});

describe("endOfWordOffset: the code point touching the offset from the left", () => {
    // A surrogate pair whose LOW half is 0xdc00 (U+10000, a Linear B
    // letter) and one whose low half is 0xdfff (U+1D7FF, a mathematical
    // monospace DIGIT) pin both ends of the low-surrogate range; a plane-1
    // letter's HIGH half is 0xd800, pinning the low end of that range.
    const LINEAR_B = String.fromCodePoint(0x10000); // "𐀀"
    const MATH_NINE = String.fromCodePoint(0x1d7ff); // "𝟿"

    // The offset sits between the two halves of the letter.
    it("treats an offset mid-pair of a 0xd800-leading astral letter as inside the word", () => {
        expect(endOfWordOffset(LINEAR_B, 1)).toBe(2);
    });

    // The letter left of the offset is two code units long and must be read whole.
    it("sees the astral word left of the offset and hops its trailing punctuation", () => {
        expect(endOfWordOffset(LINEAR_B + ".", 2)).toBe(3);
    });

    it("recognizes a word whose low surrogate is exactly 0xdfff", () => {
        expect(endOfWordOffset(MATH_NINE + ".", 2)).toBe(3);
    });

    // U+F900 is a Chinese character stored in one unit, above the surrogate
    // range. It is built from its number, because typed as a character it can
    // be normalized to U+8C48, which is below the range and tests nothing.
    it("does not mistake a high BMP letter for a low surrogate", () => {
        expect(
            endOfWordOffset(" " + String.fromCodePoint(0xf900) + ".", 2),
        ).toBe(3);
    });

    it("reads the ordinary character directly left of the offset, not the one before it", () => {
        expect(endOfWordOffset(" a.", 2)).toBe(3);
    });
});

describe("endOfWordOffset: offsets no word touches", () => {
    // Hopping it would put the reference on the far side of a stray period.
    it("leaves an offset on lone punctuation exactly where it is", () => {
        expect(endOfWordOffset(" . ", 1)).toBe(1);
    });
});

describe("endOfWordOffset: mid-pair snapping before the walk", () => {
    const MATH_NINE = String.fromCodePoint(0x1d7ff); // low half 0xdfff

    // Otherwise the caret would end up inside the character.
    it("snaps back from mid-pair when the pair's low half is exactly 0xdfff", () => {
        expect(endOfWordOffset(MATH_NINE, 1)).toBe(2);
    });

    // Going right would walk into "b", a word the caret never touched.
    it("snaps left, not right, at a lone low surrogate between two words", () => {
        expect(endOfWordOffset("a\udfffb", 1)).toBe(1);
    });
});

describe("adjustFootnotePosition", () => {
    // The caret sits on line 3 of a note whose line 3 is `lineText`, read
    // the way the press reads it.
    const readingOf = (lineText: string) => readNote(["", "", "", lineText]);

    function wordPlugin(insertAtEndOfWord: boolean): FootnotePlugin {
        return { settings: { insertAtEndOfWord } } as unknown as FootnotePlugin;
    }

    const adjust = (lineText: string, ch: number, endOfWord: boolean) =>
        adjustFootnotePosition(
            { line: 3, ch },
            readingOf(lineText),
            lineText,
            wordPlugin(endOfWord),
            ["", "", "", lineText],
        );

    it("moves a mid-word caret to the word's end while the setting is on", () => {
        expect(adjust("word here", 1, true)).toEqual({ line: 3, ch: 4 });
    });

    it("leaves a mid-word caret alone while the setting is off", () => {
        expect(adjust("word here", 1, false)).toEqual({ line: 3, ch: 1 });
    });

    // The whole run of punctuation and closing marks after the word is passed
    // (the landing convention, 2026-09-09).
    it("hops the whole run of trailing punctuation past the word's end", () => {
        expect(adjust("word.. rest", 1, true)).toEqual({ line: 3, ch: 6 });
    });

    it("hops a closing quote and the full stop after it", () => {
        expect(adjust('"word". rest', 2, true)).toEqual({ line: 3, ch: 7 });
    });

    it("does not hop a non-punctuation character after the word", () => {
        expect(adjust("word here", 3, true)).toEqual({ line: 3, ch: 4 });
    });

    it("leaves a caret touching no word where it is (wordAt finds nothing)", () => {
        expect(adjust("  ", 1, true)).toEqual({ line: 3, ch: 1 });
    });

    // A reference written right after a backslash or an open "^" would be dead text.
    it("nudges left off an escaped insertion point", () => {
        expect(adjust("ab\\", 3, false)).toEqual({ line: 3, ch: 2 });
    });

    it("nudges left off an inline-footnote opener", () => {
        expect(adjust("a^", 2, false)).toEqual({ line: 3, ch: 1 });
    });

    // Callers share this object, so a needless copy would change what they see.
    it("returns the very caret object it was given when no adjustment applies", () => {
        const cursor = { line: 3, ch: 1 };
        expect(
            adjustFootnotePosition(
                cursor,
                readingOf("abc"),
                "abc",
                wordPlugin(false),
                ["", "", "", "abc"],
            ),
        ).toBe(cursor);
    });
});

describe("safeInsertionCh", () => {
    it("steps left of an escaping backslash", () => {
        expect(safeInsertionCh("a\\", 2)).toBe(1);
    });

    it("stays put after an EVEN run of backslashes (they escape each other)", () => {
        expect(safeInsertionCh("a\\\\", 3)).toBe(3);
    });

    it("steps left of an unescaped inline-footnote opener", () => {
        expect(safeInsertionCh("a^", 2)).toBe(1);
    });

    it("stays put after an ESCAPED caret - it opens nothing", () => {
        expect(safeInsertionCh("a\\^", 3)).toBe(3);
    });

    it("walks left past a run of carets", () => {
        expect(safeInsertionCh("a^^^", 4)).toBe(1);
    });

    it("walks left past a backslash and the caret behind it, in one call", () => {
        // "a^\" - the backslash escapes the insertion, and the "^" it lands
        // on would swallow it in turn
        expect(safeInsertionCh("a^\\", 3)).toBe(1);
    });

    it("column 0 is always safe, even on a line that starts with a caret", () => {
        expect(safeInsertionCh("^x", 0)).toBe(0);
    });
});

describe("simulateChanges", () => {
    it("does not walk off the end for a change addressed past the last line", () => {
        expect(
            simulateChanges(["a"], [{ from: { line: 5, ch: 0 }, text: "X" }]),
        ).toEqual(["aX"]);
    });

    // CodeMirror applies edits at one spot in the order they are listed. A
    // reference and its definition share a spot when the caret is at the end
    // of the note.
    it("concatenates same-offset insertions in change order", () => {
        expect(
            simulateChanges(
                ["xy"],
                [
                    { from: { line: 0, ch: 1 }, text: "A" },
                    { from: { line: 0, ch: 1 }, text: "B" },
                ],
            ),
        ).toEqual(["xABy"]);
    });

    it("applies back-to-front so earlier changes keep their ORIGINAL offsets", () => {
        expect(
            simulateChanges(
                ["one", "two"],
                [
                    { from: { line: 0, ch: 3 }, text: "[^1]" },
                    { from: { line: 1, ch: 3 }, text: "\n[^1]: d" },
                ],
            ),
        ).toEqual(["one[^1]", "two", "[^1]: d"]);
    });
});

describe("caretInsideMaskedSpan", () => {
    //          0123456
    const SPAN = "ab\0\0cd";

    it("returns true (not undefined) strictly inside a masked span", () => {
        expect(caretInsideMaskedSpan(SPAN, 3, false, false)).toBe(true);
    });

    it("just before the opener is OUTSIDE the span", () => {
        expect(caretInsideMaskedSpan(SPAN, 2, false, false)).toBe(false);
    });

    it("just after the closer is OUTSIDE the span", () => {
        expect(caretInsideMaskedSpan(SPAN, 4, false, false)).toBe(false);
    });

    // There is no character to the left, so the line above answers for it.
    it("column 0 consults openAtStart for the left side", () => {
        expect(caretInsideMaskedSpan("\0\0cd", 0, true, false)).toBe(true);
        expect(caretInsideMaskedSpan("\0\0cd", 0, false, false)).toBe(false);
    });

    // There is no character to the right, so the line below answers for it.
    it("end of line consults openAtEnd for the right side", () => {
        expect(caretInsideMaskedSpan("ab\0\0", 4, false, true)).toBe(true);
        expect(caretInsideMaskedSpan("ab\0\0", 4, false, false)).toBe(false);
    });
});

// Three boundaries have no test, because no text can show them. A first half
// of exactly 0xdbff belongs only to private-use characters, U+FFFF is never a
// character, and at column 0 there is nothing to the left to read: none of
// them is ever part of a word, whichever way the check goes.
