import { beforeEach, describe, expect, it } from "vitest";

import { installLintOnSave } from "../src/linting/linter";
import { DEFAULT_SETTINGS } from "../src/settings";
import { fakeEditor } from "./helpers/fake-editor";
import { fakePlugin } from "./helpers/fake-plugin";
import { messages, resetNotices } from "./helpers/notices";

// Lint on save says nothing in a note that holds no footnotes (Jason,
// 2026-12-24, from the review of that day): with the setting on, every Ctrl+S
// in every ordinary note used to answer "No linting needed.". A note with
// footnotes that needs nothing still says so (his ruling of 2026-08-08).

/** Presses save, with Lint on save turned on, in a note holding `text`; gives back the note, and whether Obsidian's own save ran. */
function save(text: string): { text: string; saved: boolean } {
    const at = { line: 0, ch: 0 };
    const doc = fakeEditor(text.split("\n"), { wholeDoc: true, edits: true, cursor: at, selection: { anchor: at, head: at } });
    const plugin = fakePlugin({ ...DEFAULT_SETTINGS, lintOnSave: true }, doc);
    let saved = false;
    const command = {
        checkCallback: (checking: boolean) => {
            if (!checking) saved = true;
            return true;
        },
    };
    Object.assign(plugin, { register: () => {} });
    Object.assign(plugin.app, { commands: { commands: { "editor:save-file": command } }, plugins: { plugins: { "obsidian-footnotes": plugin } } });
    installLintOnSave(plugin);
    command.checkCallback(false);
    return { text: doc.lines.join("\n"), saved };
}

beforeEach(resetNotices);

describe("Lint on save in a note without footnotes", () => {
    it.each(["Plain words only.", "", "# Heading\n\n- a list\n- [ ] a task", "An x^2 and a [link](https://example.com)."])("saves and says nothing: %j", (note) => {
        expect(save(note)).toEqual({ text: note, saved: true });
        expect(messages()).toEqual([]);
    });
});

describe("Lint on save in a note with footnotes still says what it did", () => {
    it.each(["Text.[^1]\n\n[^1]: one", "Text.^[an inline one]"])("nothing to do: %j", (note) => {
        expect(save(note)).toEqual({ text: note, saved: true });
        expect(messages()).toEqual(["No linting needed."]);
    });

    it("something to do", () => {
        expect(save("Text[^1].\n\n[^1]: one").text).toBe("Text.[^1]\n\n[^1]: one");
        expect(messages()).toEqual(["Footnotes linted."]);
    });
});
