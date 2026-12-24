import { beforeEach, describe, expect, it } from "vitest";

import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { lintFootnotes, lintOptionsFromSettings } from "../../src/linting/linter";
import { removeEmptySectionHeading } from "../../src/linting/rules/remove-empty-section-heading";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { resetNotices } from "../helpers/notices";

// BUG: a section heading that is, or holds, a line of HTML standing on its
// own ("<hr>", "<h2>Footnotes</h2>", "<br>" over "## Notes"), or a "%%"
// comment over several lines, is written into the note again by every lint.
//
// What the user sees: one lint leaves 22 copies of the heading, and a lint
// after the next edit leaves 43, with no alert. Lint on save and Lint on
// footnote creation do the same. Creating a footnote in a note that has the
// heading with nothing under it writes a second copy. No text is lost.
//
// Cause: such a line is protected text (an HTML block) or a hidden comment
// to the plugin, and the search for the heading skipped every line of either
// kind. So the heading the plugin had written itself was never found, the
// move to the bottom wrote a new one, and the lint, seeing the note change,
// ran the move again up to its cap.
//
// Source of the expected values: the README on Enable section heading ("if
// it already exists in the note it's reused instead of duplicated"), and the
// setting's own text, which accepts standard Markdown over several lines.
//
// Severity: high (the note fills with headings on every save). Review of
// 2026-12-24, found by two reviewers, seen in real Obsidian.

type Extra = Partial<typeof DEFAULT_SETTINGS>;
const headed = (heading: string): Extra => ({ enableFootnoteSectionHeading: true, footnoteSectionHeading: heading });
const lint = (note: string, heading: string) => {
    const settings = { ...DEFAULT_SETTINGS, ...headed(heading) };
    return lintFootnotes(note, lintOptionsFromSettings(fakePlugin(settings), heading, note));
};
/** The note the plugin builds itself: one press in a note with no footnotes. */
const built = (heading: string) => `Intro[^1] text here.\n\nSecond paragraph.\n\n${heading}\n\n[^1]: one`;

const headings = [
    "<hr>",
    "<br>",
    "<h2>Footnotes</h2>",
    "<center>Footnotes</center>",
    '<div align="center">Footnotes</div>',
    '<div align="center">\nFootnotes\n</div>',
    "<br>\n## Notes",
    "## Notes\n<br>",
    "<!-- footnotes -->",
    "<!-- footnotes -->\n# Footnotes",
    "%%\nfootnotes\n%%",
    "%%\nfootnotes\n%%\n# Footnotes",
    // controls, which were found before too
    "# Footnotes",
    "---\n## Footnotes",
    "**Footnotes**",
    "## <u>Notes</u>",
    "%% footnotes %%",
];

async function press(heading: string, lines: string[]): Promise<string[]> {
    const at = { line: 0, ch: 5 };
    const doc = fakeEditor(lines, { wholeDoc: true, edits: true, words: true, cursor: at, selection: { anchor: at, head: at } });
    await insertAutonumFootnote(fakePlugin({ ...DEFAULT_SETTINGS, ...headed(heading), enablePopupEditor: false }, doc));
    return doc.lines;
}

beforeEach(resetNotices);

describe("bug: a section heading made of HTML or a comment is written again by every lint", () => {
    it.each(headings)("the lint leaves a note that already has the heading as it is: %j", (heading) => {
        expect(lint(built(heading), heading)).toBe(built(heading));
    });

    it.each(headings)("the first footnote goes under a heading that is already there: %j", async (heading) => {
        expect(await press(heading, ["Intro text here.", "", ...heading.split("\n")])).toEqual([
            "Intro[^1] text here.",
            "",
            ...heading.split("\n"),
            "",
            "[^1]: ",
        ]);
    });

    it.each(headings)("Remove empty section heading finds it too: %j", (heading) => {
        expect(removeEmptySectionHeading(`Some text.\n\n${heading}`, heading)).toBe("Some text.");
    });
});

describe("the heading's text inside a longer piece of code or comment is still not the heading", () => {
    // Source: bug-commented-section-heading-anchors-append. Nothing is
    // gathered inside a code block or a comment.
    it.each([
        ["a code block", "```html\n<h2>Notes</h2>\n```"],
        ["an HTML comment", "<!--\n<h2>Notes</h2>\n-->"],
        ["a %% comment", "%%\n<h2>Notes</h2>\n%%"],
    ])("%s", (_name, block) => {
        const heading = "<h2>Notes</h2>";
        const out = lint(`Text.[^1]\n\n${block}\n\nMore.\n\n[^1]: one`, heading);
        expect(out).toBe(`Text.[^1]\n\n${block}\n\nMore.\n\n${heading}\n\n[^1]: one`);
        expect(lint(out, heading)).toBe(out);
    });

    // An HTML block runs on to the next blank line, so text right under the
    // heading's own text makes it the first line of a longer block. Obsidian
    // hides a definition written there (review of the fix, 2026-12-24).
    it("the first line of an HTML block that goes on under it", async () => {
        const heading = "<h2>Notes</h2>";
        const block = `${heading}\nMore of the same block.`;
        const out = lint(`Text.[^1]\n\n${block}\n\n[^1]: one\n\n${heading}`, heading);
        expect(out).toBe(`Text.[^1]\n\n${block}\n\n${heading}\n\n[^1]: one`);
        expect(lint(out, heading)).toBe(out);
        expect(await press(heading, ["Intro text here.", "", ...block.split("\n")])).toEqual(["Intro[^1] text here.", "", ...block.split("\n"), "", heading, "", "[^1]: "]);
    });

    it("the properties at the top of the note", () => {
        const heading = "---\ntitle: x\n---";
        const out = lint(`${heading}\nText.[^1]\n\n[^1]: one`, heading);
        expect(out).toBe(`${heading}\nText.[^1]\n\n${heading}\n\n[^1]: one`);
        expect(lint(out, heading)).toBe(out);
    });
});
