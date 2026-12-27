import { Editor, EditorChange, EditorPosition, MarkdownView, MenuItem, TFile } from "obsidian";

import type FootnotePlugin from "../main";
import { ValidatedTextModal } from "./validated-text-modal";
import { footnoteNameProblem } from "../parsing/footnote-grammar";
import { DocContext, docContext } from "../editor/doc-context";
import { comparePositions } from "../editor/cursor-motion";
import { footnotePrefixFromEditor, validPrefix } from "../parsing/footnote-prefix";
import { simulateChanges } from "../editor/insertion-liveness";
import { judgeEdit } from "../editor/result-gate";
import { runOutsideTableCell } from "../editor/table-cursor";
import { offsetChangesOf, writeChanges } from "../editor/write-back";
import { footnoteMenuSection } from "./footnote-menu-section";
import { withEditableEditor } from "./insert-or-navigate-footnotes";

import { nameAlreadyUsed, refusal, renamedButNumberedNext, showNotice } from "../editor/notice";
// Renaming a footnote (Jason's calls 2026-08-12).
//
// With the caret on a "[^name]" reference or on a definition label, the
// Rename footnote command opens a modal prefilled with the current name. It
// then rewrites every live occurrence of that name, references and
// definition labels alike, in one transaction. The match ignores case,
// because Obsidian treats footnote names case-insensitively. Copies inside
// code, math, or comments are plain text, not footnotes, and are left
// alone.
//
// A name that is already in use is refused. Merging two footnotes into one
// is the merge-duplicate-definitions lint rule's job, not something a
// rename should do as a side effect.
//
// The whole rename is also judged by the result gate before a single edit
// is made. A new name can complete markdown constructs around an
// occurrence, just as an insertion can (the "$…$" swallow class), and if
// it would, NOTHING is renamed.

export const RenameTargetNotice =
    "Place the cursor on a footnote reference or definition to rename it.";

// the dialog's tab no longer shows the note: another note took its place, or
// the note was deleted, or the tab was closed
const NoteClosedNotice = refusal("rename", "the note was closed while the dialog was open.");

/**
 * The footnote name under the caret, or null when there is none.
 *
 * It can come from a live reference (definition BODIES count too: a
 * reference sitting inside one can be renamed), or from the definition
 * label the caret sits inside. A lazy label (written directly under a line
 * of prose) and a label inside a %% block comment both have a "[^x]" that
 * Obsidian counts as a live reference, so both are rename targets through
 * their reference (Jason's ruling A1, 2026-09-15, after Reading view
 * showed a commented label giving its definition a second back-arrow).
 */
export function renameTargetAtCursor(
    doc: Editor,
    cursorPosition: EditorPosition,
    ctx: DocContext = docContext(doc),
): string | null {
    const lineText = doc.getLine(cursorPosition.line);
    if (!lineText.includes("[^")) return null;
    const occurrence = ctx.reading().referenceAt(cursorPosition.line, cursorPosition.ch);
    if (occurrence !== null) return occurrence.name;
    // a definition's label on this line, at the left margin, in a quote, or
    // after a list marker: the caret anywhere before the end of its ":"
    // means the user wants that definition's name. A label written directly
    // under a line of prose is what the project calls a lazy label: Obsidian
    // reads it as more paragraph text, so the note reading holds no
    // definition there, and its "[^x]" was a reference above.
    const label = ctx.reading().labelOn(cursorPosition.line);
    if (!label || cursorPosition.ch >= label.labelEnd) return null;
    return label.name;
}

/**
 * The footnote a SELECTION points at: a reference the selection overlaps,
 * or a definition label it overlaps, on the selection's line. A collapsed
 * selection is the plain caret rule above.
 *
 * Why: on a phone a long press selects the word it lands on, so the caret
 * ends up at the selection's end - on the "]" of a reference, or after a
 * label's name - and the caret rule alone found nothing there, so the
 * Rename footnote toolbar icon tapped after a long press said "not on a
 * footnote" (Jason's phone pass, sheet P, 2026-09-11). The ends may come
 * in either order.
 *
 * What this does NOT change: the phone's long-press menu itself. Obsidian
 * builds that menu on its own for a footnote reference (its "Delete
 * footnote and reference" item) and, on a phone, never fires the
 * editor-menu event plugins listen on for it; a long press on a definition
 * label opens no menu at all there (read in Obsidian's own code,
 * 2026-09-11). The route to rename on a phone is the toolbar icon or the
 * command palette, and this function is what makes that route work with
 * the long press's word selection.
 */
