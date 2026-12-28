import { describe, expect, it } from "vitest";
import { TFile } from "obsidian";
import type { Vault } from "obsidian";

import { type PopupPiece, withPopupPiece, writePopupPieceToDisk } from "../../src/commands/popup-embed-writes";

// BUG (the note changes on its own): popup text that starts with a space
// gained one more space after the label each time the popup saved it into a
// note that something else had changed as well. The plugin took the popup's
// own space for the one after the label, left it standing, and put the text
// in behind it, space and all (seen in real Obsidian 1.16.2, 2026-12-27).

describe("popup text that starts with a space", () => {
    const note = (text: string) => `Alpha[^1] bravo\n\n[^1]:${text}\n\nLast line.`;
    const piece = (section: string, inFile: string, label = "[^1]: "): PopupPiece => ({ section, inFile, label });

    it.each([
        ["saved again as it is", "  source", piece(" source", " source"), "  source"],
        ["saved with more typed after it", "  source", piece(" source two", " source"), "  source two"],
        ["saved once the space is taken out", "  source", piece("source", " source"), " source"],
        ["the space typed in front of saved text", " source", piece(" source", "source"), "  source"],
        ["only a space so far", "  ", piece(" x", " "), "  x"],
        ["a tab", " \tsource", piece("\tsource", "\tsource"), " \tsource"],
        ["a label with two spaces after it", "   source", piece(" source", " source", "[^1]:  "), "   source"],
        // here the two spaces were there before the popup opened
        ["no space of its own", "  source", piece("source two", "source", "[^1]:  "), "  source two"],
        // a formatter took the popup's space: the popup puts it back
        ["its space taken out by something else", " source", piece(" source two", " source"), "  source two"],
    ])("%s", async (_, before, popup, after) => {
        expect(withPopupPiece(note(before), "1", popup)).toBe(note(after));
        let disk = note(before);
        const vault = {
            process: (_file: TFile, change: (data: string) => string) => Promise.resolve((disk = change(disk))),
        } as unknown as Vault;
        await writePopupPieceToDisk(vault, new TFile(), "1", popup);
        expect(disk).toBe(note(after));
    });

    // a line from outside, under a quoted footnote, is no part of it, even
    // when the popup's next text happens to read the same
    it.each(["\n", "\r\n"])("leaves a line under the footnote alone (line breaks %j)", (eol) => {
        const quoted = (text: string) => `Text[^1].\n\n> [^1]: ${text}\n    beta\n\nEnd`.replace(/\n/g, eol);
        const saved = withPopupPiece(quoted(" alpha"), "1", piece(" alpha\n    beta", " alpha", "> [^1]: "));
        expect(saved).toBe(quoted(" alpha\n    beta"));
    });
});
