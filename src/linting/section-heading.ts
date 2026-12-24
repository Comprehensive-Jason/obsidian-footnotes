import { type NoteReading, readNote } from "../parsing/note-reading";

/** A line without the spaces and tabs at its end. */
function withoutTrailingWhitespace(line: string): string {
    return line.replace(/[ \t]+$/, "");
}

/**
 * Where the section heading ends in the note, as the index of its last line,
 * or -1 when the note does not have it. `heading` is the setting's text, which
 * may run over several lines, such as "---\n## Footnotes", and `reading` is
 * the reading of `lines`. The first copy in the note counts.
 *
 * Spaces and tabs at the end of a line do not count, on the note's line or in
 * the setting. They are invisible in the editor, and "# Footnotes " used to get
 * a second "# Footnotes" under it (Jason's ruling, 2026-11-05; pin
 * spec-lint-section-heading-line-variants).
 *
 * The heading's text inside a code block, a comment, or the note's properties
 * is not the heading: gathering the definitions there would hide them (pin
 * bug-commented-section-heading-anchors-append). But the heading can be code,
 * HTML, or a comment itself, such as "<hr>" or a "%%" comment over several
 * lines. So a line that is hidden this way still counts when the heading's own
 * line is hidden too, as long as what hides it does not start above the
 * heading or run on under it. Before, no hidden line ever counted, so the plugin never found an
 * HTML heading it had written itself, and every lint wrote more copies (review
 * of 2026-12-24, pin bug-html-section-heading-multiplies).
 *
 * This is the one way the plugin finds the heading. Creating a footnote, the
 * move to the bottom, and removing an empty heading all ask here, because if
 * they disagreed, running the lint again would keep changing the note.
 */
export function findSectionHeadingEnd(lines: readonly string[], reading: NoteReading, heading: string): number {
    const headingLines = heading.split("\n").map(withoutTrailingWhitespace);
    // The heading is read on its own, under a blank line as the plugin writes
    // it, so that a "---" on its first line is not taken for the start of a
    // note's properties.
    const own = readNote(["", ...headingLines]);
    const hiddenItself = headingLines.map((_, k) => own.protectedLines[k + 1] || own.commentLines[k + 1]);
    const noteLines = lines.map(withoutTrailingWhitespace);
    const isHeadingAt = (at: number): boolean => {
        if (!headingLines.every((headingLine, k) => noteLines[at + k] === headingLine)) return false;
        const hidden = headingLines.map((_, k) => reading.protectedLines[at + k] || reading.commentLines[at + k]);
        if (!hidden.every((is, k) => !is || hiddenItself[k])) return false;
        // Text right under "<h2>Notes</h2>" belongs to the same HTML block,
        // which runs on to the next blank line, so a definition written there
        // would be hidden.
        const under = at + headingLines.length;
        return !(hidden[0] && hiddenFromAbove(reading, at)) && !(hidden[hidden.length - 1] && hiddenFromAbove(reading, under));
    };
    for (let at = 0; at + headingLines.length <= lines.length; at++) {
        if (isHeadingAt(at)) return at + headingLines.length - 1;
    }
    return -1;
}

/** Whether something that starts on a line above `line` (a code block, HTML, a comment) hides it. */
function hiddenFromAbove(reading: NoteReading, line: number): boolean {
    if (reading.commentLines[line]) return !reading.comments.some((comment) => comment.block && comment.startLine === line);
    return reading.regionOpenAt(line);
}
