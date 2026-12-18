import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor, MarkdownView } from "obsidian";

import type FootnotePlugin from "../../src/main";
import { renameFootnote } from "../../src/commands/rename-footnote";
import { codeMirrorEditor } from "../helpers/codemirror-editor";
import { messages, resetNotices } from "../helpers/notices";
import { Modal } from "../mocks/obsidian";

// BUG (annoyance): Rename footnote writes the note without the shared
// write-back, so a folded section it edits opens up by itself, and a second
// pane on the same note jumps back to the top.
//
// Found 2026-12-18 in real Obsidian 1.15.1 by the live check "a rename
// leaves folds folded and the second pane where it was"
// (scripts/live-checks/checks/07-rename.mjs). Two other commands had the
// same gap until 2026-10-06 (pin bug-convert-paste-skip-shared-write-back).
//
// Cause: the dialog's Rename button wrote with a plain doc.transaction.
// Fix: it hands its edits to writeChanges (src/editor/write-back.ts) with the
// pane the command started in, and asks it to leave the caret to the editor.
//
// These tests run the real command and the real dialog's submit on a real
// CodeMirror state; only the panes and their folds are stand-ins.

type Fold = { from: number; to: number };
type Pos = { line: number; ch: number };

/** A markdown view carrying `fields`. */
function paneView<T extends object>(fields: T): MarkdownView & T {
    return Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, fields);
}

/** A pane on the note at `path` that reports `folds` and records every fold list the plugin puts back. */
function foldingPane(editor: Editor, folds: Fold[], path = "n.md") {
    const applied: Fold[][] = [];
    const view = paneView({
        file: { path },
        editor,
        currentMode: {
            getFoldInfo: () => ({ folds, lines: editor.lineCount() }),
            applyFoldInfo: (info: { folds: Fold[] }) => applied.push(info.folds),
        },
    });
    return { view, applied };
}

/** A second pane on n.md: it reads the shared text and records where the plugin puts its caret back. */
function watchingPane(text: () => string, caret: Pos) {
    const placed: { head?: Pos } = {};
    const editor = {
        getCursor: () => caret,
        getScrollInfo: () => ({ top: 0, left: 0 }),
        getValue: text,
        lastLine: () => text().split("\n").length - 1,
        getLine: (n: number) => text().split("\n")[n],
        setSelection: (_anchor: Pos, head: Pos) => {
            placed.head = head;
        },
        scrollTo() {},
    };
    return { view: paneView({ file: { path: "n.md" }, editor }), placed };
}

/** A workspace whose active pane can be changed, as a click in another window does. */
function workspaceOn(views: MarkdownView[]) {
    let active = views[0];
    const app = {
        workspace: {
            getActiveViewOfType: () => active,
            getLeavesOfType: () => views.map((view) => ({ view })),
        },
        vault: {},
    };
    for (const view of views) Object.assign(view, { app });
    return {
        plugin: { settings: {}, app } as unknown as FootnotePlugin,
        activate: (view: MarkdownView) => {
            active = view;
        },
    };
}

/** Runs the real Rename footnote command; the answer submits its dialog with a new name. */
async function openRename(plugin: FootnotePlugin): Promise<(newName: string) => void> {
    const opened: { value: string; submit(): void }[] = [];
    vi.spyOn(Modal.prototype, "open").mockImplementation(function (this: { value: string; submit(): void }) {
        opened.push(this);
    });
    await renameFootnote(plugin);
    expect(opened).toHaveLength(1);
    const modal = opened[0];
    Object.assign(modal, { close: () => {} });
    return (newName) => {
        modal.value = newName;
        modal.submit();
    };
}

/** `marked` without its "|" marks, and the selection they stood for: one mark is a caret, two are a selection. */
function readMarks(marked: string) {
    const [before, ...rest] = marked.split("|");
    const text = before + rest.join("");
    const anchor = before.length;
    return { text, range: { anchor, head: rest.length > 1 ? anchor + rest[0].length : anchor } };
}

