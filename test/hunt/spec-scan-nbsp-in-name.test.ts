import { describe, expect, it } from "vitest";

import { listExistingFootnoteDefinitions } from "../../src/editor/doc-context";
import { fakeEditor } from "../helpers/fake-editor";

// spec question: is a footnote name holding a no-break space (U+00A0) a
// real footnote name?
//
// Original report: the plugin treats every Unicode space as a space, so
// "[^a b]: def" with a no-break space between "a" and "b" is not a
// definition at all. It is missing from the definition list, creating or
// renaming to such a name is refused, and the lint alerts about it. The
// same goes for the ideographic space (U+3000) used in Chinese and
// Japanese text.
// What a user might expect: micromark-extension-gfm-footnote (run
// 2026-10-02) renders "x[^a b] y" with "[^a b]: def" as a working
// footnote. It refuses only an ordinary space, a tab, and a line ending
// inside a name, so a user who pasted such a name would see it work in
// Reading view while the plugin ignores it.
// Why it is a question and not a bug: a no-break space in a name is rare
// and invisible, so refusing it may be the kinder behaviour even though
// Obsidian accepts it. Obsidian does accept it: its parser and Reading
// view read "[^a b]" with a no-break space, and with an ideographic space
// (U+3000), as a working footnote (live answers swap34:name-nbsp and
// swap34:name-ideographic-space, 2026-10-03, in
// test/obsidian-answers/swap34-probes.json), as the note reading does
// since the runtime swap. Creating or renaming to such a name is still
// refused, and the invalid-name alert still names it, until Jason rules.
//
// Hunt 2026-10-02, round 3, lens gram-off. Cluster G8.
//
// Source of truth: micromark-extension-gfm-footnote as referee, pending a
// Reading-view check in Obsidian. In the plugin, isValidFootnoteName and
// DefinitionStart (src/parsing/footnote-grammar.ts,
// src/parsing/markdown-scan.ts) both use JavaScript's \s, which matches
// every Unicode space.

describe("spec question: a no-break space inside a footnote name", () => {
    it("the NBSP-named definition is listed", () => {
        const name = "a\u00A0b";
        const doc = fakeEditor([`x[^${name}] y`, "", `[^${name}]: def`], { cursor: { line: 0, ch: 3 } });
        // Before the fix: [], the definition is not seen
        expect(listExistingFootnoteDefinitions(doc)).toEqual([name]);
    });
});
