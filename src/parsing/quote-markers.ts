import type { NoteReading } from "./note-reading";

// The quote markers ("> ", "> > ") at the start of a line, told apart from
// a ">" that belongs to the line's own text, as code can hold one.

/** How many quotes `line` sits in; a callout is a quote. */
export function quoteDepth(reading: NoteReading, line: number): number {
    return (reading.lineBlocks[line] ?? "").split(" ").filter((block) => block.replace("^", "") === "blockquote").length;
}

/**
 * The column where the markers of the outermost `quotes` quotes end on
 * `line`, whose text is `text`, with the one space each marker takes. Fewer
 * markers are there on a lazy line, which leaves some or all of them out.
 */
export function quoteMarkersEnd(reading: NoteReading, line: number, text: string, quotes: number): number {
    // Only the line's block syntax is searched, so a ">" in its text is safe.
    const syntax = text.slice(0, reading.blockSyntaxEnd(line));
    let end = 0;
    for (let quote = 0; quote < quotes; quote++) {
        const marker = /^[ \t]*> ?/.exec(syntax.slice(end));
        if (marker === null) break;
        end += marker[0].length;
    }
    return end;
}

/**
 * Whether lines `first` to `last` all sit in the very same quotes, lists,
 * and items: the outermost `count` blocks of line `first`. Two quotes with a
 * blank line between them look alike, and so do two items of a list, so the
 * lines are followed one by one: a line that leaves one of those blocks, or
 * starts another in its place, ends it. (Two that looked alike were taken
 * for one: review of 2026-12-24, pin
 * bug-selection-crosses-into-another-quote-or-item.)
 */
export function sameBlocks(reading: NoteReading, first: number, last: number, count: number): boolean {
    const blocksOn = (line: number) => (reading.lineBlocks[line] ?? "").split(" ");
    const held = blocksOn(first).slice(0, count).map((block) => block.replace("^", ""));
    if (held.length < count) return false;
    for (let line = first + 1; line <= last; line++) {
        const here = blocksOn(line);
        if (held.some((block, depth) => here[depth] !== block)) return false;
    }
    return true;
}
