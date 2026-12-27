import { pasteTrimmingBlankLines as paste } from "./clipboard";
import { beforeEach, describe, expect, it } from "vitest";

import { messages, resetNotices } from "../helpers/notices";
import { resetCarryRegister } from "../../src/commands/carry-footnotes-hooks";

// BUG (annoyance): text from another app that cites [^1], pasted inside a
// code block, inline code, or a math block, gets a notice that [^1] has
// no definition, though there it is no footnote at all.
//
// What the user would see: the user pastes "Here is a footnote[^1]."
// between the two fences of a code block (or "x[^1]" between two
// backticks, or "a^[1] x[^1]" inside a "$$" math block). The editor
// pastes it as usual, which is right: inside protected text (code and
// math, which Obsidian shows as written) "[^1]" is plain characters, not
// a reference. Yet a notice pops up for 8 seconds: '"[^1]" has no
// definition to carry.'
//
// Hunt 2026-10-06, cycle 5, lens carry. Cluster X11.
//
// Origin: regression (since 5379d63, which added the notice for a text
// the plugin did not copy).
//
// Source of truth: the note reading (a "[^1]" inside code or math is no
// reference), and the README's Paste paragraph: the toast names a
// reference that travelled without a definition; here nothing travelled
// as a reference.
//
// Cause: landPastedText in src/commands/carry-footnotes-hooks.ts shows
// the notice whenever nothing landed and the text, read on its own (by
// uncarriedNames), cites a name it does not define. It never asks where
// the text lands, so it speaks up inside protected text too.

/** The notices that speak of a missing definition. */
const noDefinitionNotices = () => messages().filter((m) => m.includes("no definition"));

beforeEach(() => {
    resetNotices();
    resetCarryRegister();
});

describe("no missing-definition notice for a paste into protected text", () => {
    it("a foreign text citing [^1] pasted inside a fenced code block says nothing about a missing definition", () => {
        const note = ["Intro.", "", "```", "", "```"];
        const back = paste(note, { line: 3, ch: 0 }, "Here is a footnote[^1].");
        expect(back.taken).toBe(false);
        // Before the fix: ['"[^1]" has no definition to carry.']
        expect(noDefinitionNotices()).toEqual([]);
    });

    it("a foreign text citing [^1] pasted inside inline code says nothing about a missing definition", () => {
        const note = ["Write `` here."];
        const back = paste(note, { line: 0, ch: 7 }, "x[^1]");
        expect(back.taken).toBe(false);
        expect(noDefinitionNotices()).toEqual([]);
    });

    it("a foreign text citing [^1] pasted inside a math block says nothing about a missing definition", () => {
        const note = ["$$", "", "$$"];
        paste(note, { line: 1, ch: 0 }, "a^[1] x[^1]");
        expect(noDefinitionNotices()).toEqual([]);
    });
});
