import { Editor, EditorPosition, MarkdownView, TFile } from "obsidian";

import type FootnotePlugin from "../main";
import { ValidatedTextModal } from "./validated-text-modal";
import { escapedAt, footnoteNameProblem, idListIncludes, referenceText } from "../parsing/footnote-grammar";
import {
    comparePositions,
    endOfWordForSelection,
    moveCursorAndSetJumpPoint,
    startOfWordOffset,
    TrailingBlockId,
} from "../editor/cursor-motion";
import { commandHotkeys } from "../editor/obsidian-internals";
import { plainOnLabelLine, planDefinitionAppend } from "./definition-append";
import { DocContext, docContext, docLines, listExistingFootnoteDefinitions } from "../editor/doc-context";
import { sanitizeInlineFootnoteContent } from "./inline-footnotes";
import { simulateChanges } from "../editor/insertion-liveness";
import { readCell } from "../parsing/cell-reading";
import { cellFootnotes, cellImageStarts, footnotesOn, imageStartsOn } from "../parsing/landing";
import { NoteReading, readNote } from "../parsing/note-reading";
import { quoteDepth, quoteMarkersEnd, sameBlocks } from "../parsing/quote-markers";
import { GateReason, GateVerdict, judgeEdit } from "../editor/result-gate";
import {
    autonumFootnoteId,
    definitionAppendVerdict,
    landCellDefinitionAppend,
    landDefinitionBackedInsertion,
    refusedCreation,
    replaceInTableCell,
} from "./create-footnote";
import { Advice, nameAlreadyUsed, Reason, refusal, showNotice } from "../editor/notice";
import { cellSelection, isTableDelimiterRow, TableCellEditor, tableRowCellSpans } from "../editor/table-cursor";

// Conversion: turning selected text into a footnote (issue #35).
//
// Normally a footnote command inserts at the caret. When you have text
// selected, it replaces that text instead. Each key does it its own way:
//
//   numbered - the selected text moves into a new definition's body
//   inline   - the selected text is wrapped as "^[…]" where it sits
//   named    - a small modal asks for the name, then the numbered
//              behavior runs under the name you typed
//   paste    - refuses and points you at the other three keys
//
// The named key needs the modal because the usual named flow takes two
// presses, and two presses cannot carry a body without keeping state
// between them (Jason's ask 2026-08-13). The paste key refuses because
// its body is the clipboard, so a press with a selection is genuinely
// ambiguous: two candidate bodies, no way to pick.
//
// There is no setting for any of this; it is always on (Jason's call,
// 2026-08-12). Before it existed, a press with a selection inserted at
// the old caret position, which served nobody.
//
// Multi-line selections convert too (Jason's ask 2026-08-19, because
// academic footnotes hold whole paragraphs). The numbered and named keys
// turn the selected block into a multi-paragraph definition, its
// continuation lines indented four spaces. That is the shape the note
// reading and the jump commands already understand. The inline key refuses a
// selection that spans lines and points at those two keys instead
// (Jason's ruling 2026-08-20: flattening it the way paste does almost
// never looked right except on clean paragraphs, and paste already
// covers that use case).
//
// Protected text (fences, math, comments, inline code spans) can travel
// into the footnote, but only when the selection contains the whole
// construct. A selection that CUTS one refuses: an edge sitting inside a
// construct, or one delimiter grabbed without its partner. Cutting like
// that would change how Obsidian reads innocent text further down the
// note. The result gate (result-gate.ts) judges every conversion as it
// would leave the note, so these refusals, and those for a table cut in
// pieces or a footnote moved inside the new one, are its verdicts, each
// told in the selection's own words (selectionNotices).

export const SelectionSpanNotice =
    "Select one continuous stretch of text to turn it into a footnote.";
export const SelectionCommandNotice =
    "To turn the selected text into a footnote, use the numbered, named, or inline footnote command.";
export const SelectionChangedNotice =
    "The note changed while naming the footnote. Reselect the text and try again.";
// An inline footnote lives on one line, so it cannot hold a selection
// that spans several. Flattening such a selection into one line, the way
// the paste key does, was tried and then reversed (Jason, 2026-08-20):
// outside clean paragraphs the result almost never looked right.
export const InlineSelectionNotice =
    "Inline footnotes are single-line. Use the numbered or named footnote command to convert a multi-line selection.";
// A nested footnote is a footnote inside another footnote's body. The
// plugin prevents them everywhere (Jason's ruling 2026-08-24, after the
// Obsidian Academia Discord confirmed nobody uses them and modern style
// guides have engineered the pattern out). So converting a selection that
// holds a live reference, a placeholder, or a live inline footnote
// refuses: it would nest it in the new footnote's body. Reference-shaped
// text inside a code span is not a live footnote, so it travels along like
// ordinary text. (The refusal gives the nesting reason, shared with the
// caret guards, so the one rule always speaks with one sentence.)
//
// A selection EDGE that cuts through protected text has a reason of its own,
// apart from the caret's, with advice of its own: protected text held whole
// inside the selection is fine (2026-08-19); it is cutting one apart that
// would corrupt what is left behind (Jason's manual pass, 2026-08-13). The
// shared vocabulary merged it with the caret's reason on 2026-10-22, and
// Jason parted them again on 2026-11-05.
export const ProtectedSelectionNotice = refusal("footnote", Reason.cutsProtected, Advice.allOrNone);

// A selection that takes only PART of a table refuses (Jason's ruling
// 2026-09-04, from his manual pass). Moving a cell, a few cells, or a whole
// row into a footnote shreds the table that stays behind, and the pipes
// and dashes that travel render as nothing sensible in the definition.
// Two cases still work: text inside a single cell converts, because the
// cell keeps its shape, and a whole table selected together with the
// prose around it travels like any other block.
export const TableSelectionNotice = refusal(
    "footnote",
    "the selection cuts through a table.",
    "Select text inside one cell, or the whole table with the text around it.",
);

// A selection that takes a line's "> ", "- ", or "# " and leaves the rest
// of the line behind is refused, since the rest would stop being a quote,
// a list item, or a heading (Jason's ruling B3, 2026-10-08). The press's
// advice for that says to move the cursor, which a selection has no use
// for, so a selection gets its own advice after the same reason (Jason's
// pick, 2026-10-08, decision 3 of the stage 3 report). A whole
// "# Heading here" still converts.
export const SelectionFormattingNotice = refusal("footnote", Reason.formatting, Advice.wholeLine);

// A selection of some but not all of a list's items, each whole, is
// refused. One item's line selected whole converts its text (ruling Q27),
// and a whole list converts as whole blocks (ruling Q25); two of three
// items fall between them, and "[^1]" left above or below the rest of a
// numbered list would make an item read as more of its paragraph (Jason's
// ruling Q31, 2026-10-08; hunt 2026-10-08 cycle 7, cluster Y12). Part of
// one item with the whole items after it is part of the list too, and is
// refused the same way (Jason's ruling, 2026-10-09; run q31-partial).
export const PartOfListNotice = refusal("footnote", Reason.formatting, Advice.oneItem);

// A selection of some but not all of a quote's lines, each whole, is
// refused the same way. One quote line selected whole converts its text
// (ruling Q27), and a whole quote converts as whole blocks (ruling Q25).
// Two of three lines fell between them: the first two were refused with
// advice the user had already followed, and the last two went into the
// footnote with their "> " markers, leaving "[^1]" as lazy text of the
// quote (Jason's ruling Q33, 2026-10-09; hunt 2026-10-09 cycle 8, cluster
// V5). A callout's body lines count as a quote's lines.
export const PartOfQuoteNotice = refusal("footnote", Reason.formatting, Advice.oneQuoteLine);

/**
 * The notices a selection conversion the result gate refused is told
 * with, where they are not a press's (refusedCreation in
 * create-footnote.ts). A selection that cuts through a table, or that holds
 * or cuts into a footnote, is told so whatever reason the gate gave
 * (`selected`, from selectedNotice): those were the first things checked
 * before the gate decided, and they name what the user selected. Otherwise
 * protected text is the selection cutting through protected text, and a
 * line's formatting is the selection taking part of it. Anything the
 * conversion meant to create that would not be live for another reason
 * gets the press's own notice for it (ruling 7 of the cycle 6 rulings,
 * 2026-10-08; it borrowed the protected-text notice until then).
 */
function selectionNotices(selected: string | null): Partial<Record<GateReason, string>> {
    if (selected !== null) return { nested: selected, protected: selected, link: selected, formatting: selected, dead: selected, other: selected };
    return { protected: ProtectedSelectionNotice, formatting: SelectionFormattingNotice };
}

/**
 * Shows the notice for a selection conversion the result gate refused, as
 * refusedCreation does, and returns true when it was refused. One reason
 * is told differently: protected text the conversion would make out of
 * nothing, which the gate gives as a line's formatting from its check 3.
 * That is frontmatter (a note opening with "---" and a section heading
 * that starts with "---"), and since the gate's cluster V6 fix also code,
 * math, or a comment that the edit brings into being where there was none
 * (hunt 2026-10-09 cycle 8, pin
 * bug-press-above-two-paragraph-definition-notice). The selection takes
 * none of a line's formatting there, so the selection's formatting notice
 * would give advice that does not help, and the general notice is shown
 * instead (Jason's wording ruling, 2026-10-09; pin
 * bug-frontmatter-from-nothing-notice). A notice that names what the
 * selection takes (selectedNotice) still comes first.
 */
function refusedSelection(verdict: GateVerdict, notices: Partial<Record<GateReason, string>>): boolean {
    const madeFrontmatter = !verdict.pass && verdict.reason === "formatting" && verdict.check === 3;
    return refusedCreation(verdict, madeFrontmatter && notices.formatting === SelectionFormattingNotice ? { ...notices, formatting: refusal("footnote", Reason.other) } : notices);
}

/**
 * The notice that names what a selection from `from` to `to` takes, for a
 * refusal (selectionNotices): the selection cutting through a table
 * (tableVerdict), or a footnote it holds or cuts into, which would nest it
 * in the new footnote's body or cut it in half
 * (selectionTouchesFootnote), or a line of a definition, which would nest
 * one footnote in the other; null when it does none of these.
 */
function selectedNotice(ctx: DocContext, from: EditorPosition, to: EditorPosition): string | null {
    if (tableVerdict(ctx, from, to) === "cuts") return TableSelectionNotice;
    const lapsDefinition = ctx.reading().definitions.some((definition) => from.line <= definition.end && to.line >= definition.start);
    return lapsDefinition || selectionTouchesFootnote(ctx, from, to) ? refusal("footnote", Reason.nested) : null;
}

export type FootnoteCommandKind = "autonum" | "named" | "inline" | "paste";

// The Name-the-footnote modal that is currently open, or null. It is kept
// here so that pressing a footnote command while the modal is open
// submits it, exactly as Enter would, instead of opening a second modal
// on top of the first (Jason's ask 2026-08-22; always on, no toggle). It
// mirrors the popup editor, where pressing the key again closes it. A
// single slot is enough, because a modal covers the whole app and only
// one can be open at a time.
let activeNameModal: { submit: () => void } | null = null;

/** NameSelectionModal calls this when it opens, and again with null when it closes. Exported so tests can call it; in the running plugin only the modal below does. */
export function registerActiveNameModal(
    modal: { submit: () => void } | null,
): void {
    activeNameModal = modal;
}

