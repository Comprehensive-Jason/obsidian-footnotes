// Imported from the Kimi K3 cycle 2 hunt of 2026-09-16 (OpenCode worktree); 2 of 3 tests carry it.fails: 0 were red there and marked on import, the rest the hunter marked itself.
import { describe, expect, it } from "vitest";

import { fixLazyDefinitions } from "../../src/linting/rules/fix-lazy-definitions";

// After the blank above [^37] is added, [^3] is inside a math block.
// A second pass must leave it there (M2 and B4, 2026-10-03).
// This fixture checks stability, not whether a skipped label is retried.
//
// Settings involved: `Fix definitions hidden by a missing blank line` ON
// (the default).

const doc =
    "- item\n  [^37]: a\nx $$\n$$ tail\n[^3]: b\nstray[^26] reference\n[^21]: first\n    continuation\n\n    second para[^22]";

describe("fix-lazy's skip verdict is state-dependent and skipped labels are never revisited", () => {
    it("fixLazyDefinitions on its own is idempotent", () => {
        const once = fixLazyDefinitions(doc);
        expect(fixLazyDefinitions(once)).toBe(once);
    });

    // Corrected in step 2 of the runtime swap (2026-10-03): once [^37]
    // gets its blank line, Obsidian reads "$$ tail" as a display math block
    // (rule M2) inside the list item, and such a block runs on through the
    // column-0 lines under it (rule B4), so "[^3]: b" is math text, not a
    // lazy label, and there is nothing to fix there. The scanner read the
    // "$$" lines as a closed pair and saw a lazy label. The run is still
    // idempotent, which is what this pin is about.
    it("the label inside the math block that \"$$ tail\" opens is left alone, in the first run as in the second", () => {
        const out = fixLazyDefinitions(doc);
        expect(out).toContain("$$ tail\n[^3]: b");
    });

    it("control: the first run's other lazy label gets its blank; the label under a definition's lazy line needs none", () => {
        // "[^21]: first" sits under "stray[^26] reference", which is the
        // lazy continuation of "[^3]: b", and a label there renders as a
        // definition already (GLM hunt cycle 3, probed in Reading view
        // 2026-09-16), so it is not lazy and gets no blank line
        const out = fixLazyDefinitions(doc);
        expect(out).toContain("\n\n  [^37]: a");
        expect(out).toContain("stray[^26] reference\n[^21]: first");
    });
});
