import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { resetNotices } from "../helpers/notices";
import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { DEFAULT_SETTINGS } from "../../src/settings";

// Bug (wrong structure written), found by the Gemini Neon review of
// 2026-12-24; outside a quote it is in beta.11 too. The footnote's text
// starts at the block's own first character, so the spaces in front of an
// indented block stayed behind on its first line only. "  - one" / "  - two"
// became "- one" / "  - two", a list inside a list (seen in Obsidian
// 1.16.2), and code whose fence is indented gained the fence's spaces.
//
// What should happen: the later lines leave the same indent behind. In
// indented code and HTML the spaces are text, and stay.

beforeEach(resetNotices);

const F = "```";

const blocks: [string, string[], string[]][] = [
    ["a list", ["  - one", "  - two"], ["- one", "- two"]],
    ["a list with a sub-item", ["  - one", "    - sub", "  - two"], ["- one", "  - sub", "- two"]],
    ["two lists", ["  - a", "", "  1. b"], ["- a", "", "1. b"]],
    ["a list and less indented text", ["   - a", "", " Text."], ["- a", "", "Text."]],
    ["indented fences", ["   " + F, "   x", "     y", "\tz", "   " + F], ["", F, "x", "  y", "\tz", F]],
    ["text over fences at the margin", ["  Text.", F, "  x", F], ["Text.", F, "  x", F]],
    ["text over indented code", ["  Text.", "", "      x"], ["Text.", "", "      x"]],
    ["HTML", ["  <pre>", "    x", "  </pre>"], ["<pre>", "    x", "  </pre>"]],
];

describe.each<[string, string[], string, string]>([
    ["on its own", ["Intro.", ""], "", ""],
    ["in a quote", ["> Intro.", ">"], "> ", "> "],
    ["in a list item", ["- Intro.", ""], "  ", "  "],
    ["in a quote in an item", ["- > Intro.", "  >"], "  > ", "  > "],
])("an indented block %s", (_, before, mark) => {
    it.each(blocks)("%s keeps its shape in the footnote", async (name, block, inside) => {
        // four spaces or a tab after an item's own indent read differently
        const lines = [...before, ...block.map((line) => (line === "" ? mark.trimEnd() : mark + line))];
        const head = { line: lines.length - 1, ch: lines[lines.length - 1].length };
        const from = { line: 2, ch: lines[2].length - block[0].trimStart().length };
        const doc = fakeEditor([...lines], { cursor: head, selection: { anchor: from, head }, edits: true, wholeDoc: true, words: true });
        await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, enablePopupEditor: false, enableFootnoteSectionHeading: false }, doc));
        const definition = doc.lines.slice(doc.lines.findIndex((line) => line.startsWith("[^1]:")));
        // a list in an item moves with its reference on "Intro.", which is fine
        expect(definition.map((line) => line.trimEnd()), name).toEqual(inside.map((line, i) => (i === 0 ? `[^1]: ${line}` : `    ${line}`).trimEnd()));
    });
});