/**
 * Submits the open Name-the-footnote modal, if one is open.
 *
 * Returns true when a modal was open, which means this press was used up
 * by the modal. What the modal then does is exactly what Enter does: it
 * converts under the name you typed, closes on an empty name, or stays
 * open and shows why the name can't be used. Returns false when no modal
 * is open, and the command carries on as usual.
 */
export function submitActiveNameModal(): boolean {
    if (activeNameModal === null) return false;
    activeNameModal.submit();
    return true;
}

/**
 * The selection claim: the first thing every creation command checks.
 *
 * A claim is an early handler that takes the whole press before the
 * normal cascade of steps begins. If there is text selected that can be
 * converted, this converts it (numbered and inline) or explains why this
 * particular key cannot (named, paste, a selection spanning lines,
 * several separate selections). Either way it returns true, meaning the
 * press has been dealt with.
 *
 * It returns false when there is nothing usable selected, and then the
 * ordinary caret cascade takes the press. A selection holding only
 * whitespace counts as nothing: there is no text to move into a footnote.
 *
 * `cursorPosition` is the caret position in the document that the
 * numbered and named commands have already worked out (they need it
 * because a table cell has its own little editor). Without it, the jump
 * to the new definition after a cell conversion falls back to
 * getCursor().
 */
export function selectionPressHandled(
    plugin: FootnotePlugin,
    doc: Editor,
    cell: TableCellEditor | null,
    command: FootnoteCommandKind,
    cursorPosition?: EditorPosition,
): boolean {
    if (cell) {
        // While you are editing a table cell, the cell has its own little
        // editor, and that is where the real selection lives. The main
        // editor's selection is out of date (see table-cursor.ts).
        const { from: cellFrom, to: cellTo } = cellSelection(cell);
        const anchor = cellFrom;
        const head = cellTo;
        if (anchor === head) return false;
        // The paste key never converts a selection, because its body is
        // the clipboard, so any selection at all is sent to the other
        // keys. This check comes before the whitespace trimming, matching
        // the main-editor branch further down (review A5, Jason confirmed
        // live 2026-09-08: a cell selection of nothing but whitespace used
        // to slip past here and paste, while the main editor redirected).
        if (command === "paste") {
            showNotice(SelectionCommandNotice, 8000);
            return true;
        }
        const cellText = cell.state.doc.toString();
        let from = Math.min(anchor, head);
        let to = Math.max(anchor, head);
        while (from < to && /\s/.test(cellText[from])) from++;
        while (to > from && /\s/.test(cellText[to - 1])) to--;
        if (from === to) return false;
        // Grow the selection out to whole words, the same way the
        // main-editor branch below does.
        if (plugin.settings.expandSelectionToWholeWords) {
            from = startOfWordOffset(cellText, from);
            to = endOfWordForSelection(cellText, to, plugin.settings.footnotePlacement, cellImageStarts(cellText, docContext(doc).reading().linkLabels), cellFootnotes(cellText));
        }
        // A selection that cuts a code span in half, or holds a footnote,
        // is refused by the result gate when the conversion writes into the
        // cell (replaceInTableCell), in the selection's words. The cell's
        // text is read as the one cell of a one-row table, where a
        // label-shaped "[^x]:" is a reference, as it is in the note.
        const cellRead = readCell(cellText);
        const notices = selectionNotices(spanTouchesFootnote(cellRead.reading, 0, cellRead.column(from), cellRead.column(to)) ? refusal("footnote", Reason.nested) : null);
        const text = cellText.slice(from, to);
        // The new reference sits snug against the text in front of the
        // selection, with no space between (see absorbLeadingSpace). A
        // cell's own text holds no block syntax and never contains a pipe,
        // so the only things that can come before the selection are prose
        // or the start of the cell.
        const replaceFrom = absorbLeadingSpace(cellText, from, 0, command !== "inline");
        const lead = cellText.slice(replaceFrom, from);
        if (command === "inline") {
            const wrapped = `^[${sanitizeInlineFootnoteContent(text)}]`;
            // If the result gate refuses the result, the refusal and its
            // notice happen inside replaceInTableCell.
            replaceInTableCell(cell, wrapped, replaceFrom, to, wrapped.length, docContext(doc).reading().linkLabels, { notices });
            return true;
        }
        // Working out the next free number checks the note's prefix. A
        // null number means the prefix is invalid and its notice is shown,
        // so neither key creates anything, and the named key opens no
        // dialog (run toast-bugs, 2026-10-22).
        const footnoteId = autonumFootnoteId(plugin, doc);
        if (footnoteId === null) return true;
        if (command === "named") {
            new NameSelectionModal(plugin, doc, {
                kind: "cell",
                cell,
                selection: { from: replaceFrom, to, text, lead, notices },
                cursorPosition,
            }).open();
            return true;
        }
        convertCellSelection(plugin, doc, cell, { from: replaceFrom, to, text, lead, notices }, cursorPosition, footnoteId);
        return true;
    }

    const resolved = normalizedMainSelection(doc);
    if (resolved === null) return false;
    // The paste key never converts a selection, no matter how many
    // stretches are selected, because its body is the clipboard. So it
    // points at the other keys BEFORE the one-stretch check runs. Order
    // matters here: with the checks the other way round, two Alt-dragged
    // ranges got the "one continuous stretch" message, which tells you to
    // fix something that would still not let the paste key convert
    // (Jason's report, 2026-09-08).
    if (command === "paste") {
        showNotice(SelectionCommandNotice, 8000);
        return true;
    }
    if (resolved === "multi") {
        showNotice(SelectionSpanNotice, 8000);
        return true;
    }
    // Shrink the selection in to the text itself, dropping whitespace at
    // both edges, line breaks included. A selection made by double-click
    // or by dragging routinely picks up a space at the edge or a trailing
    // newline, and that whitespace belongs to the prose, not to the
    // footnote.
    const trimmed = trimSelectionEdges(doc, resolved.from, resolved.to);
    if (trimmed === null) return false;
    // Then, with the setting on (which is the default), grow what is left
    // out to whole words. This is the selection version of the
    // end-of-word adjustment the insert keys already do (Jason's ask
    // 2026-08-29). If the selection starts in the middle of a word, the
    // start walks back to that word's first character. The end moves to
    // the end of its word plus one punctuation mark, matching the insert
    // keys exactly; Jason's call was that even a selection already ending
    // at a word end picks up the punctuation mark.
    //
    // This growing happens BEFORE every refusal check below, so those
    // checks judge the range that would really be converted, not the one
    // you happened to drag.
    const ctx = docContext(doc);
    if (plugin.settings.expandSelectionToWholeWords) {
        trimmed.from = {
            line: trimmed.from.line,
            ch: startOfWordOffset(doc.getLine(trimmed.from.line), trimmed.from.ch),
        };
        trimmed.to = {
            line: trimmed.to.line,
            // the reading says which "!" opens an image or an embed, which
            // the selection does not take in as its punctuation mark (hunt
            // 2026-10-06, cycle 4, cluster P1)
            ch: endOfWordForSelection(
                doc.getLine(trimmed.to.line),
                trimmed.to.ch,
                plugin.settings.footnotePlacement,
                imageStartsOn(ctx.reading(), trimmed.to.line),
                footnotesOn(ctx.reading(), trimmed.to.line),
            ),
        };
    }
    // A list item's line selected whole, as a triple-click selects it (its
    // line break is taken back off by the trimming above), converts the
    // item's text: the selection starts where the line's block syntax ends,
    // so the bullet stays and holds the reference ("- [^1]"). Taken whole,
    // the first bullet of a list was refused for taking part of the line's
    // formatting, and a later bullet left a bare "[^1]" that read as more
    // of the bullet above (Jason's ruling Q27, 2026-10-08; hunt 2026-10-08
    // cycle 6, cluster Z11). A quote line selected whole does the same:
    // "> One." gives "> [^1]" (Jason's ruling Q27 for quote lines,
    // 2026-10-08), and a callout's title line keeps its "[!note]" marker
    // the same way. The selection starts at the text itself, past any
    // extra spaces after the marker, so they stay on the line and out of
    // the footnote, as they do when the text alone is selected.
    if (wholeListItemLine(ctx.reading(), ctx.lines, trimmed.from, trimmed.to)) {
        const syntaxEnd = ctx.reading().blockSyntaxEnd(trimmed.from.line);
        const text = ctx.lines[trimmed.from.line].slice(syntaxEnd);
        trimmed.from = { line: trimmed.from.line, ch: syntaxEnd + text.length - text.trimStart().length };
    }
    // The inline key works within a single line only. A selection that
    // spans lines is sent to the numbered and named keys, which put the
    // text in a definition instead (2026-08-20).
    if (command === "inline" && trimmed.from.line !== trimmed.to.line) {
        showNotice(InlineSelectionNotice, 8000);
        return true;
    }
    // What the conversion could break is the result gate's to judge once the
    // edit is worked out (convertMainSelectionToInline,
    // convertMainSelection). A selection that sits inside another footnote's
    // definition, or laps over one, would nest footnotes inside each other,
    // and the gate refuses it, told with the nesting notice (selectedNotice;
    // Jason's ruling 2026-08-13): starting inside a definition would nest the new footnote
    // into the old one, and swallowing one would nest the old one into the
    // new footnote, wherever the definition sits, in a quote, a callout, or
    // a list item (Kimi hunt cycle 3, 2026-09-16; Jason's ruling 1, option
    // a, 2026-10-03). The selection refused that itself until the
    // subtraction pass of 2026-10-08. Likewise a footnote the selection
    // holds would sit in the new one; a selection that swallows one
    // delimiter of a code span or a fence opener, or the first backtick of
    // one, would leave the rest of the note reading differently (found by
    // the conversion property test, 2026-08-12); one that takes part of a
    // table shreds it (Jason's ruling, 2026-09-04). Protected text and a
    // table the selection holds whole travel into the footnote (2026-08-19;
    // sheet 05, 2026-09-09).
    //
    // Complete blocks of a quote selected from the left margin convert like
    // the same selection started after the quote's ">" marks (Jason's
    // ruling, 2026-12-24, pin spec-whole-blocks-of-quote-from-left-margin).
    trimmed.from = startAfterQuoteMarkers(ctx.reading(), ctx.lines, trimmed.from, trimmed.to) ?? trimmed.from;
    // A task's checkbox stays with its bullet, as it does when the task's
    // line is selected whole: without the bullet, "[ ]" is plain text in the
    // footnote, and a table after it stopped being one (pins
    // bug-whole-table-selected-loses-or-keeps-marker and
    // bug-selection-leaves-part-of-item-or-quote-behind).
    const box = /(?:^|[ \t>])(?:[-*+]|\d{1,9}[.)])[ \t]+$/.test(ctx.lines[trimmed.from.line].slice(0, trimmed.from.ch)) ? /^\[.\][ \t]+/.exec(ctx.lines[trimmed.from.line].slice(trimmed.from.ch)) : null;
    if (box !== null && (trimmed.from.line !== trimmed.to.line || trimmed.to.ch > trimmed.from.ch + box[0].length) && trimmed.from.ch + box[0].length <= ctx.reading().containerEnd(trimmed.from.line)) {
        trimmed.from = { line: trimmed.from.line, ch: trimmed.from.ch + box[0].length };
    }
    const table = tableVerdict(ctx, trimmed.from, trimmed.to) === "whole";
    const selected = selectedNotice(ctx, trimmed.from, trimmed.to);
    // Part of a list, items taken but not all of the list, is refused
    // (ruling Q31, and Jason's ruling of 2026-10-09 for part of one item
    // with the whole items after it). A run of whole items is the one
    // exception: it moves into the footnote (movedItems; Jason's ruling,
    // 2026-10-17). A footnote the selection holds or cuts into is named
    // first, since selecting the whole list would still not convert it.
    // A whole list inside an item or a quote with nothing above it that
    // can hold the reference converts where it stands, as any whole block
    // does (Jason's ruling, 2026-12-24, pin
    // bug-whole-block-in-quote-or-item-refused).
    const partList = selected === null && partOfList(ctx.reading(), ctx.lines, trimmed.from, trimmed.to);
    if (partList) {
        const items = movedItems(ctx.reading(), ctx.lines, trimmed.from, trimmed.to);
        if (items !== null) {
            convertIntoDefinition(plugin, doc, ctx, command, items);
            return true;
        }
        if (!wholeHeldList(ctx.reading(), ctx.lines, trimmed.from, trimmed.to)) {
            showNotice(PartOfListNotice, 8000);
            return true;
        }
    }
    // Some of a quote's lines, each whole, are refused too (ruling Q33), and
    // so is a callout's title without the callout around it, or the first
    // part of a quote that starts inside the selection.
    if (selected === null && (someWholeQuoteLines(ctx.reading(), ctx.lines, trimmed.from, trimmed.to) || cutsCalloutTitle(ctx.reading(), ctx.lines, trimmed.from, trimmed.to) || cutsLaterQuote(ctx.reading(), ctx.lines, trimmed.from, trimmed.to))) {
        showNotice(PartOfQuoteNotice, 8000);
        return true;
    }
    // A selection that starts in the "> " of a quote's later line takes the
    // marker and leaves the rest of the line behind, as ruling B3 refuses
    // on a quote's first line. There the result gate sees the line stop
    // being a quote; on a later line the rest reads on as the quote's lazy
    // text, so the gate passes it, and the footnote's text was a quote of
    // its own (Fable review 2026-11-11, pin
    // bug-selection-in-quote-carries-quote-markers).
    // A task's box taken alone, or from its middle, would be gone, and the
    // task a plain bullet (third review of 2026-12-24, pin
    // bug-selection-leaves-part-of-item-or-quote-behind).
    if (selected === null && (startsInLaterQuoteMarker(ctx.reading(), ctx.lines, trimmed.from) || startsInTaskBox(ctx.reading(), ctx.lines, trimmed.from))) {
        showNotice(SelectionFormattingNotice, 8000);
        return true;
    }
    // A selection that ends with the line's block id converts the text in
    // front of the id, and the id stays at the line's end. A block id is
    // the " ^i1" that Obsidian writes at the end of a line when the user
    // copies a link to its block, and it counts only there
    // (docs/obsidian-reading-rules.md D4). Carried into the footnote, it
    // marked the footnote's line instead, so every link to the item pointed
    // into the footnote: "- An item ^i1" selected whole now gives "- [^1]
    // ^i1" with "[^1]: An item" (Jason's ruling Q32, 2026-10-09; hunt
    // 2026-10-09 cycle 8, cluster V4, pin
    // spec-selection-moves-block-id-into-footnote). A press does the same
    // (adjustFootnotePosition). The checks above judge the selection as the
    // user made it, so a whole line still counts as whole there. A
    // selection that takes the line's own marker ("- ", "> ", "# ") takes
    // whole blocks, and the id goes with them as before: left behind, it
    // would stand alone where the item or the heading was, and the result
    // gate would refuse the line for losing its formatting.
    //
    // A selection over several lines that starts in a paragraph's text and
    // ends in the same paragraph takes no marker either, though its last
    // line starts with the item's indent or a quote's "> ": that is the
    // paragraph's container carrying on, not a marker of its own (Fable
    // review 2026-11-11, pin bug-selection-in-list-item-moves-block-id).
    const blockId = ctx.lines[trimmed.to.line].search(TrailingBlockId);
    const keepsMarker =
        trimmed.from.line === trimmed.to.line
            ? ctx.reading().blockSyntaxEnd(trimmed.to.line) <= trimmed.from.ch
            : ctx.reading().blockSyntaxEnd(trimmed.to.line) <= 0 ||
              (ctx.reading().blockSyntaxEnd(trimmed.from.line) <= trimmed.from.ch && carriesOnParagraph(ctx.reading(), trimmed.from.line, trimmed.to.line));
    if (blockId !== -1 && keepsMarker && trimmed.to.ch > blockId && comparePositions(trimmed.from, { line: trimmed.to.line, ch: blockId }) < 0) {
        trimmed.to = { line: trimmed.to.line, ch: blockId };
    }
    // Over several lines, a selection that starts in the text takes the
    // words without the "> " that each later line of its quote or callout
    // starts with: those are the quote's markers, not the user's text, and
    // kept they drew a quote box around half of the footnote (Fable review
    // 2026-11-11, pin bug-selection-in-quote-carries-quote-markers; past
    // the first paragraph too, Jason's ruling 2026-12-24, pin
    // bug-selection-past-quote-paragraph-keeps-quote-markers). A list item's
    // indent stays behind the same way. A selection that takes the first
    // line's "> " too takes the quote whole, markers and all
    // (bug-block-first-line-on-label).
    const text = textInsideContainers(ctx.lines, ctx.reading(), trimmed.from, trimmed.to);
    const notices = partList ? { ...selectionNotices(selected), formatting: PartOfListNotice } : selectionNotices(selected);
    // The new reference sits snug against the text in front of the
    // selection, so the run of whitespace before it is replaced along with
    // the selection itself (absorbLeadingSpace decides how much).
    const firstLine = doc.getLine(trimmed.from.line);
    const lastLine = doc.getLine(trimmed.to.line);
    // A whole table goes from its first row's first character to its last
    // row's end: the indent and the trailing spaces belonged to the table,
    // so they leave with it instead of staying next to the reference
    // (Claude sweep 2026-09-13).
    const replaceFrom =
        table
            ? { line: trimmed.from.line, ch: tableStart(ctx.reading(), ctx.lines, trimmed.from) }
            : {
                  line: trimmed.from.line,
                  ch: absorbLeadingSpace(firstLine, trimmed.from.ch, ctx.reading().blockSyntaxEnd(trimmed.from.line), command !== "inline", {
                      lines: ctx.lines,
                      line: trimmed.from.line,
                  }),
              };
    const replaceTo = table ? { line: trimmed.to.line, ch: lastLine.length } : trimmed.to;
    const selection: ConvertedSelection = {
        from: replaceFrom,
        to: replaceTo,
        text,
        lead: firstLine.slice(replaceFrom.ch, trimmed.from.ch),
        span: rangeText(ctx.lines, replaceFrom, replaceTo),
    };
    if (command === "inline") {
        convertMainSelectionToInline(plugin, doc, selection, ctx, notices);
        return true;
    }
    convertIntoDefinition(plugin, doc, ctx, command, { ...selection, notices });
    return true;
}

