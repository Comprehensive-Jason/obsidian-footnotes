import { describe, expect, it } from "vitest";

import { lintingPage } from "./helpers/settings-page";

// Item 9 of the QOL audit (Jason's hand-test, 2026-08-08): this plugin's
// lint-on-save and the Linter plugin coexist fine UNLESS Linter's own
// footnote rules are enabled too - then both rewrite the same footnotes.
// The Linting settings page therefore leads with a warning row telling
// Linter users to turn those rules off, visible only while the Linter
// plugin is actually enabled.

describe("Linter-coexistence warning on the Linting page", () => {
    it("is the page's first item and names the conflicting rules", () => {
        const first = lintingPage({ linter: true }).at(0);
        expect(first?.name).toBe("Using the Linter plugin?");
        expect(first?.desc).toContain("Turn off Linter's own footnote rules");
        expect(first?.desc).toContain("re-index footnotes");
    });

    it("is visible while the Linter plugin is enabled", () => {
        const first = lintingPage({ linter: true }).at(0);
        expect(first?.visible?.()).toBe(true);
    });

    it("is hidden when the Linter plugin is not enabled", () => {
        const first = lintingPage().at(0);
        expect(first?.visible?.()).toBe(false);
    });
});