export function renameTargetInSelection(
    doc: Editor,
    anchor: EditorPosition,
    head: EditorPosition,
): string | null {
    const ctx = docContext(doc);
    const [from, to] = comparePositions(anchor, head) <= 0 ? [anchor, head] : [head, anchor];
    if (from.line !== to.line) return renameTargetAtCursor(doc, head, ctx);
    if (from.ch === to.ch) return renameTargetAtCursor(doc, from, ctx);
    const lineText = doc.getLine(from.line);
    if (!lineText.includes("[^")) return null;
    for (const occurrence of ctx.reading().referencesOn(from.line)) {
        if (occurrence.start < to.ch && occurrence.end > from.ch) return occurrence.name;
    }
    const label = ctx.reading().labelOn(from.line);
    if (!label || from.ch >= label.labelEnd) return null;
    return label.name;
}

export type RenamePlan =
    | {
          kind: "renamed";
          changes: EditorChange[];
          count: number;
          /** the name that actually gets written: what the user typed, or what they typed with the note's prefix in front of it (see prefixAdded) */
          newName: string;
          /** true when the apply-prefix rule was armed and would have re-prefixed the typed name on the very next lint, so the rename put the prefix on itself and the toast says so (Jason's ruling 2026-08-29, which replaced the 2026-08-25 refusal) */
          prefixAdded: boolean;
      }
    | { kind: "noop" }
    | { kind: "invalid"; reason: string }
    | { kind: "collision" }
    | { kind: "dead" };

/**
 * Decide what renaming `oldName` to `newName` would mean: either the list
 * of changes to apply, or the reason it cannot be done. This is planning
 * only. Nothing is written to the document here.
 */
export function planFootnoteRename(
    doc: Editor,
    oldName: string,
    newName: string,
    ctx: DocContext = docContext(doc),
    options?: {
        /**
         * The note's footnote prefix, but only when the
         * Apply-footnote-prefix rule is ARMED: the prefix feature is on,
         * that lint rule is on, and the note's prefix is valid.
         *
         * When it is armed, a new name that falls outside the prefix's
         * namespace is written BEHIND the prefix instead (see
         * effectiveRenameName), because the very next lint would rename
         * it that way anyway. The 2026-08-25 hunt fix refused such names
         * outright (bug-rename-swept-back-by-apply-prefix); Jason's
         * ruling 2026-08-29 swapped that refusal for doing the lint's
         * work up front and telling the user.
         *
         * Callers whose sweep is not armed leave this out, and bare
         * names stay legal and stay put.
         */
        sweepPrefix?: string;
        /**
         * The note's valid prefix whenever the prefix feature is on, armed
         * or not. A new name that is exactly this prefix, in any casing,
         * is refused: "[^p.]" is the bare-prefix placeholder the rest of
         * the plugin treats as a footnote still being named, so writing it
         * over every reference and the definition would turn the footnote
         * into fragments (Kimi and Claude sweeps 2026-09-13).
         */
        placeholderPrefix?: string;
    },
): RenamePlan {
    if (newName === oldName || newName === "") return { kind: "noop" };
    const problem = footnoteNameProblem(newName);
    if (problem !== null) return { kind: "invalid", reason: problem };
    const bare = options?.placeholderPrefix ?? options?.sweepPrefix;
    if (bare && newName.toLowerCase() === bare.toLowerCase()) {
        return {
            kind: "invalid",
            reason: `"[^${bare}]" is the note's prefix with nothing after it, so it isn't a name. Type a name after the prefix.`,
        };
    }
    const effective = effectiveRenameName(newName, options?.sweepPrefix);
    const prefixAdded = effective !== newName;
    newName = effective;
    if (newName === oldName) return { kind: "noop" };

    const oldFolded = oldName.toLowerCase();
    const newFolded = newName.toLowerCase();
    // every LIVE definition label, wherever the definition sits: at the
    // left margin, in a blockquote or callout, or in a list item. Missing the
    // quoted kind was a bug once: a rename rewrote the reference and left
    // "> [^note]:" behind, orphaning both halves (second review 2026-09-09).
    // A definition in a list item is renamed like any other (Jason's ruling
    // 1, option a, 2026-10-03; it used to be refused).
    const definitions = ctx.reading().definitions;

    // a collision means the new name already belongs to ANOTHER footnote,
    // whatever its casing. Changing only the casing of the SAME footnote is
    // fine: that is cosmetic.
    if (newFolded !== oldFolded) {
        const taken =
            definitions.some((definition) => definition.name.toLowerCase() === newFolded) ||
            ctx.lines.some((_, line) => ctx.reading().referencesOn(line).some((occurrence) => occurrence.name.toLowerCase() === newFolded));
        if (taken) return { kind: "collision" };
    }

    const changes: EditorChange[] = [];
    for (let line = 0; line < ctx.lines.length; line++) {
        for (const occurrence of ctx.reading().referencesOn(line)) {
            if (occurrence.name.toLowerCase() !== oldFolded) continue;
            changes.push({
                from: { line, ch: occurrence.start + 2 },
                to: { line, ch: occurrence.end - 1 },
                text: newName,
            });
        }
    }
    for (const definition of definitions) {
        if (definition.name.toLowerCase() !== oldFolded) continue;
        // the name sits between the label's "[^" and its "]:"
        changes.push({
            from: { line: definition.start, ch: definition.labelStart + 2 },
            to: { line: definition.start, ch: definition.labelEnd - 2 },
            text: newName,
        });
    }
    if (changes.length === 0) return { kind: "noop" };

    // The whole rename is judged by the result gate before a single edit
    // is made: the note afterwards must read EXACTLY as before with the
    // name swapped. Anything else means the new name has changed how
    // markdown reads the text around an occurrence, so the entire rename
    // is refused rather than one copy of it corrupted.
    if (!judgeEdit(ctx.lines, simulateChanges(ctx.lines, changes), { renamed: new Map([[oldName, newName]]) }, ctx.reading()).pass) {
        return { kind: "dead" };
    }
    return { kind: "renamed", changes, count: changes.length, newName, prefixAdded };
}

