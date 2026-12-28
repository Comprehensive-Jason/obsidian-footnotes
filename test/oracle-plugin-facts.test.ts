import { expect, it } from "vitest";

import { pluginFacts } from "../scripts/oracle/plugin-facts";

// The live oracle's own reading of the plugin (`npm run oracle -- check`)
// crashed on every note with a protected line from 2026-10-08 on: it called
// a part of the note reading that was removed that day. Nothing noticed,
// because tsc reads scripts/ only through the tests that import from it
// (found 2026-12-27).
it("names what protects each line", () => {
    const note = "Text[^1]\n\n```\n[^2]\n```\n\n$$\nx\n$$\n\n%%\nhidden\n%%\n\n[^1]: one";
    const facts = pluginFacts(note);
    const text = facts.lineKinds.slice(0, 2);
    const [fence, math] = [facts.lineKinds.slice(2, 5), facts.lineKinds.slice(6, 9)];
    expect(text).toEqual(["", ""]);
    expect(new Set(fence).size).toBe(1);
    expect(new Set(math).size).toBe(1);
    expect(fence[0]).toMatch(/code|fence/i);
    expect(math[0]).toMatch(/math/i);
    expect(facts.lineKinds.slice(10, 13)).toEqual(["percent-comment", "percent-comment", "percent-comment"]);
});
