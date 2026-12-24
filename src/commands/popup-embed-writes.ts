import type { TFile, Vault } from "obsidian";

import type { MarkdownEmbed } from "../editor/obsidian-internals";
import { normalizeEol, restoreEol } from "../parsing/line-edits";
import { readNote } from "../parsing/note-reading";

/**
 * How the popup's text gets into its note. The popup is an "embed": a small
 * copy of Obsidian's editor that shows one footnote's definition. The embed
 * keeps its own copy of the note, read when the popup opened, and joins the
 * popup's text into it: the text before the definition, the popup's text,
 * and the text after. Writing that whole join back wipes anything that
 * changed in the note meanwhile, so the plugin only ever takes the popup's
 * own part of the join and puts it into the note as the note reads now.
 */

/** The popup's text as the embed joins it into the note, and the start of the label line it goes after ("[^1]: ", or "> [^1]: " inside a quote). */
export interface PopupPiece {
    section: string;
    label: string;
}

/**
 * The popup's part of `joined`, the whole note as the embed joined it, given
 * the text the embed puts before it and after it. Null when the join does
 * not have that shape, so the caller can leave the writing to Obsidian.
 */
export function popupPiece(joined: string, before: string, after: string): PopupPiece | null {
    if (joined.length < before.length + after.length || !joined.startsWith(before) || !joined.endsWith(after)) return null;
    return {
        section: joined.slice(before.length, joined.length - after.length),
        // `before` ends with the label line's start, which is where the section starts
        label: before.slice(before.lastIndexOf("\n") + 1),
    };
}

/**
 * Where the text of footnote `name`'s definition sits in `text`, the note
 * as it reads now: from just after `label`, the start of the label line as
 * the popup's embed knew it ("[^1]: ", or "> [^1]: " inside a quote), to
 * the end of the definition's last line. Null when the note no longer has
 * that definition, or its label line no longer starts that way.
 *
 * The definition comes from the note reading, as every other part of the
 * plugin reads one: a fenced or commented copy of the label is not a
 * definition, a quoted definition counts with its quoted continuation, and
 * of two definitions of one name the last wins, the one Obsidian renders. The save-back used to bound the section
 * by matching the text the embed had seen after it, and by searching for
 * the label as a plain string, so a line appended right under a last-line
 * definition was wiped, and a fenced copy of the label or a quoted
 * definition made it give up and leave the embed's stale whole-file save
 * to wipe the user's typing (hunt 2026-10-02, pin
 * bug-popup-save-back-wipes-main-editor-edits).
 */
function definitionSection(text: string, name: string, label: string): { start: number; end: number } | null {
    const lines = text.split("\n");
    const folded = name.toLowerCase();
    const block = readNote(lines)
        .definitions.filter((candidate) => candidate.name.toLowerCase() === folded)
        .at(-1);
    if (!block || !lines[block.start].startsWith(label)) return null;
    // the offset where line `n` starts: every line above it plus its line break
    const lineStart = (n: number) => lines.slice(0, n).reduce((sum, line) => sum + line.length + 1, 0);
    return { start: lineStart(block.start) + label.length, end: lineStart(block.end) + lines[block.end].length };
}

/** `current`, the note as it reads now, with `piece` as the text of footnote `name`'s definition; null when the definition is no longer there. */
export function withPopupPiece(current: string, name: string, piece: PopupPiece): string | null {
    const bounds = definitionSection(current, name, piece.label);
    return bounds && current.slice(0, bounds.start) + piece.section + current.slice(bounds.end);
}

/** The note as written to disk, and the text in it before and after the popup's part. */
interface WrittenNote {
    note: string;
    before: string;
    after: string;
}

/**
 * Put `piece` into footnote `name`'s definition in `file` on disk, as the
 * file reads at that moment. The file keeps its Windows line endings if it
 * has them, and is left as it is when the definition is gone, which gives
 * back null.
 */
export async function writePopupPieceToDisk(vault: Vault, file: TFile, name: string, piece: PopupPiece): Promise<WrittenNote | null> {
    let written: WrittenNote | null = null;
    await vault.process(file, (onDisk) => {
        const { text: current, eol } = normalizeEol(onDisk);
        const bounds = definitionSection(current, name, piece.label);
        if (bounds === null) return onDisk;
        const before = restoreEol(current.slice(0, bounds.start), eol);
        const after = restoreEol(current.slice(bounds.end), eol);
        written = { note: restoreEol(current.slice(0, bounds.start) + piece.section + current.slice(bounds.end), eol), before, after };
        return written.note;
    });
    return written;
}

/**
 * Give the popup's embed a disk write of its own, so that every write the
 * embed starts puts only the popup's text into the note as the note reads
 * then.
 *
 * Obsidian's embed writes the file on its own: two seconds after the last
 * keystroke in the popup, as it unloads, and, from Obsidian 1.16 on, the
 * moment its editor loses the keyboard, which happens as soon as the quick
 * switcher or the command palette opens or another app takes the focus.
 * Each time it writes the whole note as it last read it. It stops
 * rereading the note once there is typing in the popup it has not written
 * yet, so a line that a sync tool or another plugin added in the meantime
 * was wiped. On 1.16 that took a fraction of a second (the live check
 * "going to another note with the popup open keeps what a sync tool added
 * to the popup's note", red on 1.16.2 only), on 1.15 two seconds (known
 * since 2026-12-18). All of those writes go through the embed's writeData,
 * which is replaced here (read in Obsidian 1.15.1 and 1.16.2's own code,
 * 2026-12-24). An embed without writeData, or a join of an unexpected
 * shape, is left to Obsidian.
 *
 * After such a write the embed is given the note as written, as its own
 * copy. Otherwise it saw a note that differs from its copy and read it
 * again, which put the popup's caret back at the start, so the next words
 * typed landed in front of the old ones (the live check "the popup's own
 * save two seconds after typing keeps what a sync tool added, and typing
 * goes on where it was", 2026-12-24).
 */
export function confineEmbedWrites(embed: MarkdownEmbed, vault: Vault, name: string): void {
    if (typeof embed.writeData !== "function") return;
    const original = embed.writeData.bind(embed);
    embed.writeData = async (file, joined, previous) => {
        const { before, after } = embed;
        const piece =
            typeof before === "string" && typeof after === "string" && (embed.heading ?? "") === ""
                ? popupPiece(joined, before, after)
                : null;
        if (piece === null) return original(file, joined, previous);
        // a note deleted meanwhile is not brought back
        if (vault.getAbstractFileByPath(file.path) !== file) return;
        const written = await writePopupPieceToDisk(vault, file, name, piece);
        if (written === null) return;
        embed.before = written.before;
        embed.after = written.after;
        embed.data = written.note;
        embed.lastSavedData = written.note;
    };
}
