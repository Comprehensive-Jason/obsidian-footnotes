import { beforeEach, describe, expect, it } from "vitest";

import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";
import { resetNotices } from "../helpers/notices";

import {
    jumpToFootnoteDefinition,
    shouldJumpFromDefinitionToReference,
} from "../../src/commands/navigation";

// Navigation treats the label and its quoted continuation as one block.
// Jump to the last line so the next press can return to the reference
// (navigation.ts and the manual-navigation tests).
//
// Hunt: 2026-09-13. Lens: popup routing and the navigation cascade.

const single = [
    "> [!note] A callout",
    "> body[^cq] here",
    ">",
    "> [^cq]: callout definition",
];

const multi = [...single, ">     its continuation line"];

beforeEach(() => {
    resetNotices();
});

describe("a quoted definition with a continuation line", () => {
    it("control: a one-line quoted definition lands at the end of its label line", () => {
        const doc = fakeEditor(single, { wholeDoc: true });
        expect(
            jumpToFootnoteDefinition("cq", { line: 1, ch: 11 }, fakePlugin({ enablePopupEditor: false }, doc), doc),
        ).toBe(true);
        expect(doc.moves).toEqual([{ line: 3, ch: single[3].length }]);
    });

    it("(b) under reading two, the jump lands at the end of the last continuation line", () => {
        const doc = fakeEditor(multi, { wholeDoc: true });
        expect(
            jumpToFootnoteDefinition("cq", { line: 1, ch: 11 }, fakePlugin({ enablePopupEditor: false }, doc), doc),
        ).toBe(true);
        expect(doc.moves).toEqual([{ line: 4, ch: multi[4].length }]);
    });

    it("(c) under reading two, a press on that continuation line jumps back to the reference", () => {
        const doc = fakeEditor(multi, { wholeDoc: true });
        const handled = shouldJumpFromDefinitionToReference(
            multi[4],
            { line: 4, ch: multi[4].length },
            fakePlugin({ enablePopupEditor: false }, doc),
            doc,
        );
        expect(handled).toBe(true);
        expect(doc.moves).toEqual([{ line: 1, ch: "> body[^cq]".length }]);
    });
});
