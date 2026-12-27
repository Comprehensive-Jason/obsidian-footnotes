import { beforeEach, describe, expect, it } from "vitest";

import { deleteFootnoteEverywhere } from "../../src/commands/delete-footnote";
import { noticeLintAlerts } from "../../src/linting/lint-alerts";
import { lazyDefinitionLabelNames, underlinedDefinitionLabelNames } from "../../src/linting/rules/remove-orphaned-references";
import { underlinedLazyLabelNames } from "../../src/parsing/label-shapes";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, resetNotices } from "../helpers/notices";

// BUG (annoyance): a footnote label with a "---" underline under it, in a
// list item whose text starts 4 or more columns in, is treated as a plain
// lazy label (one that only needs a blank line above it).
//
// What the user would see: in a "10." item, a nested item, or a "10."
// item inside a quote, the user wrote "[^b]: lazy" with "---" under it.
// Obsidian reads the two lines as a heading. The lint's alert tells the
// user to add a blank line above the label, which would not help, instead
// of the underline's own advice ("reads as a heading"). Delete footnote
// everywhere refuses to delete [^b], though in an item whose text starts
// at column 2 it takes the label and its underline together.
//
// Hunt 2026-10-05, round 2, lens lint. Cluster L6. (Two tab-indented
// tests from the probe were dropped.)
//
// Source of truth: live Obsidian 1.14.4 (2026-10-05): "Text[^b].",
// "", "10. item", "", "    [^b]: lazy", "    ---" has no definition (a
// heading inside the item), and only a blank line before the "    ---"
// makes one. The narrow item ("- item", "  [^b]: lazy", "  ---"), where
// underlinedDefinitionLabelNames names the label and Delete footnote
// everywhere deletes it.
//
// Cause: labelShapedLines reads the label from where the line's
// containers end (9dc04b1), but underlineUnder, which decides whether the
// next line underlines it, looks for the "---" or "===" within three
// spaces of the MARGIN (after any quote markers). At a content column of 4
// or more the underline is four spaces in, so it is never seen, and the
// label is filed as lazy. Delete footnote everywhere then cuts only the
// label line, which would leave the "---" under the item's text and turn
// that text into a heading, so its guard refuses.
//
// Fixed 2026-10-05: underlinedAt (it replaced underlineUnder) reads the
// line under the label from where its containers end, as the label is
// read, and counts it an underline when the reading puts it in the same
// containers as the label's line.
//
// Corrected 2026-10-08 (Jason's ruling Q9, stage 5 of the result gate
// design): the 2026-10-05 answer above was for the shape with a blank
// line above the label. These notes have none, and live Obsidian 1.14.4
// (2026-10-06, live-questions.md "c5fix-X") draws all three as a paragraph
// inside the item ("item" and "[^b]: lazy" together), then a horizontal
// rule, no heading, as docs/obsidian-reading-rules.md D3 says of a "---"
// under a continuation line. So the label reads as plain text, and needs
// a blank line above it AND below it: above alone would make it a heading
// with its "---". Tests 1 and 2 now hold that reading: the label is one
// that a blank line above would make a heading (underlinedLazyLabelNames),
// and the alert is the one for that shape, "This note has a footnote
// definition that Obsidian reads as plain text ("[^b]:"). Put a blank line
// above it and another below it." Before, they held the heading reading:
// the underline's alert, "reads as a heading".

beforeEach(resetNotices);

const WIDE: { what: string; note: string[] }[] = [
    { what: "a wide ordered item", note: ["Text[^b].", "", "10. item", "    [^b]: lazy", "    ---"] },
    { what: "a nested item", note: ["Text[^b].", "", "- parent", "  - child", "    [^b]: lazy", "    ---"] },
    { what: "a wide ordered item in a quote", note: ["Text[^b].", "", "> 10. item", ">     [^b]: lazy", ">     ---"] },
];

describe("an underlined label at a wide item's content column", () => {
    for (const { what, note } of WIDE) {
        it(`${what}: the label reads as plain text, and a blank line above alone would make it a heading`, () => {
            // Before the fix: lazyDefinitionLabelNames gives ["b"].
            expect(lazyDefinitionLabelNames(note)).toEqual([]);
            // the label still owns its underline, for fix-lazy and Delete footnote everywhere
            expect(underlinedDefinitionLabelNames(note)).toEqual(["b"]);
            expect(underlinedLazyLabelNames(note)).toEqual(["b"]);
        });

        it(`${what}: the alert asks for a blank line above and below, not "Add a blank line above it" or "reads as a heading"`, () => {
            noticeLintAlerts(fakePlugin({ ...DEFAULT_SETTINGS }), note.join("\n"));
            // Before the fix: the lazy-label alert ("no blank line above") spoke;
            // before the correction of 2026-10-08, the underline's ("reads as a heading").
            expect(messages()).toContain('Obsidian reads "[^b]:" as plain text, not as a footnote definition. Put a blank line above it and another below it.');
            expect(messages().some((m) => m.includes("as a heading, not as"))).toBe(false);
            expect(messages().some((m) => m.endsWith("Put a blank line above it."))).toBe(false);
        });

        // Changed 2026-10-06 (hunt cycle 5, cluster X35): this test first
        // asked for the label and its "---" to go together, as they did in
        // a narrow item. Under a line that carries on the item's paragraph,
        // the note reading takes the "---" for a horizontal rule of its own
        // (docs/obsidian-reading-rules.md D3; live Obsidian 1.14.4 for the
        // same shape at the margin, pin bug-delete-cuts-rule-under-lazy-label),
        // so Delete footnote everywhere now keeps it. Here the "---" left
        // under the item's text would make that text a heading, so the
        // command refuses, which bug-delete-cuts-rule-under-lazy-label
        // accepts.
        it(`${what}: Delete footnote everywhere refuses to turn the item into a heading`, () => {
            const plan = deleteFootnoteEverywhere(note.join("\n"), "b");
            // Characterization: deleting it and keeping the line would be fine too.
            expect(plan).toEqual({
                kind: "refused",
                reason: "Nothing was deleted: it would change how Obsidian reads the text around it. Delete it by hand.",
            });
        });
    }
});
