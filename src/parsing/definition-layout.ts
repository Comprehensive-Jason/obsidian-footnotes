import { definitionLabelIn } from "./label-shapes";
import { type NoteReading, readNote } from "./note-reading";

// Writing footnote definitions one under the other, so that each still
// reads as a definition of its own.
//
// Definitions are packed label to label, with no blank line between them. In
// two cases Obsidian would then read the next label as more of the text
// above it, and a blank line has to go in: under a definition that ends in a
// lazy line, and under one longer than Obsidian looks ahead. Everything that
// puts definitions next to each other asks here: the move to the bottom,
// renumbering, merging duplicates, copying, cutting, and pasting, and Convert
// inline footnotes to normal. A new definition asks for the second case only
// (buildDefinitionAppend has its own check for the first, since it can go in
// under text the popup keeps whole).
//
// Each of them used to decide this for itself, and several left the second
// case out, so a cut could take a footnote out of the note that no paste would
// put back (review of 2026-12-24, pin
// bug-long-definition-swallows-next-when-packed).

/** The first and the last line of a definition. */
interface LineRange {
    start: number;
    end: number;
}

/**
 * How far into a definition Obsidian looks for what ends it: 1,024
 * characters, counted from the start of its label line (remark-footnotes'
 * maxSlice; docs/obsidian-reading-rules.md E4, live 2026-10-03).
 */
const DefinitionLookahead = 1024;

/**
 * Whether a label written on the line right under `lines[from..to]`, the
 * definition whose label is on line `from`, would end past that look-ahead,
 * when the label ends at column `labelEnd` of its own line. Obsidian then
 * reads the label as more of the definition above it, not as a new
 * definition, so a rule that writes a label there puts a blank line in
 * front of it: a blank line ends a definition at any length. A footnote of
 * about 170 words is enough (hunt 2026-10-08, cycle 6, cluster Z8, pin
 * bug-press-after-long-footnote-refused).
 */
export function labelOutrunsLookahead(lines: readonly string[], from: number, to: number, labelEnd: number): boolean {
    let at = 0;
    for (let line = from; line <= to; line++) at += lines[line].length + 1;
    return at + labelEnd > DefinitionLookahead;
}

/**
 * Whether `block` ends in a lazy continuation: a last line, after its
 * label line, that carries on the footnote's text without being indented.
 * A label right under such a line reads as more of that text, not as a
 * definition, so a rule that puts another definition after this one puts
 * a blank line between them (Kimi hunt cycle 3, 2026-09-16, for
 * move-to-bottom; hunt 2026-10-02, round 2, cluster P5, for reindex, pin
 * bug-lint-reindex-lazy-tail-not-idempotent).
 */
function endsInLazyLine(reading: NoteReading, lines: readonly string[], block: LineRange): boolean {
    const last = lines[block.end];
    return block.end > block.start && !reading.protectedLines[block.end] && !/^(?: {4}|\t)/.test(last) && last.trim() !== "";
}

/**
 * Whether the definition on the lines `block` of `lines` needs a blank line
 * under it, for a label that ends at column `labelEnd` of its own line to
 * read as a definition right below. `reading` is the reading of `lines`.
 */
export function needsBlankLineUnder(lines: readonly string[], block: LineRange, labelEnd: number, reading: NoteReading): boolean {
    return labelOutrunsLookahead(lines, block.start, block.end, labelEnd) || endsInLazyLine(reading, lines, block);
}

/**
 * The definitions `blocks` (each one its lines, the label's line first) one
 * under the other, and the line each one's label lands on, counted from the
 * first line of the result.
 */
export function packedDefinitions(blocks: readonly (readonly string[])[]): { lines: string[]; labelLines: number[] } {
    const lines: string[] = [];
    const labelLines: number[] = [];
    blocks.forEach((block, i) => {
        labelLines.push(lines.length);
        lines.push(...block);
        if (i === blocks.length - 1) return;
        const labelEnd = definitionLabelIn(blocks[i + 1][0])?.labelEnd ?? 0;
        const whole = { start: 0, end: block.length - 1 };
        // only a definition of several lines can end in a lazy one, so a
        // definition of one line is not read at all
        if (labelOutrunsLookahead(block, 0, whole.end, labelEnd) || (whole.end > 0 && endsInLazyLine(readNote([...block]), block, whole))) lines.push("");
    });
    return { lines, labelLines };
}
