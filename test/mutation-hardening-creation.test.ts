import { EditorPosition } from "obsidian";
import { beforeEach, describe, expect, it } from "vitest";

import { noticeCalls } from "./mocks/obsidian";
import { messages, noticed, resetNotices } from "./helpers/notices";
import {
    fakeEditor as sharedFakeEditor,
    FakeEditor,
} from "./helpers/fake-editor";
import { fakePlugin as sharedFakePlugin } from "./helpers/fake-plugin";

import FootnotePlugin from "../src/main";
import {
    createAutonumFootnote,
    createFootnoteReference,
    createMatchingFootnoteDefinition,
    insertInTableCell,
    replaceInTableCell,
} from "../src/commands/create-footnote";
import {
    ProtectedSelectionNotice,
    selectionPressHandled,
    InlineSelectionNotice,
    SelectionCommandNotice,
    SelectionSpanNotice,
} from "../src/commands/selection-footnote";
import { TableCellEditor } from "../src/editor/table-cursor";
import { DeadFootnoteNotice, ProtectedCreationNotice } from "./helpers/toasts";

// The gates of the creation commands: when a press refuses, what it still
// consumes, and which text a selection takes. The tests were written from
// mutation testing (2026-08-12), which changes the source on purpose and
// lists each change that no test noticed; every test here caught one.

// the fake's `transactions` is a COUNT here (shared fake), not the raw
// spec list the old local fake kept - assertions below compare against
// numbers accordingly. `scrolls` has no shared-fake equivalent (its
// scrollIntoView is a fixed no-op), so this thin wrapper counts scroll
// calls itself on top of the shared editor.
type FakeDoc = FakeEditor & { scrolls: number };

function fakeEditor(
    lines: string[],
    cursor: EditorPosition = { line: 0, ch: 0 },
    selection?: { anchor: EditorPosition; head: EditorPosition },
): FakeDoc {
    const doc = sharedFakeEditor(lines, {
        cursor,
        selection,
        edits: true,
        wholeDoc: true,
        words: true,
    }) as FakeDoc;
    doc.scrolls = 0;
    // the shared fake's scrollIntoView is already a no-op - just count calls
    doc.scrollIntoView = () => {
        doc.scrolls++;
    };
    return doc;
}

type Settings = FootnotePlugin["settings"];

function fakePlugin(
    doc: FakeDoc,
    settings: Partial<Settings> = {},
): FootnotePlugin {
    return sharedFakePlugin(settings, doc);
}

function fakeCell(text: string, head: number, anchor: number = head) {
    const dispatched: {
        changes?: { from: number; to?: number; insert: string };
        selection?: { anchor: number };
    }[] = [];
    const cell: TableCellEditor = {
        state: {
            doc: { toString: () => text },
            selection: { main: { head, anchor } },
        },
        dispatch: (spec) => {
            dispatched.push(spec);
        },
    };
    return { cell, dispatched };
}

beforeEach(() => {
    resetNotices();
});

const INVALID_PREFIX_NOTICE =
    'No footnote was created: this note\'s footnote-prefix ("10") is invalid. The footnote prefix can\'t end in a number. Its footnotes would be indistinguishable from plain numbered ones.';

// ---------------------------------------------------------------------------
// The shared cell writer (insertInTableCell / replaceInTableCell)
// ---------------------------------------------------------------------------

