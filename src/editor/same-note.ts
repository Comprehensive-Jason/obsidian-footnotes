import { type Editor, MarkdownView } from "obsidian";

import type FootnotePlugin from "../main";

// Some commands work out what to write, then wait for the clipboard, then
// write. In between, a link can open another note in the same tab, and a sync
// tool or fast typing can change the text. Obsidian keeps one editor for a tab
// and swaps the text in it, so the editor alone cannot tell the two notes
// apart, and a plan made before the wait would then be written into the wrong
// note or the wrong place (review of 2026-12-24, pin
// bug-paste-inline-writes-by-an-old-plan).

/**
 * Remembers the pane you are in, the note `doc` shows there, and its text, as
 * they are now. Call what it returns after the wait: it says whether all three
 * are still the same. The pane counts because the same note can be open in two
 * of them, each with its own caret. Every pane has an editor of its own, so
 * that is what tells them apart.
 *
 * The file itself is compared, not its path, because Obsidian keeps the same
 * file object when a note is moved or renamed.
 */
export function rememberNote(plugin: FootnotePlugin, doc: Editor): () => boolean {
    const active = () => plugin.app.workspace.getActiveViewOfType(MarkdownView);
    const editor = active()?.editor;
    const file = active()?.file;
    const text = doc.getValue();
    return () => active()?.editor === editor && active()?.file === file && doc.getValue() === text;
}