/**
 * Converts `selection` into a new footnote's definition, for the numbered
 * key, or through the modal that asks for its name, for the named key.
 */
function convertIntoDefinition(plugin: FootnotePlugin, doc: Editor, ctx: DocContext, command: FootnoteCommandKind, selection: ConvertedSelection) {
    // Working out the next free number checks the note's prefix. A null
    // number means the prefix is invalid and its notice is shown, so
    // neither key creates anything, and the named key opens no dialog
    // (run toast-bugs, 2026-10-22).
    const footnoteId = autonumFootnoteId(plugin, doc, ctx);
    if (footnoteId === null) return;
    if (command === "named") {
        // The modal asks for a name, so the gate is asked first under the
        // next free number, and a selection it refuses is refused before
        // any modal opens; it is asked again under the typed name.
        if (refusedSelection(conversion(plugin, ctx, selection, footnoteId).verdict, selection.notices ?? selectionNotices(null))) return;
        new NameSelectionModal(plugin, doc, { kind: "main", selection }).open();
        return;
    }
    convertMainSelection(plugin, doc, selection, ctx, footnoteId);
}

/**
 * A selection that is about to become a footnote. `from` up to (but not
 * including) `to` is the range the new reference replaces. `text` is what
 * moves into the footnote. `lead` is the whitespace swallowed in front of
 * the text: it is part of the replaced range, never part of the body. For
 * a run of whole list items, `moved` says where the reference goes
 * instead, and `from` to `to` is only taken out (movedItems).
 */
export interface ConvertedSelection {
    from: EditorPosition;
    to: EditorPosition;
    text: string;
    /** The whitespace swallowed in front of the selection by absorbLeadingSpace, or "" when there was none. The replacement still starts at `from`. */
    lead: string;
    /** The note's text from `from` to `to` when the selection was made, which the named modal checks is still there. It can hold more than `lead + text`: a quote's "> " marks on its later lines, or a table's trailing spaces. Left out when it is just those two. */
    span?: string;
    /** The notices a refusal of this conversion is told with (selectionNotices). */
    notices?: Partial<Record<GateReason, string>>;
    /** For a run of whole list items moved into the footnote: `at`, where the reference goes, at the end of the item above the run or of the paragraph introducing the list, and `span`, the note's text from there to `to` when the selection was made, which the named modal checks is still there. */
    moved?: { at: EditorPosition; span: string };
}

/** The same thing as ConvertedSelection, but for a table cell's own editor: the positions are offsets into the cell's text. */
export interface CellSelection {
    from: number;
    to: number;
    text: string;
    lead: string;
    /** The notices a refusal of this conversion is told with (selectionNotices). */
    notices?: Partial<Record<GateReason, string>>;
}

/**
 * Works out where the replacement should start, so the new reference ends
 * up snug against the text in front of it.
 *
 * A footnote reference never has a space before it (Jason's formatting
 * ruling 2026-09-08, spotted in the hero GIF: converting "range. The buoy
 * log confirms this." left behind "range. [^2]").
 *
 * So the run of spaces or tabs immediately before `ch` is swallowed, but
 * only when real prose comes before it on the same line. It is left alone
 * when what comes before is the line's block syntax, a table pipe, or
 * nothing at all. `syntaxEnd` is the column where the line's block syntax
 * ends (NoteReading.blockSyntaxEnd: quote and list markers, a task box of
 * any kind, a callout's marker, a heading's "#" marks), and a run that
 * starts before it belongs to that syntax. Stripping the space in those
 * cases would either break the structure (you would get "-[^1]", or
 * "> [!note]-[^1]", which is no callout) or achieve nothing. The reading
 * says where the syntax ends, so every kind of marker is covered without a
 * pattern of its own here (hunt 2026-10-05, pin
 * bug-selection-eats-marker-space: the pattern this replaced knew no
 * callout marker and no task box but "[ ]", "[x]", and "[X]").
 *
 * The space also stays where a reference glued to the text in front would
 * be dead and one after the space is live: after bracketed text, "Smith
 * [2020][^1]" is a reference link to Obsidian (docs/obsidian-reading-rules.md
 * D7), and a bare web address takes a reference glued to it in. Selecting
 * "argues this." in "Smith [2020] argues this." gives "Smith [2020] [^1]"
 * (Jason's ruling Q26, 2026-10-08; hunt 2026-10-08 cycle 6, cluster Z10).
 * Before, the selection was refused with the link notice. Only a
 * reference is asked about (`reference`): an inline footnote glued to "]"
 * is read before the link, so "Smith [2020]^[argues this.]" stays as it is.
 *
 * The line is read in its place in the note when `note` gives the note's
 * lines and the line's number. Read alone, a sub-bullet indented with a
 * tab or four spaces is indented code, where no reference is live either
 * way, so the space went and the result gate refused the dead reference
 * (hunt 2026-10-08 cycle 7, cluster Y9, pin
 * bug-kept-space-in-indented-sub-bullet). A table cell's text has no note
 * lines of its own, so it is read alone.
 */