/**
 * The name a rename actually writes. Usually that is `newName` exactly as
 * typed. When the apply-prefix rule is armed (`sweepPrefix` is given) and
 * the typed name does not already start with that prefix in any casing, the
 * prefix goes in front.
 *
 * The planner and the modal's messages both call this, so they can never
 * disagree about which name they are talking about.
 */
function effectiveRenameName(
    newName: string,
    sweepPrefix: string | undefined,
): string {
    if (
        !sweepPrefix ||
        newName.toLowerCase().startsWith(sweepPrefix.toLowerCase())
    ) {
        return newName;
    }
    return `${sweepPrefix}${newName}`;
}

/**
 * Add "Rename footnote" to the editor's right-click menu when the click
 * landed on a reference or a definition label. It follows the same pattern
 * as Obsidian's own "Rename this heading" on heading lines (Jason's ask,
 * 2026-08-13). It sits in the footnote group at the bottom of the menu,
 * with "Delete footnote everywhere" under it (Jason's ruling, 2026-12-24).
 *
 * Obsidian moves the caret to the click point before it fires editor-menu,
 * so working out which footnote was clicked is exactly the command's own
 * caret lookup. Desktop only in practice: on a phone Obsidian owns the
 * long-press menu on a reference and never fires this event for it (see
 * renameTargetInSelection), so the phone's route is the toolbar icon.
 */
export function registerRenameFootnoteMenu(plugin: FootnotePlugin) {
    addFootnoteMenuItem(plugin, (item) => item.setTitle("Rename footnote").setIcon("footnote-rename"), renameFootnote);
}

/** Adds one of the plugin's items to the editor's right-click menu, when the click landed on a footnote. `look` gives the item its words and its icon, and `run` is the command it runs. */
export function addFootnoteMenuItem(plugin: FootnotePlugin, look: (item: MenuItem) => MenuItem, run: (plugin: FootnotePlugin) => Promise<void>) {
    plugin.registerEvent(
        plugin.app.workspace.on("editor-menu", (menu, editor, info) => {
            // markdown views only. A canvas card's editor would pass the
            // check here, but the command would later go and act on the
            // ACTIVE markdown view's editor instead.
            if (!(info instanceof MarkdownView)) return;
            // the whole selection, not just the caret, so a selected word
            // that overlaps a footnote counts (the same rule as the command)
            const selection = editor.listSelections()[0];
            if (renameTargetInSelection(editor, selection.anchor, selection.head) === null) return;
            // the footnote group, right above Obsidian's own delete item
            const section = footnoteMenuSection(menu);
            menu.addItem((item) =>
                look(item)
                    .setSection(section)
                    .onClick(() => {
                        void run(plugin);
                    }),
            );
        }),
    );
}