/** The note after a rename of the footnote at the marks, with the selection marked the same way, and how often the plugin set the selection itself. */
async function renamed(marked: string, newName: string) {
    const { text, range } = readMarks(marked);
    const pane = codeMirrorEditor(text, [range]);
    const { view } = foldingPane(pane.editor, []);
    (await openRename(workspaceOn([view]).plugin))(newName);
    const selection = pane.selections()[0];
    const ends = [pane.editor.posToOffset(selection.anchor), pane.editor.posToOffset(selection.head)];
    const marks = ends[0] === ends[1] ? [ends[0]] : ends;
    const after = marks.reduceRight((note, at) => note.slice(0, at) + "|" + note.slice(at), pane.text());
    return { after, set: pane.selectionsSet() };
}

beforeEach(() => {
    resetNotices();
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

// The folded section holds a definition above a reference, and the plan lists
// references before definitions, so an unsorted list of edits fails here too.
const note = ["A[^alpha].", "", "### Fold me", "[^alpha]: first", "", "Cites [^alpha] again.", "", "End."].join("\n");

describe("a rename with a folded section and a second pane", () => {
    it("puts the fold back, in one undo step", async () => {
        const pane = codeMirrorEditor(note, [{ anchor: 4, head: 4 }]);
        const { view, applied } = foldingPane(pane.editor, [{ from: 2, to: 7 }]);
        (await openRename(workspaceOn([view]).plugin))("delta");
        expect(pane.text()).toBe(note.replaceAll("alpha", "delta"));
        expect(pane.transactions()).toBe(1);
        expect(messages()).toEqual(['Renamed "[^alpha]" to "[^delta]" in 3 places.']);
        // Before the fix: [] (no fold is put back).
        expect(applied).toEqual([[{ from: 2, to: 7 }]]);
    });

    it("puts the second pane's caret back on its line", async () => {
        const pane = codeMirrorEditor(note, [{ anchor: 4, head: 4 }]);
        const { view } = foldingPane(pane.editor, []);
        const other = watchingPane(pane.text, { line: 7, ch: 2 });
        (await openRename(workspaceOn([view, other.view]).plugin))("delta");
        vi.advanceTimersByTime(500);
        // Before the fix: undefined (nothing puts the caret back).
        expect(other.placed.head).toEqual({ line: 7, ch: 2 });
    });

    it("uses the pane the rename started in, even when another one is active by the time it is submitted", async () => {
        const pane = codeMirrorEditor(note, [{ anchor: 4, head: 4 }]);
        const { view, applied } = foldingPane(pane.editor, [{ from: 2, to: 7 }]);
        const elsewhere = foldingPane(codeMirrorEditor("Another note.", [{ anchor: 0, head: 0 }]).editor, [{ from: 0, to: 0 }], "another.md");
        const workspace = workspaceOn([view, elsewhere.view]);
        const submit = await openRename(workspace.plugin);
        workspace.activate(elsewhere.view);
        submit("delta");
        expect(applied).toEqual([[{ from: 2, to: 7 }]]);
        expect(elsewhere.applied).toEqual([]);
    });
});

// Characterization: where the caret lands was already right before the fix,
// and the fix must not move it. The shared write-back's own rule for a caret
// in a definition (selectionsFollowingDefinitions) compares the old and new
// lines, so it would cut a selected name short, or put a caret at the first
// letter that differs.
describe("a rename leaves the caret where the editor carries it (characterization)", () => {
    it.each([
        ["a caret in a definition's name", "A[^alpha].\n\n[^al|pha]: d", "alphabeta", "A[^alphabeta].\n\n[^|alphabeta]: d"],
        ["a caret at the end of a definition's name", "A[^alpha].\n\n[^alpha|]: d", "alphabeta", "A[^alphabeta].\n\n[^alphabeta|]: d"],
        ["a definition's whole name selected", "A[^alpha].\n\n[^|alpha|]: d", "alphabeta", "A[^alphabeta].\n\n[^|alphabeta|]: d"],
        ["a caret in a definition's name that ends the same", "A[^alpha].\n\n[^alph|a]: d", "gamma", "A[^gamma].\n\n[^|gamma]: d"],
    ])("%s", async (_what, before, newName, after) => {
        expect(await renamed(before, newName)).toEqual({ after, set: 0 });
    });
});
