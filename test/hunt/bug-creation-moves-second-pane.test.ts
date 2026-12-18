import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownView } from "obsidian";

import type FootnotePlugin from "../../src/main";
import { landCellDefinitionAppend } from "../../src/commands/create-footnote";
import { insertAutonumFootnote, insertNamedFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { fakeEditor, type FakeEditor } from "../helpers/fake-editor";
import { resetNotices } from "../helpers/notices";

// BUG (annoyance): creating a footnote moves a second pane on the same note,
// and with the popup on it opens the folded section the definition goes into.
//
// Found 2026-12-18 in real Obsidian 1.15.1 by the live checks in
// scripts/live-checks/checks/22-second-pane.mjs. Obsidian's own "Insert
// footnote" does both too; plain typing does neither.
//
// Cause: a creation is two edits far apart, the reference and the definition,
// written with a plain transaction. Obsidian copies them into the other pane
// a moment later as one replacement that covers everything between them, so a
// caret in there drops to the reference and the pane scrolls after it.
// Fix: the popup route writes through writeChanges (src/editor/write-back.ts).
// The jump route keeps only the other panes (keepingOtherPanes), because its
// caret goes to the definition, so a folded section there has to open.
//
// The lint that can follow a creation had a second fault: it read the other
// pane before Obsidian had copied the creation into it, so a pane below the
// edits came back a line off. The last tests pin that.
//
// The second pane here is a stand-in that shows each edit 100 ms late, as
// Obsidian's does.

type Fold = { from: number; to: number };
type Pos = { line: number; ch: number };

function paneView<T extends object>(fields: T): MarkdownView & T {
    return Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, fields);
}

/** The note open in two panes. The first is being written in and has `folds`; the second has its caret at `caret`. */
function twoPanes(doc: FakeEditor, caret: Pos, settings: Record<string, unknown>, folds: Fold[] = []) {
    const refolded: Fold[][] = [];
    const main = paneView({
        file: { path: "n.md" },
        editor: doc,
        currentMode: {
            getFoldInfo: () => ({ folds, lines: doc.lines.length }),
            applyFoldInfo: (info: { folds: Fold[] }) => refolded.push(info.folds),
        },
    });
    let shown = doc.lines;
    const second = { caret };
    const other = paneView({
        file: { path: "n.md" },
        editor: {
            getCursor: () => second.caret,
            getScrollInfo: () => ({ top: 0, left: 0 }),
            getValue: () => shown.join("\n"),
            lastLine: () => shown.length - 1,
            getLine: (n: number) => shown[n],
            setSelection: (_anchor: Pos, head: Pos) => {
                second.caret = head;
            },
            scrollTo() {},
        },
    });
    // The popup is available when the press asks, then cannot open, so the
    // press takes its built-in fallback (a jump) after the write. The real
    // popup needs the live app; the live checks cover it.
    let asked = 0;
    const embedRegistry = {
        get embedByExtension() {
            return asked++ === 0 ? { md: () => null } : {};
        },
    };
    const app = {
        workspace: { getActiveViewOfType: () => main, getLeavesOfType: () => [{ view: main }, { view: other }] },
        vault: {},
        embedRegistry,
    };
    for (const view of [main, other]) Object.assign(view, { app });
    const plugin = { settings: { ...DEFAULT_SETTINGS, insertAtEndOfWord: false, ...settings }, app } as unknown as FootnotePlugin;
    /** Obsidian copies the note over, dropping the caret, and the plugin has time to react. */
    const settle = () => {
        vi.advanceTimersByTime(100);
        shown = doc.lines;
        second.caret = { line: 0, ch: 0 };
        vi.advanceTimersByTime(500);
        return { line: shown[second.caret.line], ch: second.caret.ch };
    };
    return { plugin, refolded, settle };
}

beforeEach(() => {
    resetNotices();
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const lines = ["Press here.", "", "Between.", "", "## Fold me", "", "Old[^1].", "", "[^1]: one", "", "## After", "", "Below.", "", "End."];
const editor = (at: Pos = { line: 0, ch: 5 }) => fakeEditor(lines, { cursor: at, edits: true, wholeDoc: true, words: true });
const fold = [{ from: 4, to: 9 }];

describe.each([["the popup on", true], ["the popup off", false]])("a new footnote with %s", (_name, enablePopupEditor) => {
    it.each([["between the two edits", 2, "Between."], ["below them", 12, "Below."]])("leaves a second pane %s where it was", async (_where, line, text) => {
        const doc = editor();
        const { plugin, settle } = twoPanes(doc, { line, ch: 3 }, { enablePopupEditor });
        await insertAutonumFootnote(plugin);
        expect(doc.lines[0]).toBe("Press[^2] here.");
        expect(doc.lines[9]).toBe("[^2]: ");
        expect(doc.transactions).toBe(1);
        // Before the fix: the top of the note.
        expect(settle()).toEqual({ line: text, ch: 3 });
    });

    it("leaves it there when the lint follows at once", async () => {
        const doc = editor();
        const { plugin, settle } = twoPanes(doc, { line: 12, ch: 3 }, { enablePopupEditor, lintOnFootnoteCreation: true });
        await insertAutonumFootnote(plugin);
        expect(doc.lines.at(-1)).toBe("[^2]: one");
        expect(doc.transactions).toBe(2);
        // Before the fix: the empty line above it.
        expect(settle()).toEqual({ line: "Below.", ch: 3 });
    });

    it("leaves it there for a definition added from a table cell", () => {
        const doc = editor();
        const { plugin, settle } = twoPanes(doc, { line: 12, ch: 3 }, { enablePopupEditor });
        landCellDefinitionAppend({
            plugin,
            doc,
            definitionChanges: [{ from: { line: 8, ch: 9 }, text: "\n[^2]: " }],
            origin: { line: 0, ch: 5 },
            footnoteId: "2",
            definitionCursor: { line: 9, ch: 6 },
        });
        expect(settle()).toEqual({ line: "Below.", ch: 3 });
    });
});

describe("a new footnote whose definition goes into a folded section", () => {
    it("leaves the section folded with the popup on", async () => {
        const { plugin, refolded } = twoPanes(editor(), { line: 0, ch: 0 }, { enablePopupEditor: true }, fold);
        await insertAutonumFootnote(plugin);
        expect(refolded).toEqual([[{ from: 4, to: 10 }]]);
    });

    // Characterization: the caret jumps into the section, so it has to open.
    it("does not fold it again with the popup off", async () => {
        const { plugin, refolded } = twoPanes(editor(), { line: 0, ch: 0 }, { enablePopupEditor: false }, fold);
        await insertAutonumFootnote(plugin);
        expect(refolded).toEqual([]);
    });
});

it("an empty reference at several carets leaves a second pane between them where it was", async () => {
    const doc = fakeEditor(lines, { carets: [{ line: 0, ch: 5 }, { line: 12, ch: 5 }], edits: true, wholeDoc: true, words: true });
    const { plugin, settle } = twoPanes(doc, { line: 2, ch: 3 }, {});
    await insertNamedFootnote(plugin);
    expect(doc.lines[12]).toBe("Below[^].");
    expect(settle()).toEqual({ line: "Between.", ch: 3 });
});