/** The name of the footnote the rename and delete commands act on, or null. On a phone a command usually runs from the toolbar right after a long press, which left the pressed word selected; the selection decides then. */
export function pointedFootnote(doc: Editor, cursorPosition: EditorPosition): string | null {
    const { anchor, head } = doc.listSelections()[0];
    return comparePositions(anchor, head) !== 0 ? renameTargetInSelection(doc, anchor, head) : renameTargetAtCursor(doc, cursorPosition);
}

/** The "Rename footnote" command. It works out the name under the caret, then hands over to the modal. */
export async function renameFootnote(plugin: FootnotePlugin) {
    await withEditableEditor(
        plugin,
        (doc, mdView) => {
            runOutsideTableCell(doc, (cursorPosition) => {
                const target = pointedFootnote(doc, cursorPosition);
                if (target === null) {
                    showNotice(RenameTargetNotice, 8000);
                    return;
                }
                new RenameFootnoteModal(plugin, doc, mdView, target).open();
            });
        },
        // When focus is in the Properties panel there is no footnote under a
        // property field, and the editor's own caret position is stale. So
        // give the same answer as for a caret on plain prose: nothing here
        // to rename.
        RenameTargetNotice,
    );
}

/**
 * Whether the next lint will turn the footnote name `name` into a number.
 * That happens under the Numbered naming style while the reindex rule is on.
 * A name that is already a number, plain or behind the prefix the lint is
 * armed with, only moves to its place in the order, so it stays a number. A
 * prefixed name counts as named while the lint is not armed with the prefix
 * (the Apply prefix setting's text, 2026-11-05).
 */
function nextLintNumbers(plugin: FootnotePlugin, name: string, sweepPrefix: string | undefined): boolean {
    if (plugin.settings.footnoteNaming !== "numbered" || !plugin.settings.lintReindex) return false;
    const armed = sweepPrefix !== undefined && name.toLowerCase().startsWith(sweepPrefix.toLowerCase());
    return !/^\d+$/.test(armed ? name.slice(sweepPrefix.length) : name);
}

/**
 * The toast after a rename: how many places changed, or, when the next lint
 * will undo the new name, that warning instead (Jason's ruling, 2026-11-05,
 * pin spec-lint-naming-style-undoes-rename). The warning stays up longer, as
 * the other warnings do. `sweepPrefix` is the prefix the planner was given.
 */
export function showRenamedNotice(plugin: FootnotePlugin, oldName: string, plan: Extract<RenamePlan, { kind: "renamed" }>, sweepPrefix: string | undefined): void {
    const prefixAdded = plan.prefixAdded ? ` The note's prefix "${sweepPrefix}" was added.` : "";
    if (nextLintNumbers(plugin, plan.newName, sweepPrefix)) {
        showNotice(renamedButNumberedNext(plan.newName, prefixAdded), 8000);
        return;
    }
    showNotice(`Renamed "[^${oldName}]" to "[^${plan.newName}]" in ${plan.count} ${plan.count === 1 ? "place" : "places"}.${prefixAdded}`);
}

// One text box, prefilled with the current name. Enter, or the Rename
// button, applies it. Invalid names, collisions, and names the simulation
// refuses each show their reason inside the modal and leave it open. It is
// built the same way as the Set-footnote-prefix modal.
// Stryker disable all: modal DOM against the live app - smoke-test
// territory, unreachable from units (the whole prefix modal's FILE is
// excluded for the same reason; this one shares a file with the pure
// planners, so the exemption is scoped here). Coverage-verified by the
// 2026-08-12 incremental run: every mutant below was no-coverage.
class RenameFootnoteModal extends ValidatedTextModal {
    private plugin: FootnotePlugin;
    private doc: Editor;
    // the pane the rename started in. By the time the dialog is submitted
    // another pane may be the active one (a click in a second window).
    private mdView: MarkdownView;
    // the note the rename started in (see submit)
    private file: TFile | null;
    private oldName: string;

