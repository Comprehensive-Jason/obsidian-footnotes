import { ChangeSet, EditorSelection, EditorState } from "@codemirror/state";
import { expect } from "vitest";
import { lineDiffChanges } from "../../src/editor/document-diff";

/** Whether a line is a definition's label line, such as "[^1]: one". */
const isLabel = (l: string) => /^\[\^[^\]]+\]:/.test(l);

/** The prose lines of a note: text that is no definition line and no "    cont" continuation. */
const proseIndexes = (lines: string[]) => lines.flatMap((l, i) => (l.trim() !== "" && !isLabel(l) && l !== "    cont" ? [i] : []));

/**
 * Where the editor puts a caret at (line, ch) of `before` once the edits
 * are applied, as CodeMirror maps it (with assoc -1, as when the lint's
 * transaction carries no selection).
 */
export function mapCaret(before: string, after: string, line: number, ch: number, changes = lineDiffChanges(before, after)) {
    const a = before.split("\n");
    let off = ch;
    for (let i = 0; i < line; i++) off += a[i].length + 1;
    const set = ChangeSet.of(changes.map((c) => ({ from: c.from, to: c.to, insert: c.text })), before.length);
    const mapped = set.mapPos(off, -1);
    const b = after.split("\n");
    let l = 0;
    let rest = mapped;
    while (l < b.length - 1 && rest > b[l].length) {
        rest -= b[l].length + 1;
        l++;
    }
    return { line: l, ch: rest };
}

/**
 * The first caret on a prose line that does not keep its place, or null.
 * It tries every column before the first changed character and after the
 * last one on each prose line.
 */
export function caretMiss(before: string, after: string) {
    const changes = lineDiffChanges(before, after);
    const a = before.split("\n");
    const b = after.split("\n");
    const pa = proseIndexes(a);
    const pb = proseIndexes(b);
    if (pa.length !== pb.length) return null;
    for (let k = 0; k < pa.length; k++) {
        const x = a[pa[k]];
        const y = b[pb[k]];
        let head = 0;
        while (head < x.length && head < y.length && x[head] === y[head]) head++;
        let tail = 0;
        while (tail < Math.min(x.length, y.length) - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
        const cols: [number, number][] = [];
        for (let c = 0; c <= head; c++) cols.push([c, c]);
        for (let t = 0; t <= tail; t++) cols.push([x.length - t, y.length - t]);
        for (const [c, expectCh] of cols) {
            const got = mapCaret(before, after, pa[k], c, changes);
            if (got.line !== pb[k] || got.ch !== expectCh) return { line: pa[k], text: x, newText: y, col: c, expected: { line: pb[k], ch: expectCh }, got };
        }
    }
    return null;
}

export function caretAfter(before: string, after: string, line: number, ch: number) {
    let state = EditorState.create({ doc: before });
    state = state.update({ selection: EditorSelection.cursor(state.doc.line(line + 1).from + ch) }).state;
    const changes = lineDiffChanges(before, after);
    const next = state.update({ changes: changes.map((c) => ({ from: c.from, to: c.to, insert: c.text })) }).state;
    expect(next.doc.toString()).toBe(after);
    const head = next.selection.main.head;
    const at = next.doc.lineAt(head);
    return { line: at.number - 1, ch: head - at.from, text: at.text };
}
