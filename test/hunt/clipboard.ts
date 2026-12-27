import { handleCut, handleCopy, handlePaste } from "../../src/commands/carry-footnotes-hooks";
import { fakeEditor } from "../helpers/fake-editor";
import { fakePlugin } from "../helpers/fake-plugin";

type Pos = { line: number; ch: number };

interface FakeClipboardEvent {
    clipboardData: { getData(type: string): string; setData(type: string, value: string): void; types: string[] };
    preventDefault(): void;
    stopPropagation(): void;
    defaultPrevented: boolean;
    written: Record<string, string>;
}

/** Read the original text and record what the plugin writes back. */
export function clipboardEvent(text = ""): FakeClipboardEvent {
    const event: FakeClipboardEvent = {
        written: {},
        defaultPrevented: false,
        clipboardData: {
            types: ["text/plain"],
            getData: (type: string) => (type === "text/plain" ? text : ""),
            setData: (type: string, value: string) => {
                event.written[type] = value;
            },
        },
        preventDefault() {
            event.defaultPrevented = true;
        },
        stopPropagation() {},
    };
    return event;
}

const settings = { carryFootnotesOnCopy: true, enableFootnoteSectionHeading: false, footnoteSectionHeading: "# Footnotes", removeEmptySectionHeading: false, lintOnFootnoteCreation: false };

export function cut(lines: string[], from: Pos, to: Pos) {
    const doc = fakeEditor(lines, { wholeDoc: true, edits: true, cursor: from, selection: { anchor: from, head: to } });
    const event = clipboardEvent();
    handleCut(fakePlugin(settings, doc), event as never);
    return { lines: doc.lines.slice(), clip: event.written["text/plain"], taken: event.defaultPrevented, caret: doc.cursor };
}

export function copy(lines: string[], from: Pos, to: Pos): string {
    const doc = fakeEditor(lines, { wholeDoc: true, edits: true, cursor: from, selection: { anchor: from, head: to } });
    const e = clipboardEvent();
    handleCopy(fakePlugin({ carryFootnotesOnCopy: true }, doc), e as never);
    return e.written["text/plain"] ?? "";
}

export function paste(lines: string[], at: Pos, clip: string, options: typeof settings & { enableRemoveBlankLastLines?: boolean } = settings) {
    const doc = fakeEditor(lines, { wholeDoc: true, edits: true, cursor: at, selection: { anchor: at, head: at } });
    const event = clipboardEvent(clip);
    handlePaste(fakePlugin(options, doc), event as never, doc);
    return { lines: doc.lines.slice(), taken: event.defaultPrevented };
}

export function pasteTrimmingBlankLines(lines: string[], at: Pos, clip: string) {
    return paste(lines, at, clip, { ...settings, enableRemoveBlankLastLines: true });
}
