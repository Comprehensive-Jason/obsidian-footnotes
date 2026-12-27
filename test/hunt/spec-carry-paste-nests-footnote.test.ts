import { usePopupWindow, openPopup, closePopup } from "./popup";
import { clipboardEvent } from "./clipboard";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { messages, noticed, resetNotices } from "../helpers/notices";
import { handlePaste, resetCarryRegister } from "../../src/commands/carry-footnotes-hooks";
import { dismissFootnotePopup, settleFootnotePopupWithFeedback } from "../../src/commands/footnote-popup";
import { PasteNestedNotice } from "../helpers/toasts";

// A carried reference would be nested inside the footnote at the caret.
// Refuse it even when the two definitions have identical text (ADR 0001,
// rulings B4 and 4, 2026-10-07 and 2026-10-08, hunts C20 and K7).

// A fake editor holding `lines`, with the selection running from `from`
// to `to` (the same place when nothing is selected).
function editor(lines: string[], from: { line: number; ch: number }, to = from) {
    return fakeEditor(lines, { wholeDoc: true, edits: true, cursor: from, selection: { anchor: from, head: to } });
}

const on = { carryFootnotesOnCopy: true };

beforeEach(() => {
    resetNotices();
    resetCarryRegister();
});

describe("a paste that carries footnotes, with the caret inside another footnote", () => {
    it("a paste with the caret on a definition line does not nest a footnote inside that definition: nothing is pasted", () => {
        const dest = editor(["a[^1]", "", "[^1]: one "], { line: 2, ch: 10 });
        const event = clipboardEvent("c[^7]\n\n[^7]: seven");
        handlePaste(fakePlugin(on, dest), event as never, dest);
        // Before the ruling line 2 became "[^1]: one c[^7]".
        expect(dest.lines).toEqual(["a[^1]", "", "[^1]: one "]);
        expect(event.defaultPrevented).toBe(true);
        expect(noticed(PasteNestedNotice)).toBe(true);
    });

    it("a paste inside an inline footnote does not nest a footnote: nothing is pasted", () => {
        const dest = editor(["a^[inline ] b"], { line: 0, ch: 10 });
        handlePaste(fakePlugin(on, dest), clipboardEvent("c[^7]\n\n[^7]: seven") as never, dest);
        // Before the ruling line 0 became "a^[inline c[^7]] b".
        expect(dest.lines).toEqual(["a^[inline ] b"]);
        expect(noticed(PasteNestedNotice)).toBe(true);
    });
});

usePopupWindow();
afterEach(async () => {
    dismissFootnotePopup();
    await settleFootnotePopupWithFeedback();
});

describe("a paste that would make the destination footnote cite itself", () => {
    const note = ["Mine[^1].", "", "[^1]: the source"];
    const text = " see[^7]\n\n[^7]: the source";

    it("refuses the paste at the end of the definition", () => {
        const dest = editor(note, { line: 2, ch: note[2].length });
        const event = clipboardEvent(text);
        handlePaste(fakePlugin(on, dest), event as never, dest);
        expect(event.defaultPrevented).toBe(true);
        expect(dest.lines).toEqual(note);
        expect(messages()).toEqual([PasteNestedNotice]);
    });

    it("refuses the paste in the popup and leaves the note alone on close", async () => {
        const { editor: main, popup, plugin } = await openPopup(note.join("\n"), "1");
        const event = clipboardEvent(text);
        handlePaste(plugin, event as never, popup);
        expect(event.defaultPrevented).toBe(true);
        expect(popup.getValue()).toBe("the source");
        await closePopup();
        expect(main.getValue()).toBe(note.join("\n"));
        expect(messages()).toEqual([PasteNestedNotice]);
    });
});