    constructor(plugin: FootnotePlugin, doc: Editor, mdView: MarkdownView, oldName: string) {
        // when the apply-prefix rule is armed, only the part AFTER the
        // prefix is preselected. The prefix visibly stays put, so typing a
        // new name keeps it without the user having to think about it
        // (Jason's consistency concern 2026-08-29). Deleting the prefix by
        // hand still works: the plan puts it back and the toast says so.
        const prefix = armedSweepPrefix(plugin, doc);
        super(plugin.app, {
            title: "Rename footnote",
            fieldName: "New name",
            fieldDesc: `Renames every "[^${oldName}]" reference and its definition in this note. Copies inside code or math stay untouched.`,
            buttonText: "Rename",
            initialValue: oldName,
            selectFrom:
                prefix && oldName.toLowerCase().startsWith(prefix.toLowerCase())
                    ? prefix.length
                    : undefined,
        });
        this.plugin = plugin;
        this.doc = doc;
        this.mdView = mdView;
        this.file = mdView.file;
        this.oldName = oldName;
    }

    protected submit() {
        // Obsidian keeps one editor for a tab and swaps the text in it, so by
        // now the editor may hold another note: a link from another app opened
        // one in this tab, or the note was deleted and the tab went back to
        // the one before it. Nothing is renamed then (live check, 2026-12-18,
        // pin bug-dialog-writes-to-the-next-note). The file itself is
        // compared, not its path, because Obsidian keeps the same file object
        // when a note is moved or renamed.
        if (this.mdView.file !== this.file) {
            this.close();
            showNotice(NoteClosedNotice, 8000);
            return;
        }
        const typed = this.value.trim();
        // read this when the user submits, just as the plan itself is: the
        // note's frontmatter may have changed while the modal was open
        const sweepPrefix = armedSweepPrefix(this.plugin, this.doc);
        const newName = effectiveRenameName(typed, sweepPrefix);
        // plan against the CURRENT document, for the same reason: the note
        // may have changed while the modal was open
        const plan = planFootnoteRename(this.doc, this.oldName, typed, undefined, {
            sweepPrefix,
            placeholderPrefix: notePlaceholderPrefix(this.plugin, this.doc),
        });
        switch (plan.kind) {
            case "noop":
                this.close();
                return;
            case "invalid":
                this.showProblem(plan.reason);
                return;
            case "collision":
                this.showProblem(
                    nameAlreadyUsed(newName),
                );
                return;
            case "dead":
                // the check behind it also refuses when the new name changes
                // how the text around a copy reads, so the line says that
                // (Jason, 2026-10-22; item 14 of the toast inventory's odd
                // things)
                this.showProblem("This name would change how Obsidian reads the text around one of its references. Try a different name.");
                return;
            case "renamed": {
                // through the shared write-back, so a folded section stays
                // folded and a second pane on the note stays where it was
                // (live check, 2026-12-18, pin
                // bug-rename-skips-shared-write-back). The plan lists the
                // references before the definitions; the write-back wants the
                // edits in document order. A rename moves no lines, so the
                // caret is left where the editor carries it.
                const { doc } = this;
                writeChanges(doc, doc.getValue(), offsetChangesOf(doc, plan.changes), this.mdView, "carried");
                this.close();
                showRenamedNotice(this.plugin, this.oldName, plan, sweepPrefix);
            }
        }
    }
}

/** The note's prefix, but only when the Apply-footnote-prefix rule is armed: the prefix feature is on, that lint rule is on, and the note's prefix is valid. Armed means a bare rename would be re-prefixed on the very next lint. An invalid prefix never arms, because lint refuses to run under one at all (lintBlockedByPrefix). */
function armedSweepPrefix(plugin: FootnotePlugin, doc: Editor): string | undefined {
    if (!plugin.settings.lintApplyPrefix) return undefined;
    return notePlaceholderPrefix(plugin, doc);
}

/** The note's prefix whenever the prefix feature is on and the prefix is valid, whether or not the apply-prefix rule is armed. A name that is just this prefix is the bare-prefix placeholder, never a real name. */
function notePlaceholderPrefix(plugin: FootnotePlugin, doc: Editor): string | undefined {
    if (!plugin.settings.enableFootnotePrefix) return undefined;
    return validPrefix(footnotePrefixFromEditor(doc)) || undefined;
}
