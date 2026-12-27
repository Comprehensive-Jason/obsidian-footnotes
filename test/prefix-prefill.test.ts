import { EditorPosition } from "obsidian";
import { describe, expect, it } from "vitest";

import FootnotePlugin from "../src/main";
import {
    createAutonumFootnote,
    createFootnoteReference,
    createMatchingFootnoteDefinition,
} from "../src/commands/create-footnote";
import { warnPrefilledReferenceIfInside } from "../src/commands/press-guards";
// the stub Notice records into noticeCalls - vi.mock("obsidian") does not
// survive `isolate: false` (see the note in test/mocks/obsidian.ts)
import { noticeCalls } from "./mocks/obsidian";
import { resetNotices } from "./helpers/notices";
import {
    fakeEditor as sharedFakeEditor,
    FakeEditor,
} from "./helpers/fake-editor";
import { fakePlugin as sharedFakePlugin } from "./helpers/fake-plugin";

// Prefix-at-bracket-creation (requested 2026-07-20, replacing the
// definition-time rename): with an active footnote-prefix the named command
// creates "[^7-]" with the caret right after the prefix - the user SEES
// the namespace while typing the name. A press inside the untouched
// placeholder keeps the caret where it is and asks for a suffix instead
// (2026-08-05; it used to hop out, which was harder to understand).
// Definition creation no longer renames anything.

function fakeEditor(lines: string[], cursor: EditorPosition): FakeEditor {
    return sharedFakeEditor(lines, { cursor, edits: true, wholeDoc: true });
}

function fakePlugin(enablePrefix: boolean): FootnotePlugin {
    return sharedFakePlugin({
        insertAtEndOfWord: false,
        enablePopupEditor: false,
        enableFootnotePrefix: enablePrefix,
        enableFootnoteSectionHeading: false,
        footnoteSectionHeading: "",
        enableRemoveBlankLastLines: true,
    });
}

const FRONTMATTER = ["---", "footnote-prefix: 7-", "---"];

describe("named command prefills the footnote-prefix into the new reference", () => {
    it("creates [^7-] with the caret right after the prefix", () => {
        const doc = fakeEditor([...FRONTMATTER, "Alpha bravo"], {
            line: 3,
            ch: 11,
        });
        createFootnoteReference(
            "Alpha bravo",
            { line: 3, ch: 11 },
            fakePlugin(true),
            doc,
        );
        expect(doc.appliedChanges).toEqual([
            { from: { line: 3, ch: 11 }, text: "[^7-]" },
        ]);
        // caret between the prefix and the closing bracket
        expect(doc.cursor).toEqual({ line: 3, ch: 11 + "[^7-".length });
    });

    it("creates a plain [^] while the prefix toggle is off", () => {
        const doc = fakeEditor([...FRONTMATTER, "Alpha bravo"], {
            line: 3,
            ch: 11,
        });
        createFootnoteReference(
            "Alpha bravo",
            { line: 3, ch: 11 },
            fakePlugin(false),
            doc,
        );
        expect(doc.appliedChanges).toEqual([
            { from: { line: 3, ch: 11 }, text: "[^]" },
        ]);
        expect(doc.cursor).toEqual({ line: 3, ch: 13 });
    });

    it("an invalid digit-ending prefix aborts with a toast, creating nothing", () => {
        // it used to fall back to a plain "[^]" the user then had to
        // delete (reported 2026-08-07)
        const doc = fakeEditor(["---", "footnote-prefix: 10", "---", "Alpha"], {
            line: 3,
            ch: 5,
        });
        resetNotices();
        createFootnoteReference(
            "Alpha",
            { line: 3, ch: 5 },
            fakePlugin(true),
            doc,
        );
        expect(doc.appliedChanges).toEqual([]);
        expect(doc.cursor).toEqual({ line: 3, ch: 5 });
        // warning toasts carry a longer display duration (QOL 2026-08-07)
        expect(noticeCalls).toContainEqual([
            expect.stringContaining("No footnote was created"),
            expect.any(Number),
        ]);
    });

    it("the numbered command aborts the same way on an invalid prefix", () => {
        const doc = fakeEditor(["---", "footnote-prefix: 10", "---", "Alpha"], {
            line: 3,
            ch: 5,
        });
        resetNotices();
        createAutonumFootnote(
            "Alpha",
            { line: 3, ch: 5 },
            fakePlugin(true),
            doc,
        );
        expect(doc.appliedChanges).toEqual([]);
        expect(noticeCalls).toContainEqual([
            expect.stringContaining("No footnote was created"),
            expect.any(Number),
        ]);
    });

    it("with the prefix feature OFF, a digit-ending property changes nothing", () => {
        const doc = fakeEditor(["---", "footnote-prefix: 10", "---", "Alpha"], {
            line: 3,
            ch: 5,
        });
        createFootnoteReference(
            "Alpha",
            { line: 3, ch: 5 },
            fakePlugin(false),
            doc,
        );
        expect(doc.appliedChanges).toEqual([
            { from: { line: 3, ch: 5 }, text: "[^]" },
        ]);
    });
});

