import { afterAll, beforeAll, expect } from "vitest";
import { MarkdownView } from "obsidian";
import type { EditorPosition } from "obsidian";

import type FootnotePlugin from "../../src/main";
import { dismissFootnotePopup, openFootnotePopup, settleFootnotePopupWithFeedback, toggleCloseFootnotePopup } from "../../src/commands/footnote-popup";
import { fakeEditor, type FakeEditor } from "../helpers/fake-editor";

export function usePopupWindow() {
    const g = globalThis as unknown as Record<string, unknown>;
    let hadMO = false;
    beforeAll(() => {
        const hadWindow = "window" in g;
        hadMO = "MutationObserver" in g;
        if (!hadWindow) g.window = globalThis;
        if (!hadMO)
            g.MutationObserver = class {
                observe() {}
                disconnect() {}
            };
    });
    afterAll(() => {
        dismissFootnotePopup();
        if (!hadMO) delete g.MutationObserver;
    });
}

/** A main editor backed by one string: edits splice offsets, so it shares nothing with the plugin's own change simulation. */
export function valueEditor(initial: string, caret: EditorPosition = { line: 0, ch: 0 }) {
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

/** A stand-in for a DOM element: every call the popup makes on one is accepted and does nothing. */
export function fakeEl(): Record<string, unknown> {
    const el: Record<string, unknown> = {
        offsetHeight: 0,
        setCssProps() {},
        addClass() {},
        removeClass() {},
        createDiv: () => fakeEl(),
        querySelector: () => null,
        contains: () => false,
        remove() {},
        empty() {},
        style: {},
    };
    return el;
}

/** A stand-in for the browser's paste event, holding `text` on the clipboard. */
export function clipboardEvent(text: string) {
    const event = {
        defaultPrevented: false,
        clipboardData: { types: ["text/plain"], getData: (t: string) => (t === "text/plain" ? text : ""), setData() {} },
        preventDefault() {
            event.defaultPrevented = true;
        },
        stopPropagation() {},
    };
    return event;
}

type Opts = { selection?: { anchor: EditorPosition; head: EditorPosition }; settings?: Record<string, unknown> };

/**
 * The popup open on footnote `name` of `note`, over a modelled embed. The
 * embed finds the first definition of that name including tab-indented
 * continuation lines, holds its text in the popup's editor, and joins
 * the popup's text back into the main editor on every change, with a tab
 * after each line break: what the live check saw. Returns the main editor,
 * the popup's editor, and the plugin.
 */

export async function openPopup(note: string, name: string, opts: Opts = {}) {
    const editor = valueEditor(note);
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
    let popup: FakeEditor | null = null;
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
                    const wanted = subpath.slice(3, -1);
                    const e: Record<string, unknown> & { before?: string; after?: string; indent: string; heading: string; dirty: boolean } = {
                        indent: "\t",
                        heading: "",
                        dirty: false,
                        saving: false,
                        saveAgain: false,
                        subpathNotFound: false,
                        editable: false,
                        load() {},
                        unload() {},
                        showEditor() {},
                        requestSave: { cancel() {} },
                        requestSaveFolds: { cancel() {} },
                    };
                    const join = (text: string) => {
                        e.data = `${e.before ?? ""}${text.replace(/\n/g, `\n${e.indent}`)}${e.after ?? ""}`;
                        editor.setValue(e.data as string);
                    };
                    e.loadFile = () => {
                        const text = editor.getValue();
                        const lines = text.split("\n");
                        let off = 0;
                        for (let i = 0; i < lines.length; i++) {
                            const line = lines[i];
                            const m = /^\[\^([^\]]+)\]: ?/.exec(line);
                            if (m && m[1].toLowerCase() === wanted) {
                                // the section: the label line, then every line indented by the tab
                                let last = i;
                                while (last + 1 < lines.length && lines[last + 1].startsWith("\t")) last++;
                                const sectionLines = [line.slice(m[0].length), ...lines.slice(i + 1, last + 1).map((l) => l.slice(1))];
                                let end = off;
                                for (let k = i; k <= last; k++) end += lines[k].length + 1;
                                end -= 1;
                                e.before = text.slice(0, off + m[0].length);
                                e.after = text.slice(end);
                                const lastLine = sectionLines.length - 1;
                                const caret = { line: lastLine, ch: sectionLines[lastLine].length };
                                const inner = fakeEditor(sectionLines, {
                                    wholeDoc: true,
                                    edits: true,
                                    cursor: opts.selection?.head ?? caret,
                                    selection: opts.selection ?? { anchor: caret, head: caret },
                                });
                                const apply = inner.transaction.bind(inner);
                                Object.assign(inner, {
                                    focus() {},
                                    transaction(spec: Parameters<typeof apply>[0]) {
                                        apply(spec);
                                        e.dirty = true;
                                        join(inner.getValue());
                                    },
                                });
                                e.editMode = { editor: inner };
                                popup = inner;
                                return Promise.resolve();
                            }
                            off += line.length + 1;
                        }
                        e.subpathNotFound = true;
                        return Promise.resolve();
                    };
                    e.save = (t: string) => {
                        join(t);
                        return Promise.resolve();
                    };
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
    const plugin = { app, settings: { enablePopupEditor: true, carryFootnotesOnCopy: true, ...(opts.settings ?? {}) } } as unknown as FootnotePlugin;
    await openFootnotePopup(plugin, name, () => {
        throw new Error("the popup fell back to the jump");
    });
    for (let i = 0; i < 20; i++) await Promise.resolve();
    const shown = popup as FakeEditor | null;
    if (!shown) throw new Error("the popup showed no editor");
    return { editor, popup: shown, plugin };
}

export async function closePopup() {
    expect(toggleCloseFootnotePopup()).toBe(true);
    await settleFootnotePopupWithFeedback();
}