export function absorbLeadingSpace(
    line: string,
    ch: number,
    syntaxEnd: number,
    reference = true,
    note?: { lines: readonly string[]; line: number },
): number {
    const before = line.slice(0, ch);
    const run = before.match(/[ \t]+$/);
    if (!run) return ch;
    const prose = before.slice(0, before.length - run[0].length);
    if (prose === "" || prose.length < syntaxEnd) return ch;
    if (prose.endsWith("|")) return ch;
    // whether a reference written at the end of `text`, in place of the
    // line, is live there
    const liveAtEnd = (text: string) => {
        const written = `${text}[^1]`;
        const reading = note ? readNote(note.lines.map((other, i) => (i === note.line ? written : other))) : readNote([written]);
        return reading.referencesOn(note?.line ?? 0).some((found) => found.start === text.length);
    };
    if (reference && !liveAtEnd(prose) && liveAtEnd(before)) return ch;
    return ch - run[0].length;
}

/**
 * Whether the selection from `from` to `to` is one line of the note, all
 * of it, and that line starts a list item or is a line of a quote's
 * paragraph, with text after its marker ("- First point", "2. Second",
 * "- [ ] task", "> One.", "> [!note] Title"; NoteReading.blockSyntaxEnd
 * says where the marker ends). A heading, a rule, or code in a quote is
 * not quote text, and is left to move whole.
 */
function wholeListItemLine(reading: NoteReading, lines: readonly string[], from: EditorPosition, to: EditorPosition): boolean {
    const line = lines[from.line] ?? "";
    const syntaxEnd = reading.blockSyntaxEnd(from.line);
    // the blocks the line belongs to, outermost first, a "^" marking the
    // ones that start on it (NoteReading.lineBlocks)
    const blocks = (reading.lineBlocks[from.line] ?? "").split(" ");
    const quoteText = blocks.includes("blockquote") && blocks[blocks.length - 1].replace("^", "") === "paragraph";
    return (
        from.line === to.line &&
        // from the line's start, or from a marker inside a quote or an item
        // ("- one" in "> - one"), but not from the middle of one ("1" of
        // "1) one" left out); from a heading's "#" it takes the heading
        (line.slice(0, from.ch).trim() === "" || (from.ch < reading.containerEnd(from.line) && /[\s>]$/.test(line.slice(0, from.ch)))) &&
        line.slice(to.ch).trim() === "" &&
        from.ch < syntaxEnd &&
        syntaxEnd < to.ch &&
        (blocks.includes("^listItem") || quoteText)
    );
}

/**
 * Whether the selection from `from` to `to` spans lines, ends at the end
 * of a line, and takes part of a list: it takes the marker of one of the
 * list's items but leaves some of the list behind (ruling Q31). What is
 * left behind can be items above or below the selection, the start of the
 * item the selection starts in, or the text of the item that a sub-list
 * the selection starts at sits under.
 *
 * So two whole items of three are refused (Q31), and so is part of one
 * item with the whole items after it, "point" in "- a point" through
 * "- b point" (Jason's ruling of 2026-10-09, run q31-partial, pin
 * spec-part-of-item-with-whole-items-selected). Every list the selection
 * takes a marker of is judged, a sub-list's and the list around it alike.
 * A selection that takes no marker stays inside one item and is that
 * item's text. A whole list, from its first marker to its end, converts as
 * whole blocks (ruling Q25), and so does a paragraph with the whole list
 * under it. A whole sub-list does not: it is part of the item it sits
 * under, and moves like any run of whole items (movedItems). Down the
 * whole-block path it kept its indent, which nests its items under its
 * first one in a footnote, and left the reference on a line of its own
 * (run sublist, 2026-10-17, pin bug-whole-sub-list-keeps-indent). A
 * selection ending inside a line is left to the result gate,
 * which refuses one that takes the next item's marker (ruling Q25).
 *
 * The note reading lists the blocks each line belongs to, outermost first,
 * with a "^" on the ones that start on that line ("^list ^listItem
 * ^paragraph" for a list's first item, "list ^listItem ^paragraph" for a
 * later one, "list" for a blank line between items). A line's lists and
 * its items pair up by depth, since every item sits in a list. The walk
 * down the selection keeps, for each depth, whether the list there started
 * inside the selection and whether the selection took one of its markers.
 */
function partOfList(reading: NoteReading, lines: readonly string[], from: EditorPosition, to: EditorPosition): boolean {
    if (from.line === to.line) return false;
    if ((lines[to.line] ?? "").slice(to.ch).trim() !== "") return false;
    const blocksOn = (line: number) => (reading.lineBlocks[line] ?? "").split(" ");
    // the lists line `line` sits in, outermost first ("list", or
    // "list.ordered" for a numbered one, each with "^" where it starts)
    const listsOn = (line: number) => blocksOn(line).filter((block) => /^\^?list(?:\.|$)/.test(block));
    const startedInside: boolean[] = [];
    const tookMarker: boolean[] = [];
    for (let line = from.line; line <= to.line; line++) {
        const lists = listsOn(line);
        const items = blocksOn(line).filter((block) => /^\^?listItem$/.test(block));
        // On its first line the selection takes what starts there only when
        // it starts in front of where the block syntax ends; the trimming
        // has already stepped it past any space there.
        const takes = line > from.line || from.ch < reading.blockSyntaxEnd(line);
        for (let depth = 0; depth < lists.length; depth++) {
            if (line === from.line || lists[depth].startsWith("^")) {
                startedInside[depth] = takes && lists[depth].startsWith("^");
                tookMarker[depth] = false;
            }
            if (!takes || items[depth] !== "^listItem") continue;
            // an item of a list that goes on above the selection
            if (!startedInside[depth]) return true;
            // an item of a sub-list that the selection starts at, under an
            // item that starts above the selection
            if (line === from.line && depth > 0 && items[depth - 1] !== "^listItem") return true;
            tookMarker[depth] = true;
        }
    }
    // an item of a list that goes on below the selection
    const below = listsOn(nextTextLine(reading, lines, to.line));
    return listsOn(to.line).some((_, depth) => tookMarker[depth] && depth < below.length && !below[depth].startsWith("^"));
}

/** Whether `line` holds nothing but the markers of the outermost `quotes` quotes. The empty line of a quote inside those is that quote's, not a blank line. */
function blankInQuotes(reading: NoteReading, lines: readonly string[], line: number, quotes: number): boolean {
    const text = lines[line] ?? "";
    return text.slice(quoteMarkersEnd(reading, line, text, quotes)).trim() === "";
}

/**
 * The first line after `line` that is not blank, or the number of lines when
 * there is none. Blank means blank in the outermost `quotes` quotes: all that
 * `line` sits in, unless told otherwise.
 */
function nextTextLine(reading: NoteReading, lines: readonly string[], line: number, quotes = quoteDepth(reading, line)): number {
    let next = line + 1;
    while (next < lines.length && blankInQuotes(reading, lines, next, quotes)) next++;
    return next;
}

/**
 * Whether the selection from `from` to the end of line `to.line` takes
 * whole blocks inside a list item or a quote, a list first: it takes the
 * marker of that list's first item, stays inside what holds the list, and
 * does not end in the middle of a list.
 */
function wholeHeldList(reading: NoteReading, lines: readonly string[], from: EditorPosition, to: EditorPosition): boolean {
    const { inside } = startOf(reading, lines, from);
    const blockOn = (line: number) => (reading.lineBlocks[line] ?? "").split(" ")[inside.length] ?? "";
    if (inside.length === 0 || !/^\^list(?:\.|$)/.test(blockOn(from.line))) return false;
    if (!sameBlocks(reading, from.line, to.line, inside.length)) return false;
    const next = nextTextLine(reading, lines, to.line);
    return !(sameBlocks(reading, to.line, next, inside.length) && /^list(?:\.|$)/.test(blockOn(next)));
}

/**
 * The selection from `from` to `to` as a run of whole list items moving
 * into a new footnote, or null when it is not one, or nothing above it can
 * hold the reference (Jason's ruling, 2026-10-17; pin
 * spec-whole-items-move-into-footnote). partOfList has already found that
 * it takes part of a list.
 *
 * A run starts at an item's marker, with only indentation before it, and
 * ends at the end of an item, so that the line after it starts the next
 * item of the same list, or the list has ended. Its items' sub-items and
 * second paragraphs come with them. The reference goes at the end of the
 * item above the run: of that item's own text, since its last sub-item's
 * text would make the footnote the sub-item's. When the run starts the
 * list, the reference ends the paragraph introducing it, the one right
 * above the list: for a sub-list, the text of the item it sits under, and
 * that holds for a whole sub-list too (pin bug-whole-sub-list-keeps-indent).
 * A list that opens the note, or sits under a heading, has none, and its
 * items stay where they are, unless they are the whole list (wholeHeldList).
 * In a quote or a callout, the items move without its "> " markers, and the
 * selection has to start after them.
 *
 * The footnote's text is the items as the note writes them, numbers and
 * task boxes kept, with a sub-list's indentation taken off. The blank
 * lines between the run and the next item go with the run; when the run
 * ends the list, the blank lines between it and the item above go
 * instead, and the blank line after the list stays.
 */
