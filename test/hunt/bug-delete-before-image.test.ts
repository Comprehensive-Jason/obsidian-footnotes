import { expect, it } from "vitest";

import { deleteFootnoteEverywhere } from "../../src/commands/delete-footnote";
import { removeOrphanedFootnoteReferences } from "../../src/linting/rules/remove-orphaned-references";

it.each(["![[pic.png]]", "![alt](pic.png)"])("keeps the space before %s when the reference goes", (image) => {
    const line = "word [^9]" + image;
    expect(removeOrphanedFootnoteReferences(line)).toBe("word " + image);
    expect(deleteFootnoteEverywhere(line + "\n\n[^9]: nine", "9")).toMatchObject({
        kind: "deleted",
        markdown: "word " + image,
    });
});

it("still takes the space before an exclamation mark followed by plain brackets", () => {
    expect(removeOrphanedFootnoteReferences("word [^9]![aside]")).toBe("word![aside]");
});
