import { fakePlugin as sharedFakePlugin } from "../helpers/fake-plugin";
import type { FakeEditor } from "../helpers/fake-editor";

const off = {
    insertAtEndOfWord: false,
    enablePopupEditor: false,
    enableFootnotePrefix: false,
    enableFootnoteSectionHeading: false,
    lintOnFootnoteCreation: false,
};

const commandSettings = { ...off, footnoteSectionHeading: "", enableRemoveBlankLastLines: false };

export function minimalPlugin(doc: FakeEditor) {
    return sharedFakePlugin({ ...off }, doc);
}

export function fakePlugin(doc: FakeEditor) {
    return sharedFakePlugin({ ...commandSettings }, doc);
}

export function wordPlugin(doc: FakeEditor) {
    return sharedFakePlugin({ ...commandSettings, insertAtEndOfWord: true }, doc);
}

export function selectionPlugin(doc: FakeEditor, overrides = {}) {
    return sharedFakePlugin({ ...commandSettings, expandSelectionToWholeWords: false, ...overrides }, doc);
}