function movedItems(reading: NoteReading, lines: readonly string[], from: EditorPosition, to: EditorPosition): ConvertedSelection | null {
    const blocksOn = (line: number) => (reading.lineBlocks[line] ?? "").split(" ");
    // the lists and the items line `line` sits in, outermost first, each
    // with "^" where it starts (as in partOfList)
    const listsOn = (line: number) => blocksOn(line).filter((block) => /^\^?list(?:\.|$)/.test(block));
    const itemsOn = (line: number) => blocksOn(line).filter((block) => /^\^?listItem$/.test(block));
    const quotes = startOf(reading, lines, from).inside.filter((block) => block === "blockquote").length;
    const blank = (line: number) => blankInQuotes(reading, lines, line, quotes);
    // the depth of the list whose item starts where the selection does
    const depth = itemsOn(from.line).indexOf("^listItem");
    // in front of it, only indentation and the markers of the quotes the list is in
    if (depth === -1 || !/^[\s>]*$/.test((lines[from.line] ?? "").slice(0, from.ch))) return null;
    if (quotes !== quoteDepth(reading, from.line)) return null;
    for (let line = from.line + 1; line <= to.line; line++) {
        const lists = listsOn(line);
        if (lists.length <= depth || lists[depth].startsWith("^")) return null;
    }
    // The first line after the run that is not a blank line between items.
    // The empty line of a quote inside the last item is no such line: it is
    // part of that item, and was deleted with the run (review of 2026-12-24,
    // pin bug-selection-leaves-part-of-item-or-quote-behind).
    const next = nextTextLine(reading, lines, to.line, quotes);
    const unmarked = blocksOn(from.line).map((block) => block.replace(/^\^/, ""));
    let seen = 0;
    const listAt = unmarked.findIndex((block) => /^list(?:\.|$)/.test(block) && seen++ === depth);
    const listGoesOn = next < lines.length && sameBlocks(reading, to.line, next, listAt + 1);
    const startsList = listsOn(from.line)[depth].startsWith("^");
    // The run has to end where an item does. A whole list ends with it as
    // well; partOfList lets only a sub-list's through to here, since a
    // whole list of its own converts as whole blocks (ruling Q25).
    if (listGoesOn && itemsOn(next)[depth] !== "^listItem") return null;
    // The line whose end takes the reference: the last line of the item
    // above's own text, or the paragraph right above the list. It has to
    // sit in what the run's first line sits in, down to the item above or
    // down to the list, and be a line of a paragraph. The quote or the item
    // around them has to be the same one all the way: a paragraph in the
    // quote above introduces nothing in this one.
    const wanted = [...unmarked.slice(0, startsList ? listAt : listAt + 2), "paragraph"].join(" ");
    let above = from.line - 1;
    while (above >= 0 && (blank(above) || (!startsList && listsOn(above).length > depth + 1))) above--;
    if (above < 0 || blocksOn(above).map((block) => block.replace(/^\^/, "")).join(" ") !== wanted) return null;
    if (!sameBlocks(reading, above, from.line - 1, startsList ? listAt : listAt + 1)) return null;
    // in front of a block id, which counts only at the line's end
    // (docs/obsidian-reading-rules.md D4; ruling Q32)
    const blockId = lines[above].search(TrailingBlockId);
    const at = { line: above, ch: blockId === -1 ? lines[above].trimEnd().length : blockId };
    let first = from.line;
    if (!listGoesOn) while (first - 1 > above && blank(first - 1)) first--;
    const end = listGoesOn ? next : to.line + 1;
    // whole lines are taken out, with the line break after them, or the
    // one before them when they end the note
    const removeFrom = end < lines.length ? { line: first, ch: 0 } : { line: first - 1, ch: lines[first - 1].length };
    const removeTo = end < lines.length ? { line: end, ch: 0 } : { line: end - 1, ch: lines[end - 1].length };
    const text = textInsideContainers(lines, reading, from, { line: to.line, ch: (lines[to.line] ?? "").length }).trimEnd();
    return {
        from: removeFrom,
        to: removeTo,
        text,
        lead: "",
        // a refusal of the moved items by the result gate is told as part
        // of a list, whose advice still holds
        notices: { protected: ProtectedSelectionNotice, formatting: PartOfListNotice },
        moved: { at, span: rangeText(lines, at, removeTo) },
    };
}

/**
 * How many quotes hold both line `above` and line `below`, two lines with
 * nothing outside those quotes between them. A quote in one list item is
 * not the quote in the next item, so the count stops at an item that
 * starts on `below`.
 */
function quotesShared(reading: NoteReading, above: number, below: number): number {
    const upper = (reading.lineBlocks[above] ?? "").split(" ").map((block) => block.replace("^", ""));
    const lower = (reading.lineBlocks[below] ?? "").split(" ");
    let same = 0;
    while (same < lower.length && lower[same] === upper[same]) same++;
    return lower.slice(0, same).filter((block) => block === "blockquote").length;
}

/** How many quotes hold every line from `first` to `last` and go on above or below them. */
function quotesGoingOn(reading: NoteReading, first: number, last: number): number {
    let goingOn = Math.max(quotesShared(reading, first - 1, first), quotesShared(reading, first, last + 1));
    for (let line = first + 1; line <= last; line++) goingOn = Math.min(goingOn, quotesShared(reading, line - 1, line));
    return goingOn;
}

/**
 * Where a selection from the left margin to the end of line `to.line`
 * starts once the ">" marks of the quotes that go on above or below it are
 * left out, or null when it should stay as it is.
 *
 * It takes complete blocks of those quotes: one starts on its first line,
 * and none goes on under its last. Part of a paragraph stays as it is and
 * is refused (someWholeQuoteLines, ruling Q33), and so does a callout's
 * title with only some of what the callout holds. Quotes the selection
 * takes whole keep their marks.
 */
function startAfterQuoteMarkers(reading: NoteReading, lines: readonly string[], from: EditorPosition, to: EditorPosition): EditorPosition | null {
    const first = lines[from.line] ?? "";
    if (first.slice(0, from.ch).trim() !== "" || (lines[to.line] ?? "").slice(to.ch).trim() !== "") return null;
    const goingOn = quotesGoingOn(reading, from.line, to.line);
    if (goingOn === 0) return null;
    // the block each of the two lines belongs to, innermost, with "^" where it starts
    const own = (line: number) => (reading.lineBlocks[line] ?? "").split(" ").pop() ?? "";
    if (!own(from.line).startsWith("^")) return null;
    // the title of a callout that goes on, or of one that starts on the last line
    if (quoteDepth(reading, from.line) === goingOn && (reading.lineBlocks[from.line] ?? "").includes("calloutTitle")) return null;
    if (quotesShared(reading, to.line, to.line + 1) > goingOn) return null;
    const below = own(to.line + 1);
    if (!/^(?:\^.*|blockquote|list|list\.ordered|listItem|)$/.test(below)) return null;
    const markers = quoteMarkersEnd(reading, from.line, first, goingOn);
    // a bullet between the marks: the line starts the item that holds the quote
    if (first.slice(0, markers).split(">").length - 1 < goingOn) return null;
    return { line: from.line, ch: first.length - first.slice(markers).trimStart().length };
}

/**
 * Whether the selection from `from` to `to` spans lines and takes some
 * but not all of one quote's lines, each whole: it starts at or before a
 * quote line's marker, ends at the end of a line, stays inside the quote,
 * and the quote goes on above it or below it (ruling Q33). A callout is a
 * quote whose first line is its title, so its body lines alone count too.
 *
 * Complete blocks of the quote never get here from the left margin: their
 * selection was moved past the quote's marks (startAfterQuoteMarkers).
 */
function someWholeQuoteLines(reading: NoteReading, lines: readonly string[], from: EditorPosition, to: EditorPosition): boolean {
    if (from.line === to.line) return false;
    if ((lines[from.line] ?? "").slice(0, from.ch).trim() !== "" || from.ch >= reading.blockSyntaxEnd(from.line)) return false;
    if ((lines[to.line] ?? "").slice(to.ch).trim() !== "") return false;
    return quotesGoingOn(reading, from.line, to.line) > 0;
}

/**
 * Whether the selection from `from` to `to` spans lines and takes a
 * callout's title but leaves some of the callout: its first ">", or lines
 * under the selection. What is left would be a plain quote, and the title's
 * "[!note]" plain text in the footnote (review of 2026-12-24, pin
 * bug-selection-crosses-into-another-quote-or-item).
 */
function cutsCalloutTitle(reading: NoteReading, lines: readonly string[], from: EditorPosition, to: EditorPosition): boolean {
    if (from.line === to.line) return false;
    for (let line = from.line; line <= to.line; line++) {
        // how many blocks hold the title, the last of them the callout's quote
        const holders = (reading.lineBlocks[line] ?? "").split(" ").indexOf("^calloutTitle");
        if (holders === -1) continue;
        if (line === from.line) {
            // starting in the title's own text takes only words of it
            if (from.ch >= reading.containerEnd(line)) continue;
            if (startOf(reading, lines, from).inside.length >= holders) return true;
        }
        // a selection that ends inside a line is the result gate's to judge
        if ((lines[to.line] ?? "").slice(to.ch).trim() === "" && sameBlocks(reading, line, to.line + 1, holders)) return true;
    }
    return false;
}

/**
 * Trims whitespace off both ends of the selection and returns what is
 * left, or null when the selection held nothing but whitespace.
 *
 * The trimming walks across line breaks, because a selection spanning
 * several lines routinely begins or ends on a blank one. It also tidies
 * the full-line drag, which ends at character 0 of the NEXT line, back
 * onto the line you actually dragged.
 */
function trimSelectionEdges(
    doc: Editor,
    from: EditorPosition,
    to: EditorPosition,
): { from: EditorPosition; to: EditorPosition } | null {
    let { line: fromLine, ch: fromCh } = from;
    let { line: toLine, ch: toCh } = to;
    while (fromLine < toLine || fromCh < toCh) {
        const lineText = doc.getLine(fromLine);
        if (fromCh >= lineText.length) {
            // The line break at the end of a line counts as whitespace
            // too, so step over it to the next line.
            fromLine++;
            fromCh = 0;
            continue;
        }
        if (!/\s/.test(lineText[fromCh])) break;
        fromCh++;
    }
    while (toLine > fromLine || toCh > fromCh) {
        if (toCh === 0) {
            toLine--;
            toCh = doc.getLine(toLine).length;
            continue;
        }
        if (!/\s/.test(doc.getLine(toLine)[toCh - 1])) break;
        toCh--;
    }
    if (fromLine === toLine && fromCh === toCh) return null;
    return {
        from: { line: fromLine, ch: fromCh },
        to: { line: toLine, ch: toCh },
    };
}

/**
 * Whether the range from `from` up to `to` on line `line` touches any
 * footnote: a live reference, an empty "[^]" placeholder, or an inline
 * footnote, as the note reading finds them. It no longer refuses anything:
 * the result gate does, and this says which words a refusal is told with
 * (selectedNotice; stage 3 of the result gate design, 2026-10-08).
 *
 * Any overlap counts. Containing one whole would nest it in the new
 * footnote's body; overlapping one only partly would cut it in half. A
 * lazy label's "[^x]" is a live reference, and a selection over it nests
 * that reference into the new footnote (Kimi and Claude sweeps
 * 2026-09-13).
 *
 * An inline footnote that runs over a line break of its paragraph counts
 * as one on a single line does: a range that starts or ends inside its
 * brackets touches it, on any of its lines (hunt 2026-10-05, round 2, pin
 * bug-selection-multi-line-inline-footnote: the one-line lookup let such a
 * selection tear it in half or nest a new footnote inside it). It is the
 * lookup the press's hop uses (inlineNoteHolding, 2e58d86).
 *
 * Fakes do not count. A fake is reference-shaped text that is not really a
 * footnote, usually because it sits in code, math, or a comment.
 */
function spanTouchesFootnote(reading: NoteReading, line: number, from: number, to: number): boolean {
    if (reading.referencesOn(line).some((occurrence) => occurrence.start < to && occurrence.end > from)) return true;
    // the placeholder is no reference to the reading, so it is found on
    // the masked twin, where protected text holds none
    const masked = reading.maskedLine(line);
    for (let i = 0; (i = masked.indexOf("[^]", i)) !== -1; i += "[^]".length) {
        // an escaped "\[^]" is prose about footnotes, not a placeholder
        // (Kimi hunt cycle 5, 2026-09-16; the alert already knew)
        if (escapedAt(masked, i)) continue;
        if (i < to && i + "[^]".length > from) return true;
    }
    // one the range holds whole sits on this line; one the range starts or
    // ends inside holds that edge, wherever it opens and closes
    if (reading.inlineNotesOn(line).some((note) => note.open < to && note.close + 1 > from)) return true;
    return reading.inlineNoteHolding(line, from) !== null || reading.inlineNoteHolding(line, to) !== null;
}

