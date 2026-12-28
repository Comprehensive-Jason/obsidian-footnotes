import type { TFile, Vault } from "obsidian";

import type { MarkdownEmbed, ReloadingView } from "../editor/obsidian-internals";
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

/** The popup's text as the embed joins it into the note, and what is known about its place there. */
export interface PopupPiece {
    section: string;
    /**
     * The start of the label line the text goes after: "[^1]: ", or
     * "> [^1]: " inside a quote. It runs on into the next line when the
     * footnote's text starts there.
     */
    label: string;
    /** The popup's part of the file as the embed last read or wrote it (see confineEmbedWrites). */
    inFile?: string;
}

/** The label line's start at the end of `before`, the note's text up to the popup's text (see PopupPiece). */
function labelAtEnd(before: string): string {
    const text = normalizeEol(before).text;
    return text.slice(text.trimEnd().lastIndexOf("\n") + 1);
}

/** What stands in `note` between `before` at its start and `after` at its end; null when the note does not read that way. */
function between(note: unknown, before: unknown, after: unknown): string | null {
    if (typeof note !== "string" || typeof before !== "string" || typeof after !== "string") return null;
    if (note.length < before.length + after.length || !note.startsWith(before) || !note.endsWith(after)) return null;
    return note.slice(before.length, note.length - after.length);
}

/**
 * The popup's part of `joined`, the whole note as the embed joined it, given
 * the text the embed puts before it and after it. Null when the join does
 * not have that shape, so the caller can leave the writing to Obsidian.
 */
function popupPiece(joined: string, before: string, after: string): PopupPiece | null {
    const section = between(joined, before, after);
    // `before` ends with the label line's start, which is where the section starts
    return section === null ? null : { section, label: labelAtEnd(before) };
}

/** The popup's part of the file as `embed` last read or wrote it; "" when that can't be told. */
function pieceInFile(embed: MarkdownEmbed): string {
    return between(embed.lastSavedData, embed.before, embed.after) ?? "";
}

/** `text`, what the popup's editor holds, as the embed joins it into the note: every line after the first indented, so all of it stays the footnote's own. */
function indented(embed: MarkdownEmbed, text: string): string {
    return text.replace(/\n/g, `\n${embed.indent ?? ""}`);
}

/** `text`, what the popup's editor holds, as the piece to put into the note; null when `embed` does not have the shape this relies on. */
export function pieceOf(embed: MarkdownEmbed, text: string): PopupPiece | null {
    if (typeof embed.before !== "string" || typeof embed.after !== "string" || (embed.heading ?? "") !== "") return null;
    return { section: indented(embed, text), label: labelAtEnd(embed.before), inFile: pieceInFile(embed) };
}

/**
 * Where the text of footnote `name`'s definition sits in `text`, the note
 * as it reads now: from just after its label to the end of the definition's
 * last line. Null when the note no longer has that definition.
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
 *
 * The label is found by its name, in capitals or not, and the space after
 * it is taken as the note has it now, the way Obsidian's embed takes it (all
 * of it, line breaks too). The label line used to have to start just as the
 * embed first saw it, so when a formatter had taken the space after an empty
 * footnote's label, the footnote counted as deleted and the popup's text was
 * dropped.
 *
 * What the popup itself wrote there can run on past the definition: empty
 * lines at its end are no part of a definition, and a quote ends at a line
 * without its ">". So when one of `written`, the popup's own texts, still
 * stands there whole, all of it is the popup's. Otherwise the next save put
 * its lines in front of the ones already there, which then stood twice.
 */
function definitionSection(text: string, name: string, written: readonly string[]): { start: number; end: number } | null {
    const lines = text.split("\n");
    const folded = name.toLowerCase();
    const block = readNote(lines)
        .definitions.filter((candidate) => candidate.name.toLowerCase() === folded)
        .at(-1);
    if (!block) return null;
    // the offset where line `n` starts: every line above it plus its line break
    const lineStart = (n: number) => lines.slice(0, n).reduce((sum, line) => sum + line.length + 1, 0);
    const parsedEnd = lineStart(block.end) + lines[block.end].length;
    const labelEnd = lineStart(block.start) + block.labelEnd;
    const start = parsedEnd - text.slice(labelEnd, parsedEnd).trimStart().length;
    let end = parsedEnd;
    for (const own of written) {
        const ownEnd = start + own.length;
        if (ownEnd > end && text.startsWith(own, start) && (ownEnd === text.length || text[ownEnd] === "\n")) end = ownEnd;
    }
    return { start, end };
}

