import { wordPlugin as fakePlugin } from "./command-plugin";
// Imported from the KIMI sweep of 2026-09-13 (T3 Code worktree); 2 of 2 tests were red there and carry it.fails.
import { describe, expect, it } from "vitest";

import { insertAutonumFootnote } from "../../src/commands/insert-or-navigate-footnotes";
import {
    fakeEditor as sharedFakeEditor,
    FakeEditor,
} from "../helpers/fake-editor";

// A user with "insert at end of word" on presses the numbered key while the
// caret sits inside a bare URL (or an <autolink>): "see https://exa|mple.com".
// The word walk ends mid-URL and referenceLandingAfter then steps over the
// "." (or ":") because those sit in TrailingPunctuationChars, landing the
// reference INSIDE the address: "https://example.[^1]com". The link the user
// was editing is split into dead text. bug-cmd-link-url-caret pins the same
// walk landing inside a markdown link's (url) part; this is the sibling
// shape that even a perfect "](" fix cannot reach, because a bare URL has no
// "](" delimiter for the walk to start from.

function fakeEditor(lines: string[], ch: number): FakeEditor {
    return sharedFakeEditor(lines, {
        cursor: { line: 0, ch },
        edits: true,
        wholeDoc: true,
        words: true,
    });
}

describe("caret inside a bare URL or autolink (end-of-word walk)", () => {
    // Reading view takes a reference glued to a bare address INTO the
    // address ("https://example.com[^1]" is one link, no footnote; probed
    // 2026-09-16, Kimi hunt cycle 1), so the walk's landing after the
    // address is born dead and the press refuses it, as it refuses any
    // born-dead insertion. Where such a press should land instead (after a
    // space, before the address) is an open question for Jason.
    it("does not write a reference glued to the address, where it would be dead", async () => {
        const doc = fakeEditor(
            ["see https://example.com end"],
            "see https://exa".length,
        );
        await insertAutonumFootnote(fakePlugin(doc));
        expect(doc.lines[0]).toBe("see https://example.com end");
    });

    it("lands after the whole autolink, not inside the scheme", async () => {
        const doc = fakeEditor(["see <https://x.co> end"], "see <ht".length);
        await insertAutonumFootnote(fakePlugin(doc));
        expect(doc.lines[0]).toBe("see <https://x.co>[^1] end");
    });
});
