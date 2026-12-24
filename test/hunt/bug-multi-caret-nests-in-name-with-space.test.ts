import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";
import { insertAutonumFootnote, insertNamedFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { InvalidNameCharacters } from "../../src/parsing/footnote-grammar";
import { DEFAULT_SETTINGS } from "../../src/settings";

// BUG: with several cursors inside "[^my note]", a footnote key writes a new
// footnote inside the brackets.
//
// What the user sees: press the named key with two cursors, type "my note"
// into both pairs of brackets, and press the key again. The text becomes
// "[^my note[^]]", or "[^my note[^1]]" with the numbered key. With one cursor
// the press says that the name can't hold a space, and changes nothing.
//
// Cause: a name with a space is no footnote to Obsidian, so the note's
// reading has none there. The lookup for one cursor knows such text was meant
// as a footnote (referenceOccurrenceAtCursor), and the lookup for several
// cursors asked the reading alone.
//
// Source of the expected values: the README on named footnotes ("The plugin
// refuses those invalid characters and alerts you") and on several cursors
// ("If any cursor sits where a footnote can't go, nothing is inserted
// anywhere").
//
// Severity: medium. Review of 2026-12-24, seen in real Obsidian.

beforeEach(resetNotices);

const settings = { ...DEFAULT_SETTINGS, enablePopupEditor: false };

describe("bug: multi-caret press with cursors inside an invalid spaced footnote name", () => {
    it("named hotkey warns about invalid name and does not nest [^] inside [^my note]", async () => {
        const before = ["Alpha[^my note] and bravo[^my note]."];
        // Carets right after "my note", before "]", as after typing into two [^] placeholders:
        const carets = [
            { line: 0, ch: 14 },
            { line: 0, ch: 34 },
        ];
        const doc = fakeEditor([...before], { carets, edits: true, wholeDoc: true, words: true });
        await insertNamedFootnote(fakePlugin(settings, doc));

        expect(doc.lines).toEqual(before);
        expect(messages().some((m) => m.includes(InvalidNameCharacters))).toBe(true);
    });

    it("numbered hotkey warns about invalid name and does not nest [^1] inside [^my note]", async () => {
        const before = ["Alpha[^my note] and bravo[^my note]."];
        const carets = [
            { line: 0, ch: 14 },
            { line: 0, ch: 34 },
        ];
        const doc = fakeEditor([...before], { carets, edits: true, wholeDoc: true, words: true });
        await insertAutonumFootnote(fakePlugin(settings, doc));

        expect(doc.lines).toEqual(before);
        expect(messages().some((m) => m.includes(InvalidNameCharacters))).toBe(true);
    });

    it("control: single-caret press inside [^my note] warns and edits nothing", async () => {
        const before = ["Alpha[^my note]."];
        const doc = fakeEditor([...before], { cursor: { line: 0, ch: 14 }, edits: true, wholeDoc: true, words: true });
        await insertNamedFootnote(fakePlugin(settings, doc));

        expect(doc.lines).toEqual(before);
        expect(messages().some((m) => m.includes(InvalidNameCharacters))).toBe(true);
    });

    it("control: multi-caret press inside valid [^smith] creates one shared definition", async () => {
        const before = ["Alpha[^smith] and bravo[^smith]."];
        const carets = [
            { line: 0, ch: 12 },
            { line: 0, ch: 30 },
        ];
        const doc = fakeEditor([...before], { carets, edits: true, wholeDoc: true, words: true });
        await insertNamedFootnote(fakePlugin(settings, doc));

        expect(doc.lines).toEqual(["Alpha[^smith] and bravo[^smith].", "", "[^smith]: "]);
    });
});
