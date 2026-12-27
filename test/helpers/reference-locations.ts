import { readNote } from "../../src/parsing/note-reading";

/** Every live reference of a note, with the line and column it starts at. */
export function referenceLocations(lines: string[]) {
    const reading = readNote(lines);
    return lines.flatMap((line, lineNum) =>
        reading.referencesOn(lineNum).map(({ start, end }) => ({ footnote: line.slice(start, end), lineNum, startIndex: start })),
    );
}
