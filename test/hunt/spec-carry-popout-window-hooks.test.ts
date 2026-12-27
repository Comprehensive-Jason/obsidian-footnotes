import { afterEach, expect, it, vi } from "vitest";

import type FootnotePlugin from "../../src/main";
import { installCarryFootnoteHooks } from "../../src/commands/carry-footnotes-hooks";

afterEach(() => { vi.unstubAllGlobals(); });

it.each(["before", "after"])("removes the window listeners when unloaded %s the layout is ready", (when) => {
    const page = () => new EventTarget();
    const main = page();
    const existing = page();
    const opened = page();
    const handlers = new Map<string, (container: unknown, win: unknown) => void>();
    const unload: (() => void)[] = [];
    const selections = vi.fn(() => null);
    vi.stubGlobal("document", main);
    // Obsidian loads plugins before its workspace exists, so nothing in it
    // can be asked for until the layout is ready
    let layoutReady = () => {};
    const workspace = {
        onLayoutReady: (callback: () => void) => { layoutReady = callback; },
        on: (name: string, callback: (container: unknown, win: unknown) => void) => handlers.set(name, callback),
        iterateAllLeaves: (visit: (leaf: unknown) => void) => {
            for (const doc of [main, existing, existing]) visit({ getContainer: () => ({ doc }) });
        },
        getActiveViewOfType: selections,
    };
    const plugin = {
        settings: { carryFootnotesOnCopy: true },
        register: (cleanup: () => void) => unload.push(cleanup),
        registerEvent: () => {},
        registerEditorExtension: () => {},
        app: { workspace },
    } as unknown as FootnotePlugin;
    installCarryFootnoteHooks(plugin);
    const fire = (doc: EventTarget) => {
        selections.mockClear();
        doc.dispatchEvent(new Event("copy"));
        doc.dispatchEvent(new Event("cut"));
        return selections.mock.calls.length;
    };
    expect([fire(main), fire(existing)]).toEqual([2, 0]);
    if (when === "before") {
        for (const cleanup of unload) cleanup();
        layoutReady();
        expect([fire(main), fire(existing)]).toEqual([0, 0]);
        return;
    }
    layoutReady();
    handlers.get("window-open")?.({ doc: opened }, { document: opened });
    expect([fire(main), fire(existing), fire(opened)]).toEqual([2, 2, 2]);
    handlers.get("window-close")?.({ doc: opened }, { document: opened });
    expect([fire(existing), fire(opened)]).toEqual([2, 0]);
    for (const cleanup of unload) cleanup();
    expect([fire(main), fire(existing)]).toEqual([0, 0]);
});