/**
 * How the selection stands to any table: "none" when neither edge cuts
 * into one, "whole" when it is one table edge to edge, "cuts" when it
 * takes only PART of a table. A whole table is taken with its indent and
 * the spaces after its last row; a selection that cuts one is refused by
 * the result gate, told as cutting through the table (selectedNotice). It
 * refused such a selection itself until stage 3 of the result gate design
 * (2026-10-08), and so it refused two whole tables in one selection, which
 * the gate passes (Jason's ruling on list A).
 *
 * An edge landing on a table row cuts, unless both edges sit inside the
 * same cell of the same row, because text within one cell converts fine.
 * A table held whole passes: with other text around it in the selection
 * ("none"), or with the edges exactly on its first and last rows ("whole";
 * Jason's ruling, sheet 05, 2026-09-09; it used to be refused on the
 * belief that a table cannot begin on the label line, and Obsidian renders
 * one that does).
 */
function tableVerdict(
    ctx: DocContext,
    from: EditorPosition,
    to: EditorPosition,
): "none" | "whole" | "cuts" {
    const rows = ctx.reading().tableRowLines;
    if (!rows[from.line] && !rows[to.line]) return "none";
    if (from.line !== to.line) {
        // A table held whole, edge to edge on its first and last rows,
        // converts (Jason's ruling, sheet 05, 2026-09-09). The edges are
        // judged against the rows' text, not their raw length: the
        // selection arrives trimmed, so a last row ending in trailing
        // spaces, or a table indented a space or two, used to be refused
        // with advice that could not be followed (Claude sweep
        // 2026-09-13).
        const first = ctx.lines[from.line];
        const last = ctx.lines[to.line];
        // An edge that stands at a table's own start or end leaves none of
        // the table behind, whatever else the selection takes. It counted as
        // a cut, so the last items of a list with a whole table under them
        // skipped the check for part of a list (Jason's ruling, 2026-12-24,
        // pin spec-whole-blocks-of-quote-from-left-margin).
        // A start among the marks in front of the table has to fall between
        // two of them: "0." of "10." is part of one, and so is a task's box
        // without its bullet (review of 2026-12-24, pin
        // bug-whole-table-selected-loses-or-keeps-marker).
        const containerEnd = ctx.reading().containerEnd(from.line);
        const betweenMarks = from.ch >= containerEnd ? first.slice(containerEnd, from.ch).trim() === "" : WholeMarkers.test(first.slice(0, from.ch)) && WholeMarkers.test(first.slice(from.ch, containerEnd));
        const startsClean = !rows[from.line] || (!rows[from.line - 1] && betweenMarks);
        const endsClean = !rows[to.line] || (!rows[to.line + 1] && to.ch >= last.trimEnd().length);
        if (!startsClean || !endsClean) return "cuts";
        return rows.slice(from.line, to.line + 1).every(Boolean) ? "whole" : "none";
    }
    // The row of dashes under the header is not cell text, whichever cell
    // it sits in: converting it ends the table (Kimi sweep 2026-09-13).
    if (isTableDelimiterRow(ctx.lines[from.line] ?? "")) return "cuts";
    return tableRowCellSpans(ctx.lines[from.line] ?? "").some(
        (span) => span.from <= from.ch && to.ch <= span.to,
    )
        ? "none"
        : "cuts";
}

/** Where the reference that replaces a whole table selected from `from` goes on the table's first line: after the quotes and items the selection leaves standing, or at the line's start when there are none. */
function tableStart(reading: NoteReading, lines: readonly string[], from: EditorPosition): number {
    if (from.ch >= reading.containerEnd(from.line)) return reading.containerEnd(from.line);
    return startOf(reading, lines, from).inside.length === 0 ? 0 : from.ch;
}

/** Runs spanTouchesFootnote over every line of a trimmed selection, so a selection spanning lines is checked the same way a single-line one is. */
function selectionTouchesFootnote(
    ctx: DocContext,
    from: EditorPosition,
    to: EditorPosition,
): boolean {
    for (let line = from.line; line <= to.line; line++) {
        const lineText = ctx.lines[line] ?? "";
        const start = line === from.line ? from.ch : 0;
        const end = line === to.line ? to.ch : lineText.length;
        if (spanTouchesFootnote(ctx.reading(), line, start, end)) {
            return true;
        }
    }
    return false;
}

/**
 * Whether every line after `first`, through `last`, carries on the
 * paragraph that line `first` is in: no block starts on any of them, and
 * none is blank. The reading marks the line a block starts on with a "^"
 * in front of the block's kind ("list ^listItem ^paragraph"); a line that
 * carries the paragraph on has none ("list listItem paragraph").
 */
function carriesOnParagraph(reading: NoteReading, first: number, last: number): boolean {
    for (let line = first + 1; line <= last; line++) {
        const kinds = reading.lineBlocks[line] ?? "";
        if (!kinds.endsWith("paragraph") || kinds.split(" ").some((kind) => kind.startsWith("^"))) return false;
    }
    return true;
}

/** Whether `from` sits inside the quote markers of a line that carries on a paragraph begun above it. */
function startsInLaterQuoteMarker(reading: NoteReading, lines: readonly string[], from: EditorPosition): boolean {
    const syntax = reading.blockSyntaxEnd(from.line);
    if (from.ch >= syntax || !(lines[from.line] ?? "").slice(0, syntax).includes(">")) return false;
    return from.line > 0 && carriesOnParagraph(reading, from.line - 1, from.line);
}

/**
 * Whether the selection from `from` to the end of line `to.line` takes only
 * the first part of a quote that starts inside it: more of that quote's text
 * is left below. The quote would be cut in two, half of it in the footnote
 * (review of 2026-12-24, pin
 * bug-selection-leaves-part-of-item-or-quote-behind).
 */
function cutsLaterQuote(reading: NoteReading, lines: readonly string[], from: EditorPosition, to: EditorPosition): boolean {
    if (from.line === to.line || (lines[to.line] ?? "").slice(to.ch).trim() !== "") return false;
    const next = nextTextLine(reading, lines, to.line);
    return containersOn(reading, to.line).some(
        (block, i) => block === "blockquote" && !sameBlocks(reading, from.line, to.line, i + 1) && sameBlocks(reading, to.line, next, i + 1),
    );
}

/** Whether `from` sits in a task's checkbox, from its "[" up to its "]". */
function startsInTaskBox(reading: NoteReading, lines: readonly string[], from: EditorPosition): boolean {
    const syntax = (lines[from.line] ?? "").slice(0, reading.containerEnd(from.line)).trimEnd();
    return from.ch >= syntax.length - 3 && from.ch < syntax.length && /(?:^|[ \t>])(?:[-*+]|\d{1,9}[.)])[ \t]+\[.\]$/.test(syntax);
}

/**
 * The text between `from` and `to`, as rangeText gives it but without what
 * the quotes and list items the selection starts inside put in front of
 * each later line: a quote's marker ("> ") and an item's indent. They go
 * for as long as those quotes and items go on.
 *
 * The selection starts inside a quote or an item when it leaves that one's
 * marker out on its first line. One whose marker it takes, or that starts
 * further down, is part of the text and keeps its markers, and so does a
 * ">" or an indent that belongs to code. An item's indent used to stay, on
 * every line but the first: code showed it, and a tab's worth of it kept
 * the closing fence from closing (pin
 * bug-selection-in-list-item-keeps-item-indent, 2026-12-24).
 *
 * An indented block leaves its own indent behind too, on every line and not
 * only on the first: "  - one" over "  - two" is one list, and with the
 * second line's spaces kept it was a list inside a list (review of
 * 2026-12-24, pin bug-indented-block-selected-shifts-its-later-lines). Each
 * block gives up at most what its own first line has, so code whose fence
 * stands further left than the selection's start keeps every space.
 */
function textInsideContainers(lines: readonly string[], reading: NoteReading, from: EditorPosition, to: EditorPosition): string {
    if (from.line === to.line) return rangeText(lines, from, to);
    const first = lines[from.line] ?? "";
    const { inside, indent } = startOf(reading, lines, from);
    const quotes = inside.filter((block) => block === "blockquote").length;
    // how many columns in from its quotes the selection starts, when only
    // spaces stand before it; in the middle of a line, where its item's text begins
    const before = first.slice(quoteMarkersEnd(reading, from.line, first, quotes), from.ch);
    const startsLine = /^[ \t]*$/.test(before);
    let startColumn = startsLine ? Math.max(columnsOf(before), itemTextColumn(reading, lines, from.line, inside)) : indent;
    let shift = startsLine ? Math.min(startColumn, ownIndent(reading, lines, from.line, quotes)) : startColumn;
    // How many of them every line so far has stayed inside. A line that
    // leaves one ends it for the lines below as well: a quote further down
    // is another quote.
    let goingOn = inside.length;
    const parts = [first.slice(from.ch)];
    for (let line = from.line + 1; line <= to.line; line++) {
        const whole = lines[line] ?? "";
        const end = line === to.line ? to.ch : whole.length;
        const here = containersOn(reading, line);
        const wasIn = goingOn;
        while (inside.slice(0, goingOn).some((block, i) => here[i] !== block)) goingOn--;
        const quotesOn = inside.slice(0, goingOn).filter((block) => block === "blockquote").length;
        const markers = quoteMarkersEnd(reading, line, whole, quotesOn);
        // Out of a quote and back in the item around it, the lines leave
        // that item's indent behind. With it kept, a code block four columns
        // in showed its fences as text in the footnote (review of
        // 2026-12-24, pin bug-selection-leaves-part-of-item-or-quote-behind).
        if (goingOn < wasIn) startColumn = itemTextColumn(reading, lines, from.line, inside.slice(0, goingOn));
        // a block right inside them that starts here sets its own shift
        const block = (reading.lineBlocks[line] ?? "").split(" ")[goingOn] ?? "";
        if (goingOn < wasIn || block.startsWith("^") || (block === "blockquote" && !sameBlocks(reading, line - 1, line, goingOn + 1))) {
            shift = Math.min(startColumn, ownIndent(reading, lines, line, quotesOn));
        }
        let start = indentEnd(whole.slice(0, reading.containerEnd(line)), markers, shift);
        // past the item's own indent only spaces go: a tab there can be text
        while (whole[start] === " " && columnsOf(whole.slice(markers, start)) < shift) start++;
        parts.push(whole.slice(Math.min(start, end), end));
    }
    return parts.join("\n");
}