describe("warnPrefilledReferenceIfInside (the [^7-] placeholder toast)", () => {
    it("keeps the caret in place and asks for a suffix", () => {
        const doc = fakeEditor([...FRONTMATTER, "Alpha [^7-] bravo"], {
            line: 3,
            ch: 9,
        });
        resetNotices();
        expect(warnPrefilledReferenceIfInside(fakePlugin(true), doc, null, doc.getCursor())).toBe(
            true,
        );
        // the caret does NOT move - the toast is the whole response
        expect(doc.cursor).toEqual({ line: 3, ch: 9 });
        expect(doc.appliedChanges).toEqual([]);
        // showNotice always passes (message, duration) - the duration is
        // undefined for this one-liner toast
        expect(noticeCalls).toContainEqual([
            expect.stringContaining("only the prefix"),
            undefined,
        ]);
    });

    it("reports false once a name has been typed after the prefix", () => {
        const doc = fakeEditor([...FRONTMATTER, "Alpha [^7-tag] bravo"], {
            line: 3,
            ch: 9,
        });
        expect(warnPrefilledReferenceIfInside(fakePlugin(true), doc, null, doc.getCursor())).toBe(
            false,
        );
    });

    it("reports false with the prefix feature off", () => {
        const doc = fakeEditor([...FRONTMATTER, "Alpha [^7-] bravo"], {
            line: 3,
            ch: 9,
        });
        expect(warnPrefilledReferenceIfInside(fakePlugin(false), doc, null, doc.getCursor())).toBe(
            false,
        );
    });

    it("reports false when the caret is outside the placeholder", () => {
        const doc = fakeEditor([...FRONTMATTER, "Alpha [^7-] bravo"], {
            line: 3,
            ch: 2,
        });
        expect(warnPrefilledReferenceIfInside(fakePlugin(true), doc, null, doc.getCursor())).toBe(
            false,
        );
    });
});

describe("definition creation no longer applies the prefix", () => {
    it("a hand-typed unprefixed reference gets a matching unprefixed definition", () => {
        // the lint pass owns prefixing after the fact; the insert flow
        // applies the prefix at bracket creation only
        const doc = fakeEditor([...FRONTMATTER, "Alpha [^tag] b"], {
            line: 3,
            ch: 9,
        });
        expect(
            createMatchingFootnoteDefinition(
                "Alpha [^tag] b",
                { line: 3, ch: 9 },
                fakePlugin(true),
                doc,
            ),
        ).toBe(true);
        expect(doc.appliedChanges).toEqual([
            {
                from: { line: 3, ch: "Alpha [^tag] b".length },
                to: { line: 3, ch: "Alpha [^tag] b".length },
                text: "\n\n[^tag]: ",
            },
        ]);
    });
});