/** The text of `note` before and after the popup's part, with the note's own line endings; null when the footnote is not there. */
function aroundPiece(note: string, name: string, piece: PopupPiece): { before: string; after: string; eol: "\n" | "\r\n" } | null {
    const { text, eol } = normalizeEol(note);
    const bounds = definitionSection(text, name, [normalizeEol(piece.section).text, normalizeEol(piece.inFile ?? "").text]);
    if (bounds === null) return null;
    let before = text.slice(0, bounds.start);
    // the space after the label, put back if something took it
    if (before.endsWith(":") && !piece.label.endsWith(":")) before += " ";
    return { before: restoreEol(before, eol), after: restoreEol(text.slice(bounds.end), eol), eol };
}

/** The note as written to disk, and the text in it before and after the popup's part. */
interface WrittenNote {
    note: string;
    before: string;
    after: string;
}

/** `current`, the note as it reads now, with `piece` as the text of footnote `name`'s definition; null when the definition is no longer there. */
function joinPiece(current: string, name: string, piece: PopupPiece): WrittenNote | null {
    const around = aroundPiece(current, name, piece);
    if (around === null) return null;
    const { before, after, eol } = around;
    return { note: before + restoreEol(normalizeEol(piece.section).text, eol) + after, before, after };
}

/** joinPiece's note alone, for the main editor's text. */
export function withPopupPiece(current: string, name: string, piece: PopupPiece): string | null {
    return joinPiece(current, name, piece)?.note ?? null;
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
 *
 * `beforeWrite` runs just before the changed note goes to the file, with
 * the file's text before and after the change.
 */
export async function writePopupPieceToDisk(
    vault: Vault,
    file: TFile,
    name: string,
    piece: PopupPiece,
    known?: { note: string; joined: WrittenNote },
    beforeWrite: (onDisk: string, note: string) => void = () => {},
): Promise<WrittenNote | null> {
    let written: WrittenNote | null = null;
    await vault.process(file, (onDisk) => {
        written = known && onDisk === known.note && !onDisk.includes("\r\n") ? known.joined : joinPiece(onDisk, name, piece);
        if (written !== null) beforeWrite(onDisk, written.note);
        return written?.note ?? onDisk;
    });
    return written;
}

/** Whether `shown`, the main editor's text, has `piece` in it, as whole lines from the label's line on. */
function holdsPiece(shown: string, piece: PopupPiece): boolean {
    const lines = piece.label + normalizeEol(piece.section).text;
    return `\n${normalizeEol(shown).text}\n`.includes(`\n${lines}\n`);
}

/** How long after the popup's write its tab may take to read the file. */
const ReadWithinMs = 2000;

/** A note's tab that is about to read what a popup wrote. */
interface WatchedTab {
    /** the files written for the tab that it has not read yet, oldest first */
    files: string[];
    /** the tab, or null once it shows another note than the popup's */
    mainView: () => ReloadingView | null;
    timer: number;
    end: () => void;
}

/** One entry per tab, for two seconds after a write. A second popup opened right after the first shares it. */
const watchedTabs = new Map<ReloadingView, WatchedTab>();

/** Give every tab its own setData back: the plugin is being turned off. */
export function stopWatchingTabs(): void {
    for (const tab of watchedTabs.values()) tab.end();
}

/**
 * Watch the tab read its file, until `end` is called. Obsidian sets
 * `lastSavedData` to what it read and shows the note with setData in one go,
 * so a setData in the same moment as one of `files` is the merge. The
 * plugin sees every read this way, also one that needs no setData because
 * the tab shows that text already.
 *
 * Null, with the tab left as it was, when the two are not the plain
 * properties Obsidian makes them: another plugin is at them, or this
 * plugin's run from before a reload, which clears up after itself.
 */
function watchTab(view: ReloadingView, mainView: () => ReloadingView | null, original: (data: string, clear: boolean) => void): WatchedTab | null {
    const property = Object.getOwnPropertyDescriptor(view, "lastSavedData");
    if (!property?.configurable || !property.writable) return null;
    const ownBefore = Object.prototype.hasOwnProperty.call(view, "setData");
    let lastSavedData = view.lastSavedData;
    // true from the tab reading the popup's own write to the end of that moment
    let readsOwnWrite = false;
    const get = () => lastSavedData;

    const watching = (data: string, clear: boolean) => {
        // Obsidian merges only when the tab has unsaved typing. Without it, the file is the right thing to show.
        const merge = readsOwnWrite && !clear && view.dirty === true;
        original.call(view, merge ? view.getViewData() : data, clear);
    };
    const tab: WatchedTab = {
        files: [],
        mainView,
        timer: 0,
        end: () => {
            window.clearTimeout(tab.timer);
            watchedTabs.delete(view);
            tab.files.length = 0;
            // another plugin may have put its own on top of either, which has to stay
            if (Object.getOwnPropertyDescriptor(view, "lastSavedData")?.get === get) {
                Object.defineProperty(view, "lastSavedData", { ...property, value: lastSavedData });
            }
            if (view.setData !== watching) return;
            if (ownBefore) view.setData = original;
            else delete view.setData;
        },
    };

    // setData goes first: it is the one that can fail, and then nothing has changed
    try {
        view.setData = watching;
    } catch {
        return null;
    }
    Object.defineProperty(view, "lastSavedData", {
        configurable: true,
        enumerable: property.enumerable,
        get,
        set: (read: string | null | undefined) => {
            if (read === lastSavedData) return;
            lastSavedData = read;
            const at = typeof read === "string" && tab.mainView() === view ? tab.files.indexOf(read) : -1;
            // a file from somebody else: the ones written before it no longer tell what changed
            tab.files.splice(0, at === -1 ? tab.files.length : at + 1);
            readsOwnWrite = at !== -1;
            void Promise.resolve().then(() => {
                readsOwnWrite = false;
            });
        },
    });
    watchedTabs.set(view, tab);
    return tab;
}

/**
 * Keep Obsidian from merging the popup's own write into the note, where the
 * popup's text already is. Called just before such a write, which turns
 * `onDisk` into `note`; gives back what to call when the write fails.
 *
 * Obsidian 1.16 saves the popup as it loses the focus, and the note's tab
 * then reads the changed file. When the user has typed something in the note
 * by then, Obsidian merges: it compares the note as the tab last read it,
 * the main editor, and the file, and puts in what is new on either side. The
 * popup's text is new on both, since the main editor shows it while it is
 * typed, so it went in twice: "the definitionthe definition" (the smoke test
 * "typing right after the popup closes", 2026-12-27).
 *
 * So the plugin notes each write that changes nothing but the popup's text:
 * the file was just what the tab last read, and the main editor shows the
 * text already. The file must also be the popup's own copy of the note. The
 * popup shows that copy in the main editor, and a paragraph that a sync tool
 * had added since would be missing there. When the tab then reads exactly that file, there is nothing
 * in it for the main editor, which stays as it is instead of getting the
 * merge. Any other file, one that a sync tool changed as well for example,
 * is merged as Obsidian does it.
 *
 * Obsidian calls setData for typing too: each edit goes to every tab with
 * the note, the one typed in included. Such a call goes through as it is
 * (watchTab tells the two apart).
 *
 * Earlier versions changed what the tab remembers of its file, or looked for
 * the footnote in the merged note. Review found ways for each to lose text
 * (pull request 86).
 */
function beforeOwnWrite(mainView: () => ReloadingView | null, piece: PopupPiece, onDisk: string, note: string): () => void {
    const view = mainView();
    if (typeof view?.setData !== "function") return () => {};
    const watched = watchedTabs.get(view);
    const hasRead = view.lastSavedData === onDisk;
    // a second write may come before the tab has read the first
    const willRead = watched?.files.at(-1) === onDisk;
    if (!(hasRead || willRead) || !holdsPiece(view.getViewData(), piece)) return () => {};
    const tab = watched ?? watchTab(view, mainView, view.setData);
    if (tab === null) return () => {};
    tab.mainView = mainView;
    // what was written before the file the tab has read is behind it
    if (hasRead) tab.files.length = 0;
    tab.files.push(note);
    window.clearTimeout(tab.timer);
    tab.timer = window.setTimeout(tab.end, ReadWithinMs);
    return () => {
        if (tab.files.at(-1) === note) tab.files.pop();
    };
}

/**
 * Where a caret at `offset` in `before` belongs in `after`: its place is
 * known when all the text in front of it is still there, or all the text
 * behind it, which is always so for a caret at the end. In any other case
 * it goes to the start, as Obsidian has it. Working out a place from the
 * parts that changed put the next words in the middle of others (review of
 * pull request 88).
 */
function carriedOffset(before: string, after: string, offset: number): number {
    const behind = before.slice(offset);
    let carried = 0;
    if (after.startsWith(before.slice(0, offset))) carried = offset;
    else if (after.endsWith(behind)) carried = after.length - behind.length;
    // past the whole of a character of several parts, such as a flag or a thumb that got a skin tone
    const character = new Intl.Segmenter().segment(after).containing(carried);
    return character && character.index < carried ? character.index + character.segment.length : carried;
}

/** What the popup's editor shows and where its caret is, or null when that can't be told: reading it must never keep new text out of the popup. */
function editorNow(embed: MarkdownEmbed) {
    try {
        const editor = embed.editMode?.editor;
        const shown = editor?.getValue?.();
        const at = editor?.getCursor?.();
        const caret = at && editor?.posToOffset?.(at);
        return editor && shown !== undefined && caret !== undefined ? { editor, shown, caret } : null;
    } catch {
        return null;
    }
}

/**
 * Whether the file still holds all of `shown`, the text in the popup's
 * editor, now that `embed` has read the file again and takes only `read` for
 * the footnote's text.
 *
 * Obsidian ends a footnote at its last line with words. An empty last line,
 * which Enter leaves in the popup, goes with the text after the footnote
 * (Em() in Obsidian 1.16.2's own code, 2026-12-27). So when `read` is only
 * the start of `shown`, the rest may stand in the file right behind it. It
 * counts only when it stands there to the letter, up to the end of a line:
 * then nobody changed it. The embed then gets it back as the popup's part,
 * because the next save would otherwise write it a second time.
 */
function fileHoldsShown(embed: MarkdownEmbed, shown: string, read: string): boolean {
    if (shown === read) return true;
    try {
        const { after, indent } = embed;
        // without the indentation, the blank line under any footnote would count as the popup's
        if (typeof after !== "string" || !indent || !shown.startsWith(read)) return false;
        const rest = restoreEol(indented(embed, shown.slice(read.length)), after.startsWith("\r\n") ? "\r\n" : "\n");
        if (!after.startsWith(rest) || !/^(\r?\n|$)/.test(after.slice(rest.length))) return false;
        embed.after = after.slice(rest.length);
        return true;
    } catch {
        // private API: the new text goes into the popup as Obsidian has it
        return false;
    }
}

/** What confineEmbedWrites hands back to the popup. */
export interface ConfinedEmbed {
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
 * One rule holds all of this together: the embed's `before` and `after` are
 * the text around the footnote in the very note that `lastSavedData` holds,
 * the last one read from the file or written to it. What stands between them
 * there is the popup's part of the file.
 *
 * `isOpen` says whether the popup is still open, and `mainView` gives the
 * tab the popup belongs to, or null once that tab shows another note.
 *
 * After such a write the embed is given the note as written, as its own
 * copy. Otherwise it saw a note that differs from its copy and read it
 * again, which put the popup's caret back at the start, so the next words
 * typed landed in front of the old ones (the live check "the popup's own
 * save two seconds after typing keeps what a sync tool added, and typing
 * goes on where it was", 2026-12-24).
 */
export function confineEmbedWrites(
    embed: MarkdownEmbed,
    vault: Vault,
    name: string,
    isOpen: () => boolean = () => true,
    mainView: () => ReloadingView | null = () => null,
): ConfinedEmbed {
    if (typeof embed.writeData === "function") {
        const original = embed.writeData.bind(embed);
        embed.writeData = async (file, joined, previous) => {
            const { before, after } = embed;
            const piece = typeof before === "string" && typeof after === "string" && (embed.heading ?? "") === "" ? popupPiece(joined, before, after) : null;
            if (piece === null || typeof before !== "string" || typeof after !== "string") return original(file, joined, previous);
            // a note deleted meanwhile is not brought back
            if (vault.getAbstractFileByPath(file.path) !== file) return;
            const inFile = between(previous, before, after);
            const known = inFile === null ? undefined : { note: previous, joined: { note: joined, before, after } };
            // Nothing was written: the text still counts as unsaved, so the
            // next save or the popup's closing tries again.
            const unsaved = () => {
                if (embed.lastSavedData === joined) embed.lastSavedData = previous;
                embed.dirty = true;
            };
            const own = { ...piece, inFile: inFile ?? "" };
            let written: WrittenNote | null;
            let writeFailed = () => {};
            try {
                written = await writePopupPieceToDisk(vault, file, name, own, known, (onDisk, note) => {
                    if (onDisk === previous) writeFailed = beforeOwnWrite(mainView, own, onDisk, note);
                });
            } catch (error) {
                writeFailed();
                unsaved();
                throw error;
            }
            // The footnote is not in the file. That may be for a moment only,
            // while a sync tool writes the file in two steps.
            if (written === null) {
                unsaved();
                return;
            }
            // Obsidian sets lastSavedData to the join before it calls this.
            // When it holds something else by now, the embed or fileChanged
            // read the file again during the write and knows it better.
            if (embed.lastSavedData !== joined) return;
            // what was typed during the write stays in the embed's copy, or
            // the save that waits for this one would find nothing to write
            const typedMeanwhile = embed.data !== joined;
            embed.before = written.before;
            embed.after = written.after;
            embed.lastSavedData = written.note;
            embed.data = typedMeanwhile ? written.before + indented(embed, embed.text ?? "") + written.after : written.note;
            // When the file held an outside change that Obsidian had not
            // noticed, the main editor still shows the note without it, and
            // would save that if its tab went to another note now. Once the
            // popup is closed the user may be typing there, so then it is
            // left alone.
            if (isOpen() && normalizeEol(written.note).text !== normalizeEol(joined).text) {
                const dirty = embed.dirty;
                void embed.save?.(embed.text ?? "", false);
                embed.dirty = dirty;
            }
        };
    }
    // When the note changes from outside and nothing in the popup is unsaved,
    // the embed reads the note again and starts its editor afresh. That put
    // the caret at the start, so the next words typed landed in front of the
    // old ones (2026-12-27, pin bug-popup-reread-moves-caret). Now an editor
    // whose text the file still holds is left as it is, with the empty last
    // line that the embed leaves out (fileHoldsShown). When the text itself
    // changed, the editor still starts afresh, because undo would otherwise
    // bring the old text back over the change from outside, and the caret is
    // put back where it was.
    if (typeof embed.set === "function") {
        const set = embed.set.bind(embed);
        embed.set = (text, afresh) => {
            // the editor holds plain line breaks, whatever the note has
            const next = normalizeEol(text).text;
            const was = afresh ? editorNow(embed) : null;
            if (was !== null && fileHoldsShown(embed, was.shown, next)) {
                set(was.shown, false);
                return;
            }
            set(text, afresh);
            if (was === null) return;
            try {
                const at = was.editor.offsetToPos?.(carriedOffset(was.shown, next, was.caret));
                if (at) was.editor.setCursor?.(at);
            } catch {
                // private API: the text is in, and only the caret is at the start
            }
        };
    }
    // True while the file does not have the popup's footnote. The embed is
    // told so, and then neither saves nor touches the main editor. Its save
    // still marks the text as saved, though, and an embed with nothing
    // unsaved reads the file again and drops what was typed, so the text is
    // kept marked as unsaved.
    let footnoteGone = false;
    if (typeof embed.save === "function") {
        const save = embed.save.bind(embed);
        embed.save = (text, write) => {
            const saving = save(text, write);
            if (footnoteGone) embed.dirty = true;
            return saving;
        };
    }
    return {
        // While the popup holds unsaved typing, the embed passes over a
        // change to the file from outside. Every key typed in it then put
        // the old note back into the main editor, which saves what it shows
        // when its tab goes to another note. So the embed gets the text
        // around the footnote as the file has it now, and its join, with no
        // write, gives the main editor the two together. Without unsaved
        // typing the embed reads the file again by itself.
        fileChanged(onDisk) {
            if (!embed.dirty || typeof embed.before !== "string") return;
            // the popup's own save, or nothing new
            if (!footnoteGone && onDisk === embed.lastSavedData) return;
            const inFile = pieceInFile(embed);
            const around = aroundPiece(onDisk, name, { section: inFile, label: labelAtEnd(embed.before) });
            footnoteGone = around === null;
            embed.subpathNotFound = footnoteGone;
            if (around === null) return;
            embed.before = around.before;
            embed.after = around.after;
            embed.lastSavedData = onDisk;
            const text = embed.editMode?.editor?.getValue?.();
            if (typeof text === "string") void embed.save?.(text, false);
        },
    };
}