describe("the table-cell writer's born-dead refusal", () => {
    // The check reads the cell as it will be after the write, without the
    // replaced text. With "$abc" kept, its "$" would seem to kill the edit.
    it("simulates the replacement without the text it replaces", () => {
        //                                     0123
        const { cell, dispatched } = fakeCell("$abc", 1);
        expect(replaceInTableCell(cell, "[^1]", 1, 4, 4)).toBe(true);
        expect(dispatched).toEqual([
            { changes: { from: 1, to: 4, insert: "[^1]" }, selection: { anchor: 5 } },
        ]);
    });

    // Code in the body hides part of the new text, so the check looks for
    // the inline footnote itself.
    it("accepts an inline footnote whose body carries backticked code", () => {
        const { cell, dispatched } = fakeCell("plain here", 6);
        const text = "^[a `b` c]";
        expect(replaceInTableCell(cell, text, 6, 6, text.length)).toBe(true);
        expect(dispatched).toEqual([
            {
                changes: { from: 6, to: 6, insert: text },
                selection: { anchor: 6 + text.length },
            },
        ]);
        expect(noticeCalls).toEqual([]);
    });

    // Written inside code, the inline footnote is not read at all, so the
    // check has nothing to look at and must refuse, not crash.
    it("refuses (without throwing) an inline footnote whose whole span is masked", () => {
        const { cell, dispatched } = fakeCell("a `code` b", 3);
        expect(replaceInTableCell(cell, "^[x]", 3, 7, 4)).toBe(false);
        expect(dispatched).toEqual([]);
        expect(noticed(ProtectedCreationNotice)).toBe(true);
    });

    // The "$" signs around the caret would pair up over the reference.
    it("refuses a plain reference that the insertion itself would mask", () => {
        //                                     0123456
        const { cell, dispatched } = fakeCell("a $b $c", 5);
        expect(insertInTableCell(cell, fakePlugin(fakeEditor([""])), "[^1]", 4)).toBe(
            false,
        );
        expect(dispatched).toEqual([]);
        expect(noticed(ProtectedCreationNotice)).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// createAutonumFootnote
// ---------------------------------------------------------------------------

describe("createAutonumFootnote", () => {
    // A refused press is still handled, so no later step may run.
    it("consumes the press when the caret sits in protected text", () => {
        const before = ["```", "code here", "```"];
        const doc = fakeEditor(before, { line: 1, ch: 4 });
        expect(
            createAutonumFootnote("code here", { line: 1, ch: 4 }, fakePlugin(doc), doc),
        ).toBe(true);
        expect(doc.lines).toEqual(before);
        expect(noticed(ProtectedCreationNotice)).toBe(true);
    });

    it("consumes the press when the note's footnote-prefix is invalid", () => {
        const doc = fakeEditor(["---", "footnote-prefix: 10", "---", "Alpha"], {
            line: 3,
            ch: 5,
        });
        expect(
            createAutonumFootnote(
                "Alpha",
                { line: 3, ch: 5 },
                fakePlugin(doc, { enableFootnotePrefix: true }),
                doc,
            ),
        ).toBe(true);
        expect(doc.lines).toEqual(["---", "footnote-prefix: 10", "---", "Alpha"]);
        expect(noticed(INVALID_PREFIX_NOTICE)).toBe(true);
    });

    // Glued together, the two lines would read as a "[^9]".
    it("numbers against the masked lines joined by NEWLINES, not glued", () => {
        const doc = fakeEditor(["a [^", "9] b", "tail"], { line: 2, ch: 4 });
        createAutonumFootnote("tail", { line: 2, ch: 4 }, fakePlugin(doc), doc);
        expect(doc.lines).toEqual(["a [^", "9] b", "tail[^1]", "", "[^1]: "]);
    });

    // A quoted definition (C22) counts as a footnote of the note, though it
    // is no block the new definition could join.
    it("counts a blockquote definition as an existing footnote", () => {
        // the blank line keeps "prose" outside the quoted footnote: a plain
        // line directly under a quoted definition is its lazy body in
        // Reading view, where the press refuses to nest (GLM hunt cycle 9,
        // probed 2026-09-16)
        const doc = fakeEditor(["> [^q]: quoted def", "", "prose"], { line: 2, ch: 5 });
        createAutonumFootnote("prose", { line: 2, ch: 5 }, fakePlugin(doc), doc);
        // NOT the note's first footnote (no heading slot), but the label
        // still gets its blank separator: directly under the prose line it
        // would be lazy paragraph text to Obsidian (2026-09-09)
        expect(doc.lines).toEqual([
            "> [^q]: quoted def",
            "",
            "prose[^1]",
            "",
            "[^1]: ",
        ]);
        expect(doc.cursor).toEqual({ line: 4, ch: "[^1]: ".length });
    });

    it("gives the note's first footnote its blank separator", () => {
        const doc = fakeEditor(["prose"], { line: 0, ch: 5 });
        createAutonumFootnote("prose", { line: 0, ch: 5 }, fakePlugin(doc), doc);
        expect(doc.lines).toEqual(["prose[^1]", "", "[^1]: "]);
    });

    it("refuses and consumes the press when the insertion would land the reference in dead text", () => {
        // "$5 or [^1]$x" completes an inline-math pair the moment the
        // reference lands (the old fixture, "[^1]" at column 0 of "> $$",
        // no longer strands anything: an unclosed opener is literal text unless a later line of its paragraph closes it (Kimi hunt cycle 3, probed in Reading view 2026-09-16))
        const before = ["$5 or $x tail"];
        const doc = fakeEditor(before, { line: 0, ch: 6 });
        expect(
            createAutonumFootnote("$5 or $x tail", { line: 0, ch: 6 }, fakePlugin(doc), doc),
        ).toBe(true);
        expect(doc.lines).toEqual(before);
        expect(noticed(ProtectedCreationNotice)).toBe(true);
    });

    // The view scrolls the definition to the middle; an insert in place would not.
    it("jumps to the definition centered, in one transaction", () => {
        const doc = fakeEditor(["prose"], { line: 0, ch: 5 });
        expect(
            createAutonumFootnote("prose", { line: 0, ch: 5 }, fakePlugin(doc), doc),
        ).toBe(true);
        expect(doc.transactions).toBe(1);
        expect(doc.cursor).toEqual({ line: 2, ch: "[^1]: ".length });
        expect(doc.scrolls).toBe(1);
    });
});

describe("createAutonumFootnote inside an actively edited table cell", () => {
    // The reference goes through the CELL's editor, the definition through the note's.
    it("writes the reference through the cell and appends the definition to the note", () => {
        const { cell, dispatched } = fakeCell("plain here", 5);
        const doc = fakeEditor(["| plain here |", "| --- |", "| x |"], {
            line: 0,
            ch: 7,
        });
        expect(
            createAutonumFootnote(
                "| plain here |",
                { line: 0, ch: 7 },
                fakePlugin(doc),
                doc,
                cell,
            ),
        ).toBe(true);
        expect(dispatched).toEqual([
            {
                changes: { from: 5, to: 5, insert: "[^1]" },
                selection: { anchor: 5 + "[^1]".length },
            },
        ]);
        expect(doc.lines).toEqual([
            "| plain here |",
            "| --- |",
            "| x |",
            "",
            "[^1]: ",
        ]);
        expect(doc.cursor).toEqual({ line: 4, ch: "[^1]: ".length });
        expect(doc.scrolls).toBe(1);
    });

    // A refused cell write must leave no orphaned definition in the note.
    it("appends no definition when the cell insertion is refused", () => {
        const before = ["| a $b $c |", "| --- |", "| x |"];
        //                                       0123456
        const { cell, dispatched } = fakeCell("a $b $c", 5);
        const doc = fakeEditor(before, { line: 0, ch: 7 });
        expect(
            createAutonumFootnote(
                "| a $b $c |",
                { line: 0, ch: 7 },
                fakePlugin(doc),
                doc,
                cell,
            ),
        ).toBe(true);
        expect(dispatched).toEqual([]);
        expect(doc.lines).toEqual(before);
        expect(doc.transactions).toBe(0);
        expect(noticed(ProtectedCreationNotice)).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// createMatchingFootnoteDefinition
// ---------------------------------------------------------------------------

describe("createMatchingFootnoteDefinition", () => {
    // The raw text looks like a reference, but it is code.
    it("falls through (not throws) when the raw hit has no masked twin", () => {
        const doc = fakeEditor(["a `[^x]` b"], { line: 0, ch: 4 });
        expect(
            createMatchingFootnoteDefinition(
                "a `[^x]` b",
                { line: 0, ch: 4 },
                fakePlugin(doc),
                doc,
            ),
        ).toBe(false);
        expect(doc.lines).toEqual(["a `[^x]` b"]);
    });

    // one shared sentence for every character a name cannot hold (2026-09-05)
    it.each(["#x", "a b", "a`b"])("a press on [^%s] warns about the name and creates nothing", (name) => {
        const line = `see [^${name}] x`;
        const doc = fakeEditor([line], { line: 0, ch: 7 });
        expect(createMatchingFootnoteDefinition(line, { line: 0, ch: 7 }, fakePlugin(doc), doc)).toBe(true);
        expect(messages()).toEqual([
            `"[^${name}]" won't work as a footnote. Footnote names can't contain spaces, backticks, brackets, or "#".`,
        ]);
        expect(doc.lines).toEqual([line]);
    });

    // The same quoted definition as for the numbered key above.
    it("counts a blockquote definition when placing the matching definition", () => {
        // the blank line keeps the prose outside the quoted footnote (GLM
        // hunt cycle 9, probed 2026-09-16)
        const doc = fakeEditor(["> [^q]: d", "", "see [^tag] x"], { line: 2, ch: 7 });
        expect(
            createMatchingFootnoteDefinition(
                "see [^tag] x",
                { line: 2, ch: 7 },
                fakePlugin(doc),
                doc,
            ),
        ).toBe(true);
        // the blank separator: under the prose line the label would be lazy
        // paragraph text to Obsidian (2026-09-09)
        expect(doc.lines).toEqual(["> [^q]: d", "", "see [^tag] x", "", "[^tag]: "]);
    });

    it("jumps to the new definition centered", () => {
        const doc = fakeEditor(["see [^tag] x"], { line: 0, ch: 7 });
        createMatchingFootnoteDefinition(
            "see [^tag] x",
            { line: 0, ch: 7 },
            fakePlugin(doc),
            doc,
        );
        expect(doc.scrolls).toBe(1);
        expect(doc.cursor).toEqual({ line: 2, ch: "[^tag]: ".length });
    });

    it("declines the press when the reference already has a definition", () => {
        const doc = fakeEditor(["see [^tag] x", "", "[^tag]: d"], { line: 0, ch: 7 });
        expect(
            createMatchingFootnoteDefinition(
                "see [^tag] x",
                { line: 0, ch: 7 },
                fakePlugin(doc),
                doc,
            ),
        ).toBe(false);
        expect(doc.lines).toEqual(["see [^tag] x", "", "[^tag]: d"]);
    });

    it("declines the press when the caret is on no reference at all", () => {
        const doc = fakeEditor(["plain prose"], { line: 0, ch: 3 });
        expect(
            createMatchingFootnoteDefinition(
                "plain prose",
                { line: 0, ch: 3 },
                fakePlugin(doc),
                doc,
            ),
        ).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// createFootnoteReference
// ---------------------------------------------------------------------------

describe("createFootnoteReference in a table cell", () => {
    // A second press inside "[^]" moves the cell's caret past it instead of nesting.
    it("hops the cell caret out of a live empty placeholder", () => {
        //                                     0123456
        const { cell, dispatched } = fakeCell("a [^] b", 4);
        const doc = fakeEditor(["| a [^] b |"], { line: 0, ch: 5 });
        expect(
            createFootnoteReference(
                "| a [^] b |",
                { line: 0, ch: 5 },
                fakePlugin(doc),
                doc,
                cell,
            ),
        ).toBe(true);
        expect(dispatched).toEqual([{ selection: { anchor: 5 } }]);
        expect(doc.lines).toEqual(["| a [^] b |"]);
    });

    // "[^]" in code is plain text (#41), so the protected-text notice answers.
    it("does not hop out of a code-spanned placeholder shape", () => {
        const { cell, dispatched } = fakeCell("a `[^]` b", 4);
        const doc = fakeEditor(["| a `[^]` b |"], { line: 0, ch: 5 });
        expect(
            createFootnoteReference(
                "| a `[^]` b |",
                { line: 0, ch: 5 },
                fakePlugin(doc),
                doc,
                cell,
            ),
        ).toBe(true);
        expect(dispatched).toEqual([]);
        expect(noticed(ProtectedCreationNotice)).toBe(true);
    });

    // In a note whose prefix is invalid too, the protected-text notice wins.
    it("blocks a protected cell caret before it ever reads the prefix", () => {
        const { cell, dispatched } = fakeCell("a `code` b", 5);
        const doc = fakeEditor(
            ["---", "footnote-prefix: 10", "---", "| a `code` b |"],
            { line: 3, ch: 6 },
        );
        expect(
            createFootnoteReference(
                "| a `code` b |",
                { line: 3, ch: 6 },
                fakePlugin(doc, { enableFootnotePrefix: true }),
                doc,
                cell,
            ),
        ).toBe(true);
        expect(dispatched).toEqual([]);
        expect(messages()).toEqual([ProtectedCreationNotice]);
    });

    // The caret lands right after the prefix.
    it("prefills the note's prefix into the cell placeholder", () => {
        const { cell, dispatched } = fakeCell("Alpha", 5);
        const doc = fakeEditor(
            ["---", "footnote-prefix: 7-", "---", "| Alpha |"],
            { line: 3, ch: 7 },
        );
        expect(
            createFootnoteReference(
                "| Alpha |",
                { line: 3, ch: 7 },
                fakePlugin(doc, { enableFootnotePrefix: true }),
                doc,
                cell,
            ),
        ).toBe(true);
        expect(dispatched).toEqual([
            {
                changes: { from: 5, to: 5, insert: "[^7-]" },
                selection: { anchor: 5 + "[^7-".length },
            },
        ]);
    });

    it("consumes the press and writes nothing on an invalid prefix", () => {
        const { cell, dispatched } = fakeCell("Alpha", 5);
        const doc = fakeEditor(
            ["---", "footnote-prefix: 10", "---", "| Alpha |"],
            { line: 3, ch: 7 },
        );
        expect(
            createFootnoteReference(
                "| Alpha |",
                { line: 3, ch: 7 },
                fakePlugin(doc, { enableFootnotePrefix: true }),
                doc,
                cell,
            ),
        ).toBe(true);
        expect(dispatched).toEqual([]);
        expect(messages()).toEqual([INVALID_PREFIX_NOTICE]);
    });
});

describe("createFootnoteReference in the main editor", () => {
    // The main editor's twin of the cell test above.
    it("hops the caret out of a live empty placeholder", () => {
        //                       0123456
        const doc = fakeEditor(["a [^] b"], { line: 0, ch: 4 });
        expect(
            createFootnoteReference(
                "a [^] b",
                { line: 0, ch: 4 },
                fakePlugin(doc),
                doc,
            ),
        ).toBe(true);
        expect(doc.cursor).toEqual({ line: 0, ch: 5 });
        expect(doc.lines).toEqual(["a [^] b"]);
        expect(doc.transactions).toBe(0);
    });

    it("creates a placeholder when there is nothing to hop out of", () => {
        const doc = fakeEditor(["Alpha"], { line: 0, ch: 5 });
        expect(
            createFootnoteReference("Alpha", { line: 0, ch: 5 }, fakePlugin(doc), doc),
        ).toBe(true);
        expect(doc.lines).toEqual(["Alpha[^]"]);
        expect(doc.cursor).toEqual({ line: 0, ch: 7 });
    });

    // In a note whose prefix is invalid too, the protected-text notice wins.
    it("blocks a protected caret before it ever reads the prefix", () => {
        const before = ["---", "footnote-prefix: 10", "---", "```", "code", "```"];
        const doc = fakeEditor(before, { line: 4, ch: 2 });
        expect(
            createFootnoteReference(
                "code",
                { line: 4, ch: 2 },
                fakePlugin(doc, { enableFootnotePrefix: true }),
                doc,
            ),
        ).toBe(true);
        expect(doc.lines).toEqual(before);
        expect(messages()).toEqual([ProtectedCreationNotice]);
    });

    it("consumes the press on an invalid prefix", () => {
        const doc = fakeEditor(["---", "footnote-prefix: 10", "---", "Alpha"], {
            line: 3,
            ch: 5,
        });
        expect(
            createFootnoteReference(
                "Alpha",
                { line: 3, ch: 5 },
                fakePlugin(doc, { enableFootnotePrefix: true }),
                doc,
            ),
        ).toBe(true);
        expect(doc.transactions).toBe(0);
        expect(messages()).toEqual([INVALID_PREFIX_NOTICE]);
    });

    it("consumes the press when the placeholder would be born dead", () => {
        const before = ["a $b $c"];
        const doc = fakeEditor(before, { line: 0, ch: 5 });
        expect(
            createFootnoteReference(
                "a $b $c",
                { line: 0, ch: 5 },
                fakePlugin(doc),
                doc,
            ),
        ).toBe(true);
        expect(doc.lines).toEqual(before);
        expect(noticed(ProtectedCreationNotice)).toBe(true);
    });

});

// ---------------------------------------------------------------------------
// selectionPressHandled
// ---------------------------------------------------------------------------

describe("the selection notices", () => {
    // Other tests compare the toasts with these constants, so the wording is pinned here.
    it("read exactly as written", () => {
        expect(SelectionSpanNotice).toBe(
            "Select one continuous stretch of text to turn it into a footnote.",
        );
        expect(SelectionCommandNotice).toBe(
            "To turn the selected text into a footnote, use the numbered, named, or inline footnote command.",
        );
        expect(InlineSelectionNotice).toBe(
            "Inline footnotes are single-line. Use the numbered or named footnote command to convert a multi-line selection.",
        );
    });
});

describe("the cell selection claim", () => {
    it("sheds both whitespace edges of a cell selection", () => {
        //                                     0123456789
        const { cell, dispatched } = fakeCell("a  word  b", 1, 9);
        const doc = fakeEditor(["| a  word  b |"], { line: 0, ch: 5 });
        expect(
            selectionPressHandled(fakePlugin(doc), doc, cell, "inline"),
        ).toBe(true);
        expect(dispatched).toEqual([
            {
                changes: { from: 1, to: 7, insert: "^[word]" },
                selection: { anchor: 1 + "^[word]".length },
            },
        ]);
    });

    it("treats a whitespace-only cell selection as no claim", () => {
        //                                     012345
        const { cell, dispatched } = fakeCell("a     ", 1, 5);
        const doc = fakeEditor(["| a     |"], { line: 0, ch: 4 });
        expect(
            selectionPressHandled(fakePlugin(doc), doc, cell, "inline"),
        ).toBe(false);
        expect(dispatched).toEqual([]);
    });

    it("redirects the paste key on a cell selection", () => {
        const { cell, dispatched } = fakeCell("plain word here", 6, 10);
        const doc = fakeEditor(["| plain word here |"], { line: 0, ch: 8 });
        expect(selectionPressHandled(fakePlugin(doc), doc, cell, "paste")).toBe(true);
        expect(dispatched).toEqual([]);
        expect(noticed(SelectionCommandNotice)).toBe(true);
    });

    it("converts a clean cell selection even when the cell holds code elsewhere", () => {
        //                                     0123456789
        const { cell, dispatched } = fakeCell("`code` word", 7, 11);
        const doc = fakeEditor(["| `code` word |"], { line: 0, ch: 9 });
        expect(
            selectionPressHandled(fakePlugin(doc), doc, cell, "inline"),
        ).toBe(true);
        expect(dispatched).toEqual([
            {
                changes: { from: 6, to: 11, insert: "^[word]" },
                selection: { anchor: 6 + "^[word]".length },
            },
        ]);
    });

    // Cutting a math span apart would leave a footnote that is live only
    // because the math was destroyed, so both edges are checked.
    it("refuses a cell selection whose FROM edge cuts a math span", () => {
        //                                     0123456
        const { cell, dispatched } = fakeCell("a $x$ b", 3, 7);
        const doc = fakeEditor(["| a $x$ b |"], { line: 0, ch: 5 });
        expect(
            selectionPressHandled(fakePlugin(doc), doc, cell, "inline"),
        ).toBe(true);
        expect(dispatched).toEqual([]);
        expect(noticed(ProtectedSelectionNotice)).toBe(true);
    });

    it("refuses a cell selection whose TO edge cuts a math span", () => {
        //                                     0123456
        const { cell, dispatched } = fakeCell("a $x$ b", 0, 4);
        const doc = fakeEditor(["| a $x$ b |"], { line: 0, ch: 2 });
        expect(
            selectionPressHandled(fakePlugin(doc), doc, cell, "inline"),
        ).toBe(true);
        expect(dispatched).toEqual([]);
        expect(noticed(ProtectedSelectionNotice)).toBe(true);
    });

    // A span selected WHOLE moves into the footnote (Jason's ruling 2026-08-19).
    it("converts a cell selection that swallows a whole math span", () => {
        //                                     0123456
        const { cell, dispatched } = fakeCell("a $x$ b", 2, 5);
        const doc = fakeEditor(["| a $x$ b |"], { line: 0, ch: 4 });
        expect(
            selectionPressHandled(fakePlugin(doc), doc, cell, "inline"),
        ).toBe(true);
        expect(dispatched).toEqual([
            {
                changes: { from: 1, to: 5, insert: "^[$x$]" },
                selection: { anchor: 1 + "^[$x$]".length },
            },
        ]);
    });
});

describe("the main-editor selection claim", () => {
    it("treats a whitespace-only selection as no claim", () => {
        //                       012345
        const doc = fakeEditor(["a     "], { line: 0, ch: 1 }, {
            anchor: { line: 0, ch: 1 },
            head: { line: 0, ch: 5 },
        });
        expect(
            selectionPressHandled(fakePlugin(doc), doc, null, "inline"),
        ).toBe(false);
        expect(doc.transactions).toBe(0);
    });

    // The main editor's twins of the cell tests above: an edge inside the
    // math refuses, the whole span converts.
    it("refuses a selection whose FROM edge cuts a math span", () => {
        const before = ["a $x$ b"];
        const doc = fakeEditor(before, { line: 0, ch: 3 }, {
            anchor: { line: 0, ch: 3 },
            head: { line: 0, ch: 7 },
        });
        expect(
            selectionPressHandled(fakePlugin(doc), doc, null, "inline"),
        ).toBe(true);
        expect(doc.lines).toEqual(before);
        expect(noticed(ProtectedSelectionNotice)).toBe(true);
    });

    it("refuses a selection whose TO edge cuts a math span", () => {
        const before = ["a $x$ b"];
        const doc = fakeEditor(before, { line: 0, ch: 0 }, {
            anchor: { line: 0, ch: 0 },
            head: { line: 0, ch: 4 },
        });
        expect(
            selectionPressHandled(fakePlugin(doc), doc, null, "inline"),
        ).toBe(true);
        expect(doc.lines).toEqual(before);
        expect(noticed(ProtectedSelectionNotice)).toBe(true);
    });

    it("converts a selection that swallows a whole math span", () => {
        const doc = fakeEditor(["a $x$ b"], { line: 0, ch: 2 }, {
            anchor: { line: 0, ch: 2 },
            head: { line: 0, ch: 5 },
        });
        expect(
            selectionPressHandled(fakePlugin(doc), doc, null, "inline"),
        ).toBe(true);
        expect(doc.lines).toEqual(["a^[$x$] b"]);
    });

    it("converts a clean selection on a line that holds code elsewhere", () => {
        const doc = fakeEditor(["`code` word here"], { line: 0, ch: 7 }, {
            anchor: { line: 0, ch: 7 },
            head: { line: 0, ch: 11 },
        });
        expect(
            selectionPressHandled(fakePlugin(doc), doc, null, "inline"),
        ).toBe(true);
        expect(doc.lines).toEqual(["`code`^[word] here"]);
    });

    // This used to convert the selection and silently drop the extra caret;
    // now it refuses like any press on several selections (hunt 2026-08-25,
    // bug-mixed-selection-extra-caret-dropped).
    it("refuses a real selection with a stray collapsed caret alongside", () => {
        const doc = fakeEditor(["alpha beta gamma"], { line: 0, ch: 0 });
        (doc as unknown as { listSelections: () => unknown }).listSelections =
            () => [
                { anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } },
                { anchor: { line: 0, ch: 6 }, head: { line: 0, ch: 10 } },
            ];
        expect(
            selectionPressHandled(fakePlugin(doc), doc, null, "inline"),
        ).toBe(true);
        expect(doc.lines).toEqual(["alpha beta gamma"]);
        expect(messages()).toContain(SelectionSpanNotice);
    });

    // A drag that ends at the start of a later line converts only the text,
    // with no blank paragraph at the end of the footnote.
    it("sheds a trailing blank line AND the ch-0 overhang from a drag", () => {
        const doc = fakeEditor(
            ["first line", "", "third line"],
            { line: 0, ch: 2 },
            {
                anchor: { line: 0, ch: 2 },
                head: { line: 2, ch: 0 },
            },
        );
        expect(
            selectionPressHandled(fakePlugin(doc), doc, null, "autonum"),
        ).toBe(true);
        expect(doc.lines).toEqual([
            "fi[^1]",
            "",
            "third line",
            "",
            "[^1]: rst line",
        ]);
    });

    // Blank lines and indentation in front of the text stay in the prose.
    it("sheds leading blank lines from a multi-line drag", () => {
        const doc = fakeEditor(
            ["head", "", "  payload text", "tail"],
            { line: 0, ch: 4 },
            {
                anchor: { line: 0, ch: 4 },
                head: { line: 2, ch: 14 },
            },
        );
        expect(
            selectionPressHandled(fakePlugin(doc), doc, null, "autonum"),
        ).toBe(true);
        expect(doc.lines).toEqual([
            "head",
            "",
            "  [^1]",
            "tail",
            "",
            "[^1]: payload text",
        ]);
    });
});

describe("the inline selection conversion", () => {
    // The backslash escapes the caret, so no inline footnote is read at all.
    it("refuses (without throwing) a wrapper an escape would swallow", () => {
        const before = ["x\\abc"];
        const doc = fakeEditor(before, { line: 0, ch: 2 }, {
            anchor: { line: 0, ch: 2 },
            head: { line: 0, ch: 5 },
        });
        expect(() =>
            selectionPressHandled(fakePlugin(doc), doc, null, "inline"),
        ).not.toThrow();
        expect(doc.lines).toEqual(before);
        // Expectation changed (ruling 7 of the cycle 6 rulings,
        // 2026-10-08): the gate's reason here is "dead", which has its own
        // notice now. It was the selection's protected-text notice (B27,
        // 2026-09-16), though no code or math is in the way.
        expect(noticed(DeadFootnoteNotice)).toBe(true);
    });
});

describe("the numbered selection conversion", () => {
    it("blocks the conversion on an invalid prefix", () => {
        const before = ["---", "footnote-prefix: 10", "---", "The quick fox"];
        const doc = fakeEditor(before, { line: 3, ch: 4 }, {
            anchor: { line: 3, ch: 4 },
            head: { line: 3, ch: 9 },
        });
        expect(
            selectionPressHandled(
                fakePlugin(doc, { enableFootnotePrefix: true }),
                doc,
                null,
                "autonum",
            ),
        ).toBe(true);
        expect(doc.lines).toEqual(before);
        expect(messages()).toEqual([INVALID_PREFIX_NOTICE]);
    });

    // Glued together, the first two lines would read as a "[^9]".
    it("numbers against the masked lines joined by NEWLINES", () => {
        const doc = fakeEditor(["a [^", "9] b", "tail word"], { line: 2, ch: 5 }, {
            anchor: { line: 2, ch: 5 },
            head: { line: 2, ch: 9 },
        });
        selectionPressHandled(fakePlugin(doc), doc, null, "autonum");
        expect(doc.lines).toEqual([
            "a [^",
            "9] b",
            "tail[^1]",
            "",
            "[^1]: word",
        ]);
    });

    it("counts a blockquote definition as an existing footnote", () => {
        // the blank line keeps the prose outside the quoted footnote (GLM
        // hunt cycle 9, probed 2026-09-16)
        const doc = fakeEditor(["> [^q]: d", "", "tail word"], { line: 2, ch: 5 }, {
            anchor: { line: 2, ch: 5 },
            head: { line: 2, ch: 9 },
        });
        selectionPressHandled(fakePlugin(doc), doc, null, "autonum");
        expect(doc.lines).toEqual(["> [^q]: d", "", "tail[^1]", "", "[^1]: word"]);
    });

    it("jumps to the seeded definition centered", () => {
        const doc = fakeEditor(["tail word"], { line: 0, ch: 5 }, {
            anchor: { line: 0, ch: 5 },
            head: { line: 0, ch: 9 },
        });
        selectionPressHandled(fakePlugin(doc), doc, null, "autonum");
        expect(doc.scrolls).toBe(1);
        expect(doc.cursor).toEqual({ line: 2, ch: "[^1]: word".length });
    });
});

describe("the numbered cell selection conversion", () => {
    // Nothing is written to the cell either.
    it("blocks the conversion on an invalid prefix", () => {
        const before = ["---", "footnote-prefix: 10", "---", "| plain word |"];
        const { cell, dispatched } = fakeCell("plain word", 6, 10);
        const doc = fakeEditor(before, { line: 3, ch: 8 });
        selectionPressHandled(
            fakePlugin(doc, { enableFootnotePrefix: true }),
            doc,
            cell,
            "autonum",
            { line: 3, ch: 8 },
        );
        expect(dispatched).toEqual([]);
        expect(doc.lines).toEqual(before);
        expect(messages()).toEqual([INVALID_PREFIX_NOTICE]);
    });

    // Glued together, the first two lines would read as a "[^9]".
    it("numbers against the masked lines joined by NEWLINES", () => {
        const { cell, dispatched } = fakeCell("plain word", 6, 10);
        const doc = fakeEditor(["a [^", "9] b", "| plain word |"], {
            line: 2,
            ch: 8,
        });
        selectionPressHandled(fakePlugin(doc), doc, cell, "autonum", {
            line: 2,
            ch: 8,
        });
        expect(dispatched).toEqual([
            {
                changes: { from: 5, to: 10, insert: "[^1]" },
                selection: { anchor: 5 + "[^1]".length },
            },
        ]);
    });

    it("counts a blockquote definition as an existing footnote", () => {
        const { cell } = fakeCell("plain word", 6, 10);
        const doc = fakeEditor(["> [^q]: d", "| plain word |"], { line: 1, ch: 8 });
        selectionPressHandled(fakePlugin(doc), doc, cell, "autonum", {
            line: 1,
            ch: 8,
        });
        expect(doc.lines).toEqual([
            "> [^q]: d",
            "| plain word |",
            "",
            "[^1]: word",
        ]);
    });

    it("jumps to the seeded definition centered", () => {
        const { cell } = fakeCell("plain word", 6, 10);
        const doc = fakeEditor(["| plain word |"], { line: 0, ch: 8 });
        selectionPressHandled(fakePlugin(doc), doc, cell, "autonum", {
            line: 0,
            ch: 8,
        });
        expect(doc.scrolls).toBe(1);
        expect(doc.cursor).toEqual({ line: 2, ch: "[^1]: word".length });
    });
});
