import { fakeEl } from "./popup";
import { expect } from "vitest";
import { MarkdownView } from "obsidian";
import type { EditorPosition } from "obsidian";

import type FootnotePlugin from "../../src/main";
import { openFootnotePopup, settleFootnotePopupWithFeedback, toggleCloseFootnotePopup } from "../../src/commands/footnote-popup";

/** A main editor backed by one string: edits splice offsets, and nothing shares the plugin's own change simulation. */
function valueEditor(initial: string, caret: EditorPosition) {
    let value = initial;
    let cursor = caret;
    const lines = () => value.split("\n");
    const posToOffset = (pos: EditorPosition) => {
        const ls = lines();
        let off = 0;
        for (let i = 0; i < pos.line; i++) off += ls[i].length + 1;
        return off + pos.ch;
    };
    const offsetToPos = (offset: number): EditorPosition => {
        const ls = lines();
        let rest = offset;
        for (let i = 0; i < ls.length; i++) {
            if (rest <= ls[i].length) return { line: i, ch: rest };
            rest -= ls[i].length + 1;
        }
        return { line: ls.length - 1, ch: ls[ls.length - 1].length };
    };
    return {
        getValue: () => value,
        setValue: (v: string) => {
            value = v;
        },
        getLine: (n: number) => lines()[n],
        lineCount: () => lines().length,
        lastLine: () => lines().length - 1,
        getCursor: () => cursor,
        setCursor: (pos: EditorPosition) => {
            cursor = pos;
        },
        listSelections: () => [{ anchor: cursor, head: cursor }],
        focus() {},
        posToOffset,
        offsetToPos,
        getScrollInfo: () => ({ top: 0, left: 0 }),
        transaction(spec: { changes?: { from: EditorPosition; to?: EditorPosition; text: string }[] }) {
            const changes = (spec.changes ?? [])
                .map((c) => ({ from: posToOffset(c.from), to: posToOffset(c.to ?? c.from), text: c.text }))
                .sort((a, b) => b.from - a.from);
            for (const c of changes) value = value.slice(0, c.from) + c.text + value.slice(c.to);
        },
        removeLine(line: number) {
            const ls = lines();
            ls.splice(line, 1);
            value = ls.join("\n");
        },
        /** an edit the user (or another route) makes in the main editor */
        insertAt(offset: number, text: string) {
            value = value.slice(0, offset) + text + value.slice(offset);
        },
    };
}

/** What the test reads back from the fake popup's embedded editor. */
interface FakeEmbed {
    popupText: string;
    dirty: boolean;
    saving: boolean;
    saveAgain: boolean;
    subpathNotFound: boolean;
    before?: string;
    after?: string;
    data?: string;
    text?: string;
}

/**
 * The popup open on `name` over a note, with a modelled embed. `edit` runs
 * while the popup waits for the embed to finish saving (B31).
 */
export async function popupRound(opts: {
    note: string[];
    caret: EditorPosition;
    name: string;
    popupText: string;
    /** what lands in the main editor after the popup closed, before the save-back reads the note */
    edit: (editor: ReturnType<typeof valueEditor>) => void;
}): Promise<string> {
    const editor = valueEditor(opts.note.join("\n"), opts.caret);
    const win = {
        setTimeout: (f: () => void, ms?: number) => window.setTimeout(f, ms),
        clearTimeout: (t: ReturnType<typeof setTimeout>) => {
            window.clearTimeout(t);
        },
        innerWidth: 1200,
        innerHeight: 900,
        ResizeObserver: class {
            observe() {}
            disconnect() {}
        },
        getSelection: () => null,
        getComputedStyle: () => ({}),
    };
    const doc = {
        body: { createDiv: () => fakeEl() },
        defaultView: win,
        activeElement: null,
        addEventListener() {},
        removeEventListener() {},
    };
    const file = { path: "note.md" };
    let embed: FakeEmbed | null = null;
    const app = {
        workspace: {
            getActiveViewOfType: () => mdView,
            on: () => ({}),
            offref() {},
            getLeavesOfType: () => [],
        },
        keymap: { pushScope() {}, popScope() {} },
        scope: {},
        vault: { cachedRead: () => Promise.resolve(editor.getValue()) },
        metadataCache: { on: () => ({}), offref() {} },
        embedRegistry: {
            embedByExtension: {
                md: (_ctx: unknown, _file: unknown, subpath: string) => {
                    const name = subpath.slice(3, -1); // "#[^name]"
                    const e: FakeEmbed & Record<string, unknown> = {
                        popupText: "",
                        dirty: false,
                        saving: true,
                        saveAgain: false,
                        subpathNotFound: false,
                        editable: false,
                        load() {},
                        unload() {},
                        showEditor() {},
                        requestSave: { cancel() {} },
                        requestSaveFolds: { cancel() {} },
                        editMode: {
                            editor: {
                                focus() {},
                                getValue: () => e.popupText,
                                lastLine: () => 0,
                                getLine: () => e.popupText,
                                setCursor() {},
                            },
                        },
                        loadFile: () => {
                            // Obsidian's lookup: the FIRST label of that name, any casing
                            const text = editor.getValue();
                            const lines = text.split("\n");
                            let off = 0;
                            for (const line of lines) {
                                const m = /^((?:> ?)*)\[\^([^\]]+)\]: ?/.exec(line);
                                if (m && m[2].toLowerCase() === name) {
                                    const labelEnd = off + m[0].length;
                                    const lineEnd = off + line.length;
                                    e.before = text.slice(0, labelEnd);
                                    e.text = text.slice(labelEnd, lineEnd);
                                    e.after = text.slice(lineEnd);
                                    e.popupText = e.text;
                                    return Promise.resolve();
                                }
                                off += line.length + 1;
                            }
                            e.subpathNotFound = true;
                            return Promise.resolve();
                        },
                        save: (t: string, write: boolean) => {
                            e.data = `${e.before ?? ""}${t}${e.after ?? ""}`;
                            if (write) {
                                // Obsidian folds the written file back into the open view
                                editor.setValue(e.data);
                                e.dirty = false;
                            }
                            return Promise.resolve();
                        },
                    };
                    embed = e;
                    return e;
                },
            },
        },
    };
    const mdView = Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, {
        app,
        file,
        editor,
        containerEl: { ownerDocument: doc, contains: () => false },
        get data() {
            return editor.getValue();
        },
        save: () => Promise.resolve(),
        requestSave() {},
        getMode: () => "source",
    });
    const plugin = { app, settings: { enablePopupEditor: true } } as unknown as FootnotePlugin;

    await openFootnotePopup(plugin, opts.name, () => {
        throw new Error("the popup fell back to the jump");
    });
    for (let i = 0; i < 20; i++) await Promise.resolve();
    const shown = embed as FakeEmbed | null;
    if (!shown) throw new Error("no embed was built");
    // the user writes the definition in the popup
    shown.popupText = opts.popupText;
    shown.dirty = true;
    // Close while the embed is saving. The popup must wait before writing.
    expect(toggleCloseFootnotePopup()).toBe(true);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(editor.getValue()).toBe(opts.note.join("\n"));
    opts.edit(editor);
    shown.saving = false;
    await settleFootnotePopupWithFeedback();
    return editor.getValue();
}
