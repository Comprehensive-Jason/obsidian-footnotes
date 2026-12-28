// The plugin's own reading of a note, in the same shape the oracle reads
// Obsidian's: which labels are definitions and where each block ends, which
// reference-shaped strings are live, and which lines the plugin protects.
//
// It calls the readers exactly as the commands and the lint do: the note
// reading (src/parsing/note-reading.ts) for definitions, live references
// (NoteReading.referencesOn, since step 3 of the runtime swap,
// 2026-10-03), and protected text, so a disagreement found here is a
// disagreement in the shipped plugin.
// run-oracle.mjs bundles this file with esbuild for Node.

import { normalizeEol } from "../../src/parsing/line-edits";
import { readNote } from "../../src/parsing/note-reading";
import type { ReaderFacts } from "./compare.mjs";

/** Per definition, `kind` is what holds it: "block" for the note itself, "quoted", or "in-item". Per line, `lineKinds` is the kind of protected text covering the line through and through, "percent-comment" on a "%%" block comment's line, or "" for ordinary text. */
export function pluginFacts(text: string): ReaderFacts {
    const lines = normalizeEol(text).text.split("\n");
    const reading = readNote(lines);

    const definitions = reading.definitions.map((definition) => ({
        name: definition.name,
        kind: definition.container.listItems > 0 ? "in-item" : definition.container.quotes > 0 ? "quoted" : "block",
        line: definition.start,
        end: definition.end,
    }));

    const references: ReaderFacts["references"] = [];
    for (let i = 0; i < lines.length; i++) {
        for (const occurrence of reading.referencesOn(i)) {
            references.push({ name: occurrence.name, line: i, column: occurrence.start });
        }
    }

    const lineKinds = lines.map((_, i) => {
        if (reading.commentLines[i]) return "percent-comment";
        if (!reading.protectedLines[i]) return "";
        const span = reading.protectedSpans.find(({ kind, startLine, endLine }) => kind !== "percentComment" && startLine <= i && i <= endLine);
        return span?.kind ?? "protected";
    });
    return { definitions, references, lineKinds };
}
