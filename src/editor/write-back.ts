import { ChangeSet, EditorSelection as CodeMirrorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { Editor, EditorChange, EditorPosition, EditorRangeOrCaret, EditorSelection, MarkdownView } from "obsidian";

import { applyOffsetChanges, lineDiffChanges, lineMapper, mapFoldLines, OffsetChange, selectionsFollowingDefinitions } from "./document-diff";
import { codeMirrorViewOf, viewEditor } from "./obsidian-internals";
import type FootnotePlugin from "../main";

// Writing a whole new text for the note back into the editor as the
// smallest set of edits, keeping folds and the caret. Moved out of
// linter.ts on 2026-09-16 so the footnote popup can write its definition
// the same way.

/**
 * Rewrite only the lines that actually changed, as separate edits in one
 * transaction. Untouched lines are never rewritten, so a fold on them
 * stays folded and a caret in them stays put. (It used to be one edit from
 * the first changed character to the last, which unfolded everything in
 * between and pushed a caret inside the span to its start: Jason's report
 * from a manual lint pass, 2026-09-11.) The edits are worked out by lineDiffChanges; all
 * of them are positions in the text BEFORE the rewrite, which is what a
 * transaction expects.
 */
export function replaceMinimal(doc: Editor, before: string, after: string, mdView?: MarkdownView) {
    writeChanges(doc, before, lineDiffChanges(before, after), mdView);
}

/**
 * Write `changes` (edits in the positions of `before`, the editor's text
 * now, in document order and never overlapping) into the editor as one
 * transaction, keeping folds, the caret, and the other panes on the same
 * note where they were. replaceMinimal works its edits out from the text
 * before and after; a command that has planned its own edits, such as the
 * conversion of inline footnotes to normal ones, hands them here, so its
 * edits land exactly as planned and still keep the folds and the other
 * panes (hunt 2026-10-02, round 4, cluster U2, pin
 * bug-convert-paste-skip-shared-write-back).
 *
 * `placement`, when it is a position, is where the caret goes once the
 * edits are in, in the text after them, set in the same transaction. The
 * carried paste puts the caret right after the pasted text this way,
 * wherever the definitions it adds pushed that text (same pin). Without
 * it the editor carries the caret through the edits, as it does for the
 * lint, except for a caret in a definition the edits move
 * (keepCaretsWithDefinitions).
 *
 * "carried" leaves every caret where the editor carried it, with no such
 * exception. It is for edits that move no lines, such as a rename: the editor
 * is already right there, and the exception, which works the caret's column
 * out again from the old and new line, would cut a selected name short when
 * the new name is longer (pin bug-rename-skips-shared-write-back).
 */
export function writeChanges(doc: Editor, before: string, changes: OffsetChange[], mdView?: MarkdownView, placement?: EditorRangeOrCaret | "carried") {
    if (changes.length === 0) return;
    holdOtherPanes(mdView, () => ({ before, changes }), () => {
        writeKeepingFolds(doc, before, changes, mdView, placement);
    });
}

/** The half of writeChanges that looks after the pane being written in: its folds and its caret. */
function writeKeepingFolds(doc: Editor, before: string, changes: OffsetChange[], mdView?: MarkdownView, placement?: EditorRangeOrCaret | "carried") {
    // Obsidian drops a heading's fold on any edit inside it (probed live,
    // 2026-09-11), so the folds are read before the rewrite and put back
    // after it, with their line numbers carried through the edits
    // (Jason's report: a folded section with footnotes under it still
    // unfolded). The fold API is undocumented, so every step is guarded.
    const mode = (mdView as { currentMode?: FoldingMode } | undefined)?.currentMode;
    const foldInfo = mode?.getFoldInfo?.() ?? null;
    const selection = placement === "carried" ? undefined : placement;
    // where the carets are, read before the edits carry them; not needed when
    // the caller has said where they go
    const selections = placement ? [] : doc.listSelections();
    doc.transaction({
        changes: changes.map((change) => ({
            from: doc.offsetToPos(change.from),
            to: doc.offsetToPos(change.to),
            text: change.text,
        })),
        ...(selection ? { selection } : {}),
    });
    const after = applyOffsetChanges(before, changes);
    // a caret the caller placed, or left to the editor, is already where it
    // should be
    if (!placement) {
        keepCaretsWithDefinitions(doc, before, changes, after, selections);
        keepCaretBelowLinesAbove(doc, changes, selections);
    }
    if (foldInfo && foldInfo.folds.length > 0 && mode?.applyFoldInfo) {
        mode.applyFoldInfo({
            folds: mapFoldLines(foldInfo.folds, changes, before),
            lines: after.split("\n").length,
        });
    }
}

/**
 * Runs `write`, which puts `changes` into the note, and keeps the other panes
 * on the same note where they were. Folds and the caret are left to `write`.
 *
 * It is for a command that wants its own folds to open, such as a new footnote
 * with the popup off: the caret jumps to the new definition, so a folded
 * section around it has to open. The other pane was not asked to go anywhere
 * (live checks, 2026-12-18, pin bug-creation-moves-second-pane).
 */
export function keepingOtherPanes(doc: Editor, changes: EditorChange[], mdView: MarkdownView | undefined, write: () => void): void {
    holdOtherPanes(mdView, () => ({ before: doc.getValue(), changes: offsetChangesOf(doc, changes) }), write);
}

/** keepingOtherPanes, with the edits worked out only when there is another pane to keep, so the usual press does not read the whole note for it. */
function holdOtherPanes(mdView: MarkdownView | undefined, edits: () => { before: string; changes: OffsetChange[] }, write: () => void): void {
    const views = mdView ? otherViewsOn(mdView) : [];
    if (views.length === 0) {
        write();
        return;
    }
    const { before, changes } = edits();
    // where each pane is, read before anything moves (see restoreOtherPanes)
    const places = views.map((view) => placeOf(view.editor, before));
    write();
    restoreOtherPanes(places, applyOffsetChanges(before, changes), lineMapper(changes, before));
}

/**
 * A command's edits as the offsets writeChanges wants, in document order.
 * Edits at the same place keep the order the command gave them.
 */
export function offsetChangesOf(doc: Editor, changes: EditorChange[]): OffsetChange[] {
    return changes
        .map((change) => ({ from: doc.posToOffset(change.from), to: doc.posToOffset(change.to ?? change.from), text: change.text }))
        .sort((a, b) => a.from - b.from);
}

/**
 * The pane `doc` belongs to. It is nearly always the active one, but a command
 * that writes after a dialog may find another pane active by then. Undefined
 * for an editor that is not a pane, such as a hover preview's.
 */
export function paneOf(plugin: FootnotePlugin, doc: Editor): MarkdownView | undefined {
    const { workspace } = plugin.app;
    const active = workspace.getActiveViewOfType(MarkdownView);
    if (active && viewEditor(active) === doc) return active;
    for (const { view } of workspace.getLeavesOfType("markdown")) {
        if (view instanceof MarkdownView && viewEditor(view) === doc) return view;
    }
    return undefined;
}

/**
 * After the edits: a caret that sat at the very start of the note, when
 * lines went in above the note's first line, is put back at the start of
 * its own line, now below the new lines.
 *
 * The editor keeps a caret that sits exactly where text goes in in front
 * of that text. lineDiffChanges writes lines inserted between two lines at
 * the end of the line above, so a caret at the start of the line below
 * stays on its line. The first line has no line above it: lines inserted
 * there go in at the very start of the note, where a caret at the start of
 * the first line also sits, so the editor put that caret on the first
 * inserted line (with a section heading set, a note that starts with
 * "[^1]: alpha" gets "# Footnotes" and a blank line above it, and the
 * caret went onto "# Footnotes"). No placement of the edit can avoid that.
 * Every other caret and selection is left where the editor carried it; a
 * selection that starts at the very start of the note, such as Select
 * all, already starts after the new lines, since the editor keeps
 * inserted text out of a selection's start (hunt 2026-10-05 round 2,
 * cluster D2, pin bug-caret-jumps-to-inserted-line).
 *
 * `selections` are the selections before the edits. A caret at the note's start
 * now may be one that followed its definition there, which is where it belongs,
 * so this asks whether one was there before the edits (hunt 2026-11-06, cycle
 * 10, pin bug-caret-column-zero-definition-moved-to-first-line).
 */
function keepCaretBelowLinesAbove(doc: Editor, changes: OffsetChange[], selections: EditorSelection[]): void {
    const first = changes[0];
    // lines inserted above the first line come as one edit at offset 0
    // that ends with a line break; no other edit touches offset 0
    if (first.from !== 0 || first.to !== 0 || !first.text.endsWith("\n")) return;
    const atNoteStart = (range: EditorSelection) => range.anchor.line === 0 && range.anchor.ch === 0 && range.head.line === 0 && range.head.ch === 0;
    if (!selections.some(atNoteStart)) return;
    const ranges = doc.listSelections();
    if (!ranges.some(atNoteStart)) return;
    const ownLine = { line: first.text.split("\n").length - 1, ch: 0 };
    doc.setSelections(ranges.map((range) => (atNoteStart(range) ? { anchor: ownLine, head: ownLine } : range)));
}

/**
 * After the edits: a caret or selection that sat in a definition the edits
 * moved is put back in the same place in the definition's text.
 *
 * It is set after the edits, so the undo that brings the old note back also
 * brings the caret back to where it was, as with any edit. `selections` are
 * the selections before the edits, as positions in `before`. Where the editor
 * carried each of them is worked out here (carriedSelections) rather than
 * read back from the editor: a definition moved to the bottom is lines
 * deleted in one place and written in another, so the editor carries every
 * caret in it to the deletion point and merges them into one, and the
 * editor's list then no longer pairs up with `selections`. Read back, two
 * carets in one moved definition were left as one caret on the prose line
 * under it (hunt 2026-11-06, cycle 9, finding H35, pin
 * spec-two-carets-in-moved-definition).
 */
function keepCaretsWithDefinitions(doc: Editor, before: string, changes: OffsetChange[], after: string, selections: EditorSelection[]): void {
    const followed = selectionsFollowingDefinitions(before, after, selections);
    if (followed.every((range) => range === null)) return;
    const carried = carriedSelections(before, changes, after, selections);
    const samePlace = (a: EditorPosition, b: EditorPosition) => a.line === b.line && a.ch === b.ch;
    const moved = carried.some((range, i) => {
        const place = followed[i];
        return place !== null && !(samePlace(place.anchor, range.anchor) && samePlace(place.head, range.head));
    });
    // Setting a selection scrolls the view to it, so it is not set when the
    // editor already carried it to the right place (Obsidian's editor scrolls
    // on a set selection, as restoreOtherPanes notes). Two selections carried
    // onto one place merge into one as the editor merged them.
    if (moved) doc.setSelections(carried.map((range, i) => followed[i] ?? range));
}

/**
 * Where the editor carried each of `selections` (positions in `before`)
 * through `changes`, as positions in `after`: CodeMirror's own mapping of a
 * selection through a change set, which the editor applies to a transaction
 * that sets no selection. A caret in replaced text goes to the start of the
 * new text, and a caret where text goes in stays in front of it.
 */
function carriedSelections(before: string, changes: OffsetChange[], after: string, selections: EditorSelection[]): EditorSelection[] {
    const changeSet = ChangeSet.of(
        changes.map((change) => ({ from: change.from, to: change.to, insert: change.text })),
        before.length,
    );
    const offsetIn = offsetsOf(before);
    const positionIn = positionsOf(after);
    return selections.map((range) => {
        const carried = CodeMirrorSelection.range(offsetIn(range.anchor), offsetIn(range.head)).map(changeSet);
        return { anchor: positionIn(carried.anchor), head: positionIn(carried.head) };
    });
}

/** For `text`, the offset of a line and column in it. */
function offsetsOf(text: string): (pos: EditorPosition) => number {
    const starts = lineStarts(text);
    return (pos) => starts[pos.line] + pos.ch;
}

/** For `text`, the line and column of an offset in it. */
function positionsOf(text: string): (offset: number) => EditorPosition {
    const starts = lineStarts(text);
    return (offset) => {
        // the last line starting at or before the offset
        let low = 0;
        let high = starts.length - 1;
        while (low < high) {
            const mid = Math.ceil((low + high) / 2);
            if (starts[mid] <= offset) low = mid;
            else high = mid - 1;
        }
        return { line: low, ch: offset - starts[low] };
    };
}

/** The offset where each line of `text` starts. */
function lineStarts(text: string): number[] {
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
    return starts;
}

/**
 * Another pane's place in the same note: its editor, its selection (anchor
 * and head), and where it is scrolled to, kept two ways. The line at the
 * top edge of the window and how many pixels into that line the edge
 * sits is the one that survives a rewrite (see restoreOtherPanes); the
 * pixel scroll is the fallback where the CodeMirror view is out of reach.
 */
interface PanePlace {
    editor: Editor;
    cm: EditorView | undefined;
    anchor: EditorPosition;
    head: EditorPosition;
    topLine: number;
    topOffset: number;
    scroll: { top: number; left: number };
}

/**
 * The panes still waiting to be put back, each with the place it is going to
 * and the note's text that place counts in.
 *
 * A new footnote can be followed by the lint at once, before Obsidian has
 * copied the first edit into the other pane. That pane still shows the old
 * text then, so its caret and scroll are read off this list instead, where the
 * first edit is already counted. Without it the pane ended up off by the lines
 * the new footnote had added (live checks, 2026-12-18, pin
 * bug-creation-moves-second-pane).
 */
const onTheirWay = new WeakMap<Editor, { place: PanePlace; after: string }>();

/** Every other pane that shows the same note as `mdView`: the note split into two panes, or open in a second window. */
function otherViewsOn(mdView: MarkdownView): MarkdownView[] {
    const path = mdView.file?.path;
    // the unit tests hand in a bare stand-in for the view, with no app on
    // it; there are no other panes to find then
    const app = (mdView as Partial<MarkdownView>).app;
    if (path === undefined || !app) return [];
    const views: MarkdownView[] = [];
    for (const { view } of app.workspace.getLeavesOfType("markdown")) {
        if (view instanceof MarkdownView && view !== mdView && view.file?.path === path) views.push(view);
    }
    return views;
}

/** Where the pane with this editor is now: its caret and its scroll position. `before` is the note's text now, which the pane may not show yet (see onTheirWay). */
function placeOf(editor: Editor, before: string): PanePlace {
    const moving = onTheirWay.get(editor);
    if (moving?.after === before) return moving.place;
    const cm = codeMirrorViewOf(editor);
    let topLine = 0;
    let topOffset = 0;
    if (cm) {
        const scrollTop = cm.scrollDOM.scrollTop;
        const block = cm.lineBlockAtHeight(scrollTop);
        topLine = cm.state.doc.lineAt(block.from).number - 1;
        topOffset = scrollTop - block.top;
    }
    return {
        editor,
        cm,
        anchor: editor.getCursor("anchor"),
        head: editor.getCursor("head"),
        topLine,
        topOffset,
        scroll: editor.getScrollInfo(),
    };
}

/**
 * Put every other pane back where it was. Obsidian copies a rewrite into
 * the other panes on the same note a moment later, as one whole
 * replacement, which drops each pane's caret to the top of the note and
 * can shift its scroll (Jason's report from the feature-round sheet, 2026-09-24: the pane he
 * was not typing in jumped, and a split view is on purpose). The copy
 * lands within about 200 ms (probed live, 2026-09-24), so this waits for
 * each pane's text to become the new text, then puts its selection back,
 * carried through the edits the way folds are, and its scroll position
 * after it. A pane whose copy never lands is left alone after a second.
 *
 * The scroll position is put back by LINE, not by pixel. CodeMirror only
 * measures the lines it has drawn and estimates the rest, and the copy
 * throws those estimates away, so the old pixel offset lands on a
 * different line once lines wrap or vary in height (Jason's second
 * report, 2026-09-24: the caret line came back near the bottom of the
 * window; probed live: a 96 px drift in a narrow pane of wrapped lines).
 * So the line that was at the top edge of the window is asked to sit at
 * the top edge again, through CodeMirror's own scroll request, which it
 * re-applies after every measurement until it holds; a beat later the
 * pixels the edge sat into that line are added back, now that the line
 * has been drawn and measured. Setting the selection through the view
 * rather than the editor keeps Obsidian from also asking for the caret
 * to be scrolled into view, which would win over the restore and park
 * the caret line at the bottom edge (probed live, 2026-09-24).
 */
function restoreOtherPanes(places: PanePlace[], after: string, mapLine: (line: number) => number): void {
    const carried = (pos: EditorPosition): EditorPosition => ({ line: mapLine(pos.line), ch: pos.ch });
    let waiting = places.map((place) => {
        const moved = { ...place, anchor: carried(place.anchor), head: carried(place.head), topLine: mapLine(place.topLine) };
        onTheirWay.set(place.editor, { place: moved, after });
        return moved;
    });
    const settled = (place: PanePlace): void => {
        // a later edit may have given this pane a newer place to go to
        if (onTheirWay.get(place.editor)?.place === place) onTheirWay.delete(place.editor);
    };
    let tries = 0;
    const tick = (): void => {
        const stillWaiting: PanePlace[] = [];
        for (const place of waiting) {
            if (place.editor.getValue() !== after) {
                stillWaiting.push(place);
                continue;
            }
            settled(place);
            const editor = place.editor;
            const at = ({ line, ch }: EditorPosition): EditorPosition => ({ line, ch: Math.min(ch, editor.getLine(line).length) });
            const cm = place.cm;
            if (!cm) {
                editor.setSelection(at(place.anchor), at(place.head));
                editor.scrollTo(place.scroll.left, place.scroll.top);
                continue;
            }
            const topPos = editor.posToOffset({ line: place.topLine, ch: 0 });
            cm.dispatch({
                selection: { anchor: editor.posToOffset(at(place.anchor)), head: editor.posToOffset(at(place.head)) },
                effects: EditorView.scrollIntoView(topPos, { y: "start" }),
            });
            const topOffset = place.topOffset;
            window.setTimeout(() => {
                cm.scrollDOM.scrollTop = cm.lineBlockAt(topPos).top + topOffset;
            }, 50);
        }
        waiting = stillWaiting;
        tries++;
        if (waiting.length > 0 && tries < 20) window.setTimeout(tick, 50);
        else waiting.forEach(settled);
    };
    window.setTimeout(tick, 0);
}

/** The fold half of a MarkdownView's edit mode, as Obsidian ships it without typings: the folds as line ranges, and a way to put a list of them back. */
interface FoldingMode {
    getFoldInfo?: () => { folds: { from: number; to: number }[]; lines: number } | null;
    applyFoldInfo?: (info: { folds: { from: number; to: number }[]; lines: number }) => void;
}
