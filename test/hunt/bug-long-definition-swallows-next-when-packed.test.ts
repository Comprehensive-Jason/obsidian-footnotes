import { beforeEach, describe, expect, it } from "vitest";

import { convertInlineFootnotesToNormal } from "../../src/commands/convert-footnotes";
import { splitCarriedText } from "../../src/commands/carry-footnotes";
import { handleCopy, handleCut, handlePaste, resetCarryRegister } from "../../src/commands/carry-footnotes-hooks";
import { mergeDuplicateFootnoteDefinitions } from "../../src/linting/rules/merge-duplicate-definitions";
import { reindexFootnotes } from "../../src/linting/rules/re-index-footnotes";
import { readNote } from "../../src/parsing/note-reading";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";

// BUG (data loss): a footnote longer than 1,024 characters (about 170
// words) takes the next footnote with it wherever the plugin writes the two
// one under the other with no blank line between them.
//
// What the user sees:
// - Cut a sentence citing two footnotes, the first a long one: both
//   definitions leave the note, and the paste into another note is refused
//   ("Nothing was pasted ..."). The text survives only in the clipboard.
// - Copy the same sentence: no definition travels, and nothing says so.
// - Convert inline footnotes to normal: every inline footnote after a long
//   one is skipped.
// - Merge duplicate definitions and Renumber: held back, for a layout a
//   blank line would have made fine.
//
// Cause: Obsidian looks for what ends a definition only in its first 1,024
// characters; after that only a blank line ends it. The move to the bottom
// and a new footnote's own definition already wrote that blank line; five
// other places that put definitions next to each other did not, or not every
// time. They now all ask the same function.
//
// Source of the expected values: docs/obsidian-reading-rules.md, rule E4,
// and the README on copying, converting, merging, and renumbering.
//
// Severity: high (the cut). Review of 2026-12-24, seen in real Obsidian.
// Same rule as bug-press-after-long-footnote-refused (hunt 2026-10-08).

const long = "word ".repeat(210).trim(); // 1,049 characters
const settings = { ...DEFAULT_SETTINGS, carryFootnotesOnCopy: true, enablePopupEditor: false, lintOnFootnoteCreation: false };
const names = (text: string) => readNote(text.split("\n")).definitions.map((d) => d.name);

function clipboardEvent(text = "") {
    const event = {
        written: {} as Record<string, string>,
        defaultPrevented: false,
        clipboardData: {
            types: ["text/plain"],
            getData: (type: string) => (type === "text/plain" ? text : ""),
            setData: (type: string, value: string) => {
                event.written[type] = value;
            },
        },
        preventDefault() {
            event.defaultPrevented = true;
        },
        stopPropagation() {},
    };
    return event;
}

/** An editor on `lines` with the first line selected. */
const selected = (lines: string[]) =>
    fakeEditor(lines, {
        wholeDoc: true,
        edits: true,
        cursor: { line: 0, ch: lines[0].length },
        selection: { anchor: { line: 0, ch: 0 }, head: { line: 0, ch: lines[0].length } },
    });

beforeEach(() => {
    resetNotices();
    resetCarryRegister();
});

// the second name varies its separator (Jason's rule for prefix tests)
describe.each(["2", "2-1", "3=1", "ch2*1", "a$1", "2.1"])("bug: a long footnote carried in front of [^%s]", (second) => {
    const note = [`See[^1] and[^${second}].`, "", `[^1]: ${long}`, "", `[^${second}]: Second note`];

    it("copy takes both definitions along", () => {
        const event = clipboardEvent();
        handleCopy(fakePlugin(settings, selected([...note])), event as never);
        expect(event.defaultPrevented).toBe(true);
        expect(names(event.written["text/plain"])).toEqual(["1", second]);
    });

    it("cut and paste into another note lands both", () => {
        const source = selected([...note]);
        const event = clipboardEvent();
        handleCut(fakePlugin(settings, source), event as never);
        expect(names(source.lines.join("\n"))).toEqual([]);
        const clip = event.written["text/plain"];
        expect(splitCarriedText(clip).carried.map((d) => d.name)).toEqual(["1", second]);

        const at = { line: 0, ch: 12 };
        const target = fakeEditor(["Target note."], { wholeDoc: true, edits: true, cursor: at, selection: { anchor: at, head: at } });
        resetNotices();
        handlePaste(fakePlugin(settings, target), clipboardEvent(clip) as never, target);
        expect(messages().filter((m) => m.startsWith("Nothing was pasted"))).toEqual([]);
        expect(target.lines).toEqual([`Target note.See[^1] and[^${second}].`, "", `[^1]: ${long}`, "", `[^${second}]: Second note`]);
    });
});

describe("bug: the other places that put definitions next to each other", () => {
    it("Convert inline footnotes to normal converts the ones after a long one too", () => {
        const doc = fakeEditor([`First^[${long}] and second^[short note] and third^[another note].`], { wholeDoc: true, edits: true, cursor: { line: 0, ch: 0 } });
        const result = convertInlineFootnotesToNormal(fakePlugin(settings, doc), doc);
        expect(result.skipped).toEqual([]);
        expect(doc.lines).toEqual(["First[^1] and second[^2] and third[^3].", "", `[^1]: ${long}`, "", "[^2]: short note", "[^3]: another note"]);
    });

    it("Merge duplicate definitions merges two copies that are too long together", () => {
        const one = "alpha ".repeat(95).trim();
        const two = "bravo ".repeat(95).trim();
        const before = `See[^1] and[^2].\n\n[^1]: ${one}\n[^2]: second note\n[^1]: ${two}`;
        expect(mergeDuplicateFootnoteDefinitions(before)).toBe(`See[^1] and[^2].\n\n[^1]: ${one}\n    ${two}\n\n[^2]: second note`);
    });

    it("renumbering puts a longer name under a footnote that stays where it is", () => {
        // 1,019 characters up to the next label: "[^a]:" still ends the
        // first footnote, and "[^long-named-source]:" does not.
        const body = "x".repeat(1012);
        const before = `First[^1], second[^long-named-source], third[^a].\n\n[^1]: ${body}\n[^a]: third\n[^long-named-source]: second`;
        expect(names(before)).toEqual(["1", "a", "long-named-source"]);
        expect(reindexFootnotes(before, { renumberNamedFootnotes: false })).toBe(
            `First[^1], second[^long-named-source], third[^a].\n\n[^1]: ${body}\n\n[^long-named-source]: second\n[^a]: third`,
        );
    });
});

describe("controls: short footnotes stay packed, with no blank line between them", () => {
    it("carried", () => {
        const event = clipboardEvent();
        handleCopy(fakePlugin(settings, selected(["See[^1] and[^2].", "", "[^1]: one", "", "[^2]: two"])), event as never);
        expect(event.written["text/plain"]).toBe("See[^1] and[^2].\n\n[^1]: one\n[^2]: two");
    });

    it("converted", () => {
        const doc = fakeEditor(["First^[one] and second^[two]."], { wholeDoc: true, edits: true, cursor: { line: 0, ch: 0 } });
        convertInlineFootnotesToNormal(fakePlugin(settings, doc), doc);
        expect(doc.lines).toEqual(["First[^1] and second[^2].", "", "[^1]: one", "[^2]: two"]);
    });

    it("merged", () => {
        const before = "See[^1] and[^2].\n\n[^1]: one\n[^2]: two\n[^1]: more";
        expect(mergeDuplicateFootnoteDefinitions(before)).toBe("See[^1] and[^2].\n\n[^1]: one\n    more\n[^2]: two");
    });
});