/** How many columns of indent, counted from its `quotes` quotes, the block that starts on `line` can lose without its text changing. In indented code and HTML, the spaces past the indent of the item it sits in are text. */
function ownIndent(reading: NoteReading, lines: readonly string[], line: number, quotes: number): number {
    const text = lines[line] ?? "";
    const markers = quoteMarkersEnd(reading, line, text, quotes);
    const block = (reading.lineBlocks[line] ?? "").split(" ").pop() ?? "";
    const spacesAreText = block === "^html" || (block === "^code" && !/^(?:`{3}|~{3})/.test(text.slice(markers).trimStart()));
    const upTo = spacesAreText ? Math.max(markers, reading.containerEnd(line)) : text.length;
    return columnsOf(/^[ \t]*/.exec(text.slice(markers, upTo))?.[0] ?? "");
}

/**
 * The quotes, lists, and list items that a selection from `from` starts
 * `inside`, outermost first: all its first line sits in, less those whose
 * marker the selection takes, a list item together with the list around
 * it. When the innermost is a list item, `indent` is how many columns in
 * its text begins (itemIndent), and otherwise 0.
 */
function startOf(reading: NoteReading, lines: readonly string[], from: EditorPosition): { inside: string[]; indent: number } {
    const first = lines[from.line] ?? "";
    const syntaxEnd = reading.containerEnd(from.line);
    const inside = containersOn(reading, from.line);
    const taken = TakenMarkers.exec(first.slice(from.ch, Math.max(from.ch, syntaxEnd)))?.[0].match(/>|[-*+]|\d+[.)]/g)?.length ?? 0;
    for (let marker = 0; marker < taken; marker++) if (inside.pop() === "listItem") inside.pop();
    return { inside, indent: inside[inside.length - 1] === "listItem" ? itemIndent(first.slice(0, Math.min(from.ch, syntaxEnd))) : 0 };
}

/** A text made of nothing but whole markers of quotes and list items, a task's checkbox with its bullet, and the spaces around them. */
const WholeMarkers = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[.\])?(?=[ \t]|$)))*[ \t]*$/;

/** The markers of quotes and list items at the start of a text, a task's checkbox and a callout's "[!note]" left out. */
const TakenMarkers = /^(?:[ \t]*(?:>|[-*+](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$)))*/;

/** The quotes, lists, and list items that `line` sits in, outermost first, without the reading's "^", which marks one that starts on the line. */
function containersOn(reading: NoteReading, line: number): string[] {
    return (reading.lineBlocks[line] ?? "")
        .split(" ")
        .map((block) => block.replace("^", ""))
        .filter((block) => ["blockquote", "list", "list.ordered", "listItem"].includes(block));
}

/**
 * How many columns in from its quotes a list item's text begins, read off
 * `before`, what stands in front of the text on one of the item's lines:
 * the item's marker with the space after it, or its indent. A task's
 * checkbox is no part of it: the item's other lines begin below the box.
 */
function itemIndent(before: string): number {
    const afterQuotes = before.replace(/^.*> ?/, "");
    return columnsOf(/^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*/.exec(afterQuotes)?.[0] ?? "");
}

/**
 * How many columns in from its quotes the text of a list item begins, or 0
 * when the innermost of `inside` is no list item. `inside` is the outermost
 * blocks that `line` sits in. It is read off the line the item starts on:
 * `line` itself may stand at the left margin, as a paragraph's later lines
 * can (a "lazy" line).
 */
function itemTextColumn(reading: NoteReading, lines: readonly string[], line: number, inside: readonly string[]): number {
    const depth = inside.length - 1;
    if (inside[depth] !== "listItem") return 0;
    let start = line;
    while (start > 0 && (reading.lineBlocks[start] ?? "").split(" ")[depth] !== "^listItem") start--;
    const quotes = inside.filter((block) => block === "blockquote").length;
    return itemIndent((lines[start] ?? "").split(">").slice(0, quotes + 1).join(">"));
}

/** The column in `text` where an indent of `columns` columns that begins at `start` ends, or where the spaces and tabs run out. A tab that reaches past it goes whole, as each line indented with tabs has it. */
function indentEnd(text: string, start: number, columns: number): number {
    let end = start;
    while (/[ \t]/.test(text[end] ?? "") && columnsOf(text.slice(start, end)) < columns) end++;
    return end;
}

/** How many columns `text` takes up, a tab reaching to the next multiple of four. */
function columnsOf(text: string): number {
    let columns = 0;
    for (const char of text) columns += char === "\t" ? 4 - (columns % 4) : 1;
    return columns;
}

/** The text between `from` and `to`, lines joined with "\n". This is a stand-in for the editor's own getRange that also works against the fake editor the tests use. */
function rangeText(
    lines: readonly string[],
    from: EditorPosition,
    to: EditorPosition,
): string {
    if (from.line === to.line) {
        return (lines[from.line] ?? "").slice(from.ch, to.ch);
    }
    const parts = [(lines[from.line] ?? "").slice(from.ch)];
    for (let i = from.line + 1; i < to.line; i++) parts.push(lines[i] ?? "");
    parts.push((lines[to.line] ?? "").slice(0, to.ch));
    return parts.join("\n");
}

/**
 * Turns `text` into a definition body.
 *
 * The first line goes on the label line itself. Every line after it
 * becomes a continuation line, indented four spaces. That is the shape the
 * note reading, the jump commands, and Obsidian's own renderer all read as
 * one footnote with several paragraphs.
 *
 * A line holding only whitespace becomes exactly four spaces. The reading
 * and the renderer both treat a whitespace-only line as blank, so it still
 * separates the paragraphs, but on screen it lines up with the
 * continuation indent instead of sitting ragged (Jason's ask, 2026-08-21).
 */
function indentDefinitionBody(text: string): string {
    // A first line that opens a code fence starts on the line after the
    // label, indented like the rest. Obsidian itself renders "[^1]: ```"
    // with an indented closer as a code block, but the hand-written scanner
    // the plugin read notes with until the runtime swap (2026-10-03) did not,
    // and every definition below it turned into code (Jason's report, sheet
    // 04, 2026-09-09). The note reading reads both shapes as Obsidian does,
    // so this is now only the shape the plugin writes. Every other block
    // construct - a heading, a table row, a list item, a quote, a rule, a
    // math block - renders on the label line in Obsidian (checked
    // 2026-09-09/10), so it stays there.
    const body = startsWithFence(text) ? `\n${text}` : text;
    return body
        .split("\n")
        .map((line, i) =>
            i === 0 ? line : line.trim() === "" ? "    " : `    ${line}`,
        )
        .join("\n");
}

/** Whether the first line of a selection opens a code fence. */
function startsWithFence(text: string): boolean {
    return /^ {0,3}(?:`{3,}|~{3,})/.test(text.split("\n")[0]);
}

/**
 * The modal's validation: the reason `name` cannot name the selection's
 * new footnote, or null when it can.
 *
 * A name that already has a definition is refused. The selected text needs
 * somewhere to live, and merging duplicate definitions is the merge rule's
 * job, not something creation should do behind your back.
 *
 * A name carried only by orphaned references is welcome, though. Those
 * references have no definition, and defining the name heals them.
 */
function namedSelectionProblem(
    doc: Editor,
    name: string,
    ctx: DocContext = docContext(doc),
): string | null {
    const problem = footnoteNameProblem(name);
    if (problem !== null) return problem;
    if (idListIncludes(listExistingFootnoteDefinitions(doc, ctx), name)) {
        return nameAlreadyUsed(name);
    }
    return null;
}

/**
 * The named conversion the modal runs when you submit it. Exported so the
 * unit tests can call it, since the modal itself is DOM work they cannot
 * reach.
 *
 * It checks the name against the document as it stands right now, then
 * confirms the selection it captured still holds the same text, because
 * the note can change while the modal sits open. Then it converts under
 * `name`, exactly as the numbered command would.
 *
 * It returns a problem string to show inside the modal, which stays open,
 * or null when the press is settled: either converted, or refused with a
 * notice of its own.
 */
export function convertSelectionToNamed(
    plugin: FootnotePlugin,
    doc: Editor,
    selection: ConvertedSelection,
    name: string,
): string | null {
    const ctx = docContext(doc);
    const problem = namedSelectionProblem(doc, name, ctx);
    if (problem !== null) return problem;
    // moved list items are checked from where the reference goes
    const captured = selection.moved?.span ?? selection.span ?? selection.lead + selection.text;
    if (selection.to.line >= doc.lineCount() || rangeText(ctx.lines, selection.moved?.at ?? selection.from, selection.to) !== captured) {
        showNotice(SelectionChangedNotice, 8000);
        return null;
    }
    convertMainSelection(plugin, doc, selection, ctx, name);
    return null;
}

/** The same as convertSelectionToNamed, but for a selection inside a table cell's own editor. */
export function convertCellSelectionToNamed(
    plugin: FootnotePlugin,
    doc: Editor,
    cell: TableCellEditor,
    selection: CellSelection,
    name: string,
    cursorPosition?: EditorPosition,
): string | null {
    const problem = namedSelectionProblem(doc, name);
    if (problem !== null) return problem;
    const cellText = cell.state.doc.toString();
    if (cellText.slice(selection.from, selection.to) !== selection.lead + selection.text) {
        showNotice(SelectionChangedNotice, 8000);
        return null;
    }
    convertCellSelection(plugin, doc, cell, selection, cursorPosition, name);
    return null;
}

/**
 * The main editor's single usable selection, turned the right way round so
 * that `from` never comes after `to`.
 *
 * Returns null when nothing is selected, and "multi" when the selection
 * cannot be converted because there are several separate stretches of it:
 * one footnote cannot stand in for several disconnected pieces of text.
 *
 * A selection spanning lines is usable, and has been since 2026-08-19;
 * such a selection becomes a definition with several paragraphs.
 */
function normalizedMainSelection(
    doc: Editor,
): { from: EditorPosition; to: EditorPosition } | "multi" | null {
    const all = doc.listSelections();
    const ranges = all.filter(
        (range) => comparePositions(range.anchor, range.head) !== 0,
    );
    if (ranges.length === 0) return null;
    // One real selection plus one or more bare extra carets (shift-drag,
    // then Alt-click somewhere else) is just as ambiguous as two real
    // selections. The press used to convert the selection and quietly
    // throw the extra caret away, which is exactly the silent drop the
    // multi-caret press exists to prevent (hunt 2026-08-25,
    // bug-mixed-selection-extra-caret-dropped).
    if (ranges.length > 1 || all.length > ranges.length) return "multi";
    let from = ranges[0].anchor;
    let to = ranges[0].head;
    if (comparePositions(from, to) > 0) [from, to] = [to, from];
    return { from, to };
}

// The inline version: the selection is wrapped as "^[…]" where it sits,
// and the caret lands after the closing bracket. Single-line selections
// only; a selection spanning lines was already sent elsewhere at the entry
// point (2026-08-20).
//
// The content cleaner, shared with the paste key, collapses runs of
// whitespace and escapes unbalanced brackets, so that a bracket in your
// text cannot end the wrapper early.
//
// Then the result gate judges the note as the conversion leaves it, as it
// judges insertInlineText's. The new inline footnote must read as one
// whole, and the selection's removal must leave the rest of the note
// reading as it did. A refusal speaks in the selection's words, "the
// selection cuts through ... select all of it or none of it", never the
// caret's: what the user did was select, and that advice is the fix
// (Claude sweep 2026-09-13, a drag over one "%%" delimiter without its
// partner).
function convertMainSelectionToInline(
    plugin: FootnotePlugin,
    doc: Editor,
    selection: ConvertedSelection,
    ctx: DocContext,
    notices: Partial<Record<GateReason, string>>,
): void {
    const text = `^[${sanitizeInlineFootnoteContent(selection.text)}]`;
    const simulated = simulateChanges(ctx.lines, [{ from: selection.from, to: selection.to, text }]);
    const verdict = judgeEdit(ctx.lines, simulated, { created: [{ kind: "inline", text, at: [selection.from] }] }, ctx.reading());
    if (refusedSelection(verdict, notices)) return;
    const after = { line: selection.from.line, ch: selection.from.ch + text.length };
    moveCursorAndSetJumpPoint(doc, selection.from, after, plugin, [
        { from: selection.from, to: selection.to, text },
    ]);
}

// The version that puts the text in a definition. Both the numbered key
// (which mints the next free number) and the named modal (which uses the
// name you typed) come through here. The selection is replaced by
// "[^name]" and the text moves into that footnote's definition body. The
// press then lands in the popup or jumps to the definition, whichever the
// settings say, exactly as createAutonumFootnote does.
//
// The result gate's verdict matters more here than for a plain insertion,
// for two reasons. Deleting the selection can leave a construct hanging
// open, when its closing delimiter was part of what you selected. And the
// body carries whatever text you selected onto the definition line, which
// could be anything.
function convertMainSelection(
    plugin: FootnotePlugin,
    doc: Editor,
    selection: ConvertedSelection,
    ctx: DocContext,
    footnoteId: string,
): void {
    const { body, plan, verdict } = conversion(plugin, ctx, selection, footnoteId);
    if (refusedSelection(verdict, selection.notices ?? selectionNotices(null))) return;

    landDefinitionBackedInsertion({
        plugin,
        doc,
        changes: plan.changes,
        origin: selection.moved?.at ?? selection.from,
        footnoteId,
        definitionCursor: plan.cursor,
        afterReference: plan.edits[0].end,
        // A conversion creates a footnote, so the landing runs the same
        // after-creation lint that every other creation press gets (Jason
        // asked for that parity on 2026-08-25). The seeded body is how the
        // lint finds the new definition again after it has renumbered it
        // and moved it to the bottom. The usual trick, looking for the one
        // empty definition, cannot work here because a converted definition
        // is never empty. Without the seeded body the caret was left on
        // whatever text the lint's replacement put at its old spot (Jason's
        // report, 2026-08-26).
        seededBody: body,
    });
}

/**
 * The conversion of `selection` into the footnote `footnoteId`, worked
 * out: the definition's `body`, the `plan` that replaces the selection with
 * the reference and appends the definition, and the result gate's
 * `verdict` on the note that leaves.
 */
function conversion(plugin: FootnotePlugin, ctx: DocContext, selection: ConvertedSelection, footnoteId: string) {
    // A selection spanning lines becomes a body with several paragraphs:
    // continuation lines indented four spaces under the label
    // (2026-08-19). A selection that starts in the line's text is plain text,
    // and stays plain on the label line (plainOnLabelLine). One that takes a
    // list's own marker with it, or moved list items, is a list, and stays one.
    const startsInText = selection.moved === undefined && ctx.reading().blockSyntaxEnd(selection.from.line) <= selection.from.ch + selection.lead.length;
    const body = indentDefinitionBody(startsInText ? plainOnLabelLine(selection.text) : selection.text);
    // Moved list items leave their lines, and the reference goes at the end
    // of the line above them (movedItems). When that is where the lines
    // taken out begin, the two make one edit, as they do for any other
    // selection, whose reference goes where the selection was.
    const at = selection.moved?.at ?? selection.from;
    const reference = referenceText(footnoteId);
    const edits =
        at.line === selection.from.line
            ? [{ from: at, to: selection.to, text: reference + ctx.lines[at.line].slice(at.ch, selection.from.ch) }]
            : [
                  { from: at, to: at, text: reference },
                  { from: selection.from, to: selection.to, text: "" },
              ];
    // The definition is planned against the note with the selection
    // already replaced (see planDefinitionAppend), so a section heading
    // the selection swallows is simply gone, and nothing the append does
    // can land inside the replaced stretch (the property-test find of
    // 2026-09-09, a drag across "# Footnotes", used to need a rule of its
    // own for that).
    const plan = planDefinitionAppend({
        lines: ctx.lines,
        edits,
        footnoteId,
        plugin,
        body,
    });
    // The gate's verdict, as createAutonumFootnote asks for it, for a body
    // that was filled in ahead of time and may span lines: the new
    // definition has to take in every one of those continuation lines.
    // The gate is told the stretch the reference replaces, so it reads
    // what is left of the selection's last line off the note, and never
    // guesses it from the lines' text (pin
    // bug-selection-into-next-bullet-ending-alike-converts).
    //
    // Moved list items are told as the user's own text instead, taken out
    // where they were and written into the footnote after its label, as a
    // cut and its paste are. Taken out, the first items of a list leave the
    // next one to start it, as the editor's own cut does; told only as
    // taken out, code in an item read as code made out of nothing in the
    // footnote.
    const movedText = selection.moved !== undefined;
    const written = { from: { line: plan.labelLine, ch: plan.final[plan.labelLine].length - body.split("\n")[0].length }, to: plan.cursor };
    const verdict = judgeEdit(
        ctx.lines,
        plan.final,
        {
            created: [
                {
                    kind: "footnote",
                    name: footnoteId,
                    references: [plan.edits[0].start],
                    definition: { line: plan.labelLine, lines: body.split("\n").length },
                    replaced: movedText ? undefined : { from: selection.from, to: selection.to },
                },
            ],
            removedText: movedText ? [{ from: selection.from, to: selection.to }] : undefined,
            insertedText: movedText ? [...plan.heading, written] : plan.heading,
        },
        ctx.reading(),
    );
    return { body, plan, verdict };
}

// The definition-backed version for a table cell you are actively
// editing. Both the numbered key and the named modal use it. The
// reference replaces the cell selection through the cell's own editor,
// while the pre-filled definition is appended outside the table. This
// mirrors createAutonumFootnote's cell branch, including its promise
// about refusals: the definition is judged before the cell is written,
// and when the result gate refuses the cell replacement, no orphaned
// definition may be left behind.
function convertCellSelection(
    plugin: FootnotePlugin,
    doc: Editor,
    cell: TableCellEditor,
    selection: CellSelection,
    cursorPosition: EditorPosition | undefined,
    footnoteId: string,
): void {
    const footnoteReference = referenceText(footnoteId);
    const notices = selection.notices ?? selectionNotices(null);
    // A cell's text holds no block syntax, so it is always plain text.
    const body = plainOnLabelLine(selection.text);
    if (refusedSelection(definitionAppendVerdict(plugin, doc, footnoteId, body.split("\n").length, body), notices)) return;
    if (
        !replaceInTableCell(cell, footnoteReference, selection.from, selection.to, footnoteReference.length, docContext(doc).reading().linkLabels, {
            body,
            notices,
        })
    ) {
        return;
    }
    // The cell editor has written the reference back into the row by now,
    // and when that row is the note's LAST line the append point moved
    // with it: the context built above still holds the old row, and the
    // append landed inside the new one, splitting the reference and the
    // row (Kimi hunt cycle 3, 2026-09-16; the numbered cell press had the
    // same bug, sheet 05). So the note is read again here.
    const plan = planDefinitionAppend({ lines: docLines(doc), edits: [], footnoteId, plugin, body });
    landCellDefinitionAppend({
        plugin,
        doc,
        definitionChanges: plan.changes,
        origin: cursorPosition ?? doc.getCursor(),
        footnoteId,
        definitionCursor: plan.cursor,
    });
}

/** What the name modal will convert when you submit it: the selection it captured, either from the main editor or from a table cell. */
type NamedSelectionTarget =
    | {
          kind: "main";
          selection: ConvertedSelection;
      }
    | {
          kind: "cell";
          cell: TableCellEditor;
          selection: CellSelection;
          cursorPosition?: EditorPosition;
      };

// A single text box for the footnote's name. Enter, or the Create button,
// converts the captured selection under whatever you typed. A name that is
// invalid, or one that is already taken, shows its reason inside the modal
// and leaves it open. This is the same shape as the rename and set-prefix
// modals. The validation and the conversion itself live in the exported
// functions above; what follows is just the wiring.
// Stryker disable all: this is modal DOM running against the live app.
// The unit tests cannot reach it, so the smoke tests cover it instead
// (the same policy RenameFootnoteModal follows).
class NameSelectionModal extends ValidatedTextModal {
    private plugin: FootnotePlugin;
    private doc: Editor;
    private target: NamedSelectionTarget;
    // the tab the dialog opened over, and the note it showed then (see submit)
    private mdView: MarkdownView | null;
    private file: TFile | null | undefined;

    constructor(plugin: FootnotePlugin, doc: Editor, target: NamedSelectionTarget) {
        super(plugin.app, {
            title: "Name the footnote",
            fieldName: "Name",
            fieldDesc: `Replaces the selection with "[^name]" and moves the selected text into that footnote's definition.`,
            buttonText: "Create",
            placeholder: "Smith2019",
        });
        this.plugin = plugin;
        this.doc = doc;
        this.target = target;
        this.mdView = plugin.app.workspace.getActiveViewOfType(MarkdownView);
        this.file = this.mdView?.file;
    }

    onOpen() {
        // Register a small closure rather than `this`. submit() is
        // protected, and the one thing the registry needs is the ability
        // to call it. Only this modal takes part in the active-modal
        // arrangement; the base class knows nothing about it.
        registerActiveNameModal({
            submit: () => {
                this.submit();
            },
        });
        // The registry above only helps the command palette and
        // executeCommandById. A real keypress never reaches a global
        // hotkey while a modal is open, because the modal's scope owns the
        // keyboard (Jason's report 2026-08-22: "the dialog still only
        // closes with Enter").
        //
        // So register the commands' own key combinations on this scope:
        // the very keys that create footnotes now submit the modal. The
        // command ids come from the plugin's own registration, never from
        // a second list kept by hand, and Obsidian's Scope does the
        // matching, which is the one mechanism it offers for this.
        for (const commandId of this.plugin.editorCommandIds) {
            for (const hotkey of commandHotkeys(this.plugin.app, commandId)) {
                this.scope.register([...hotkey.modifiers], hotkey.key, (evt) => {
                    evt.preventDefault();
                    this.submit();
                    return false;
                });
            }
        }
        super.onOpen();
    }

    protected submit() {
        const name = this.value.trim();
        if (name === "") {
            this.close();
            return;
        }
        // the tab may show another note by now, and that note can hold the
        // same words in the same place, so nothing is written then (the same
        // check as the Rename footnote dialog's, pin
        // bug-dialog-writes-to-the-next-note)
        if (this.mdView?.file !== this.file) {
            this.close();
            showNotice(SelectionChangedNotice, 8000);
            return;
        }
        const problem =
            this.target.kind === "main"
                ? convertSelectionToNamed(
                      this.plugin,
                      this.doc,
                      this.target.selection,
                      name,
                  )
                : convertCellSelectionToNamed(
                      this.plugin,
                      this.doc,
                      this.target.cell,
                      this.target.selection,
                      name,
                      this.target.cursorPosition,
                  );
        if (problem !== null) {
            this.showProblem(problem);
            return;
        }
        this.close();
    }

    onClose() {
        registerActiveNameModal(null);
        super.onClose();
    }
}
// Stryker restore all
