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

/** Where the popup's text goes in the note. */
interface PopupPlace {
    /**
     * The start of the label line the text goes after: "[^1]: ", or
     * "> [^1]: " inside a quote. It runs on into the next line when the
     * footnote's text starts there.
     */
    label: string;
    /**
     * The popup's text as the popup last wrote it into the note. It can end
     * in empty lines, which are no part of a definition. When it still
     * stands there whole, all of it is the popup's; the next save would
     * otherwise put its own empty lines in front of the last save's.
     */
    saved?: string;
}

/** The popup's text as the embed joins it into the note, and where it goes. */
export interface PopupPiece extends PopupPlace {
    section: string;
}

/** The label line's start at the end of `before`, the note's text up to the popup's text (see PopupPlace). */
function labelAtEnd(before: string): string {
    const text = normalizeEol(before).text;
    return text.slice(text.trimEnd().lastIndexOf("\n") + 1);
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
        label: labelAtEnd(before),
    };
}

/**
 * Where the text of footnote `name`'s definition sits in `text`, the note
 * as it reads now: from just after the label, the start of the label line
 * as the popup's embed knew it, to the end of the definition's last line,
 * or of what the popup last saved there (see PopupPlace). Null when the note no longer has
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
function definitionSection(text: string, name: string, { label, saved = "" }: PopupPlace): { start: number; end: number } | null {
    const lines = text.split("\n");
    const folded = name.toLowerCase();
    const block = readNote(lines)
        .definitions.filter((candidate) => candidate.name.toLowerCase() === folded)
        .at(-1);
    if (!block) return null;
    // the offset where line `n` starts: every line above it plus its line break
    const lineStart = (n: number) => lines.slice(0, n).reduce((sum, line) => sum + line.length + 1, 0);
    if (!text.startsWith(label, lineStart(block.start))) return null;
    const start = lineStart(block.start) + label.length;
    const end = lineStart(block.end) + lines[block.end].length;
    const savedEnd = start + saved.length;
    const savedStands = text.startsWith(saved, start) && (savedEnd === text.length || text[savedEnd] === "\n");
    return { start, end: savedStands ? Math.max(end, savedEnd) : end };
}

/** `current`, the note as it reads now, with `piece` as the text of footnote `name`'s definition; null when the definition is no longer there. */
export function withPopupPiece(current: string, name: string, piece: PopupPiece): string | null {
    const bounds = definitionSection(current, name, piece);
    return bounds && current.slice(0, bounds.start) + piece.section + current.slice(bounds.end);
}

/** The text of `note` before and after the popup's part, with the note's own line endings; null when the footnote is not there. */
function aroundPiece(note: string, name: string, place: PopupPlace): { before: string; after: string; eol: "\n" | "\r\n" } | null {
    const { text, eol } = normalizeEol(note);
    const bounds = definitionSection(text, name, place);
    return bounds && { before: restoreEol(text.slice(0, bounds.start), eol), after: restoreEol(text.slice(bounds.end), eol), eol };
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
 *
 * `known` is the note as the embed last knew it, with the embed's own join.
 * When the file still reads that way, the join goes in as it is, unless the
 * file has Windows line endings: Obsidian's join gives the popup's lines
 * plain ones.
 */
export async function writePopupPieceToDisk(
    vault: Vault,
    file: TFile,
    name: string,
    piece: PopupPiece,
    known?: { note: string; joined: string; before: string; after: string },
): Promise<WrittenNote | null> {
    let written: WrittenNote | null = null;
    await vault.process(file, (onDisk) => {
        if (known && onDisk === known.note && !onDisk.includes("\r\n")) {
            written = { note: known.joined, before: known.before, after: known.after };
            return written.note;
        }
        const around = aroundPiece(onDisk, name, piece);
        if (around === null) return onDisk;
        const { before, after, eol } = around;
        // an embed on a file with Windows line endings can hold them already
        const section = restoreEol(normalizeEol(piece.section).text, eol);
        written = { note: before + section + after, before, after };
        return written.note;
    });
    return written;
}

/** What confineEmbedWrites hands back to the popup. */
export interface ConfinedEmbed {
    /** The popup's text as the embed's own save last put it into the file; "" before the first save. */
    savedSection(): string;
    /** Obsidian has read the file again, and it now holds `onDisk`. */
    fileChanged(onDisk: string): void;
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
 * While the file still reads as the embed last knew it, the embed's own
 * join is right and goes in as it is.
 *
 * After such a write the embed is given the note as written, as its own
 * copy. Otherwise it saw a note that differs from its copy and read it
 * again, which put the popup's caret back at the start, so the next words
 * typed landed in front of the old ones (the live check "the popup's own
 * save two seconds after typing keeps what a sync tool added, and typing
 * goes on where it was", 2026-12-24).
 */
export function confineEmbedWrites(embed: MarkdownEmbed, vault: Vault, name: string): ConfinedEmbed {
    let saved = "";
    // true while the file does not have the popup's footnote
    let footnoteGone = false;
    if (typeof embed.writeData === "function") {
        const original = embed.writeData.bind(embed);
        embed.writeData = async (file, joined, previous) => {
            const { before, after } = embed;
            const piece =
                typeof before === "string" && typeof after === "string" && (embed.heading ?? "") === ""
                    ? popupPiece(joined, before, after)
                    : null;
            if (piece === null || typeof before !== "string" || typeof after !== "string") return original(file, joined, previous);
            // a note deleted meanwhile is not brought back
            if (vault.getAbstractFileByPath(file.path) !== file) return;
            let written: WrittenNote | null;
            try {
                written = await writePopupPieceToDisk(vault, file, name, { ...piece, saved }, { note: previous, joined, before, after });
            } catch (error) {
                // nothing was written: the text still counts as unsaved, so
                // the next save or the popup's closing tries again
                embed.lastSavedData = previous;
                embed.dirty = true;
                throw error;
            }
            if (written === null) return;
            saved = piece.section;
            embed.before = written.before;
            embed.after = written.after;
            embed.data = written.note;
            embed.lastSavedData = written.note;
        };
    }
    return {
        savedSection: () => saved,
        // While the popup holds unsaved typing, the embed passes over a
        // change to the file from outside. Every key typed in it then put
        // the old note back into the main editor, which saves what it shows
        // when its tab goes to another note. So the embed gets the text
        // around the footnote as the file has it now, and its join, with no
        // write, gives the main editor the two together. Without unsaved
        // typing the embed reads the file again by itself.
        //
        // While the file does not have the footnote, the embed is told so,
        // and then neither saves nor touches the main editor.
        fileChanged(onDisk) {
            if (!embed.dirty && !footnoteGone) return;
            // the popup's own save, or nothing new
            if (!footnoteGone && (onDisk === embed.data || onDisk === embed.lastSavedData)) return;
            if (typeof embed.before !== "string") return;
            const around = aroundPiece(onDisk, name, { label: labelAtEnd(embed.before), saved });
            footnoteGone = around === null;
            embed.subpathNotFound = footnoteGone;
            if (around === null) return;
            embed.before = around.before;
            embed.after = around.after;
            const text = embed.editMode?.editor?.getValue?.();
            if (embed.dirty && typeof text === "string") void embed.save?.(text, false);
        },
    };
}
