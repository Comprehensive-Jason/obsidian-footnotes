import assert from "node:assert/strict";
import { sleep } from "../driver.mjs";

export const theme = "Convert footnote styles";
const toNormal = "Convert inline footnotes to normal footnotes";
const toInline = "Convert normal footnotes to inline footnotes";
const line = "Two inline footnotes with the same body^[the same note] and again^[the same note], a different one^[a different note], a normal footnote cited twice[^twice] and here[^twice], a single-line one[^single], and a long one[^long].";
const definitions = "[^twice]: cited twice, one line\n[^single]: one line\n[^long]: first line\n    second line, so this one has no inline form";
const text = `${line}\n\n${definitions}\n`;
const normalLine = line.replace("^[the same note]", "[^1]").replace("^[the same note]", "[^1]").replace("^[a different note]", "[^2]");
const convertedToast = "Converted 3 inline footnotes into 2 normal footnotes (1 identical body merged).";
const inlineLine = line.replaceAll("[^twice]", "^[cited twice, one line]").replace("[^single]", "^[one line]");

/** The section heading goes with the last footnote only when the setting says so. */
const emptied = (name, act) => [true, false].map((remove) => ({
    name: `${name} ${remove ? "takes an emptied section heading along" : "leaves the heading with the setting off"}`,
    settings: { enableFootnoteSectionHeading: true, footnoteSectionHeading: "# Footnotes", removeEmptySectionHeading: remove },
    async run(t) {
        const note = "Oysters filter water[^1] here.\n\n# Footnotes\n\n[^1]: the only footnote\n";
        await t.note(note);
        await act(t);
        await t.page.until("the footnote to go", () => !window.__live.view().editor.getValue().includes("[^1]"));
        const after = await t.text();
        assert.equal(after.includes("# Footnotes"), !remove, after);
        if (remove) assert.ok(!/\n\n$/.test(after), `blank lines were left behind: ${JSON.stringify(after)}`);
        await t.undo();
        await t.expectText(note);
    },
}));

export const checks = [
    {
        name: "inline to normal: three become two, identical bodies merge, and one undo takes it back",
        settings: {},
        async run(t) {
            await t.note(text);
            await t.command(toNormal);
            await t.expectText(`${normalLine}\n\n${definitions}\n[^1]: the same note\n[^2]: a different note\n`);
            await t.expectNotice(convertedToast);
            await t.undo();
            await t.expectText(text);
        },
    },
    {
        name: "inline to normal with lint on creation: linted, renders, and one undo takes both back",
        settings: { lintOnFootnoteCreation: true },
        async run(t) {
            await t.note(text);
            await t.command(toNormal);
            await t.expectHas("body[^1] and again,[^1]", "one,[^2] a normal", "[^1]: the same note", "[^2]: a different note");
            await sleep(300);
            assert.equal((await t.reading()).notes.length, 5);
            await t.editing();
            await t.undo();
            await t.expectText(text);
        },
    },
    {
        name: "normal to inline: copies for the twice-cited one, the long one skipped by name, one undo",
        settings: {},
        async run(t) {
            await t.note(text);
            await t.command(toInline);
            await t.expectText(`${inlineLine}\n\n[^long]: first line\n    second line, so this one has no inline form\n`);
            await t.expectNotice(/"\[\^long\]" \(more than one line\)/);
            t.measures.push((await t.notices())[0]);
            assert.match((await t.notices())[0], /cop(y|ies)/);
            await t.undo();
            await t.expectText(text);
        },
    },
    {
        name: "normal to inline with lint on creation: one undo takes both back",
        settings: { lintOnFootnoteCreation: true },
        async run(t) {
            await t.note(text);
            await t.command(toInline);
            await t.expectHas("^[cited twice, one line]", ",^[the same note]");
            await sleep(300);
            await t.undo();
            await t.expectText(text);
        },
    },
    {
        name: "there and back: the twice-cited footnote is one definition with two references again",
        settings: {},
        async run(t) {
            await t.note(text);
            await t.command(toInline);
            await t.expectHas("^[cited twice, one line]");
            await t.command(toNormal);
            await t.expectHas(": cited twice, one line");
            const after = await t.text();
            const label = /\[\^(\d+)\]: cited twice, one line/.exec(after)[1];
            assert.equal(after.split(`[^${label}]`).length - 1, 3, after);
            assert.equal(after.split("cited twice, one line").length - 1, 1, after);
        },
    },
    {
        name: "naming style Named: converted footnotes take a word of their text",
        settings: { footnoteNaming: "named" },
        async run(t) {
            await t.note(text);
            await t.command(toNormal);
            await t.expectHas("body[^same] and again[^same], a different one[^different]", "[^same]: the same note", "[^different]: a different note");
            await t.expectNotice(convertedToast);
        },
    },
    {
        name: "naming style Named: lint names numbered footnotes, keeps the named ones, and settles at once",
        settings: {},
        async run(t) {
            await t.note(text);
            await t.command(toNormal);
            await t.expectHas("[^2]: a different note");
            await t.settings({ footnoteNaming: "named" });
            await t.command("Lint footnotes");
            await t.expectHas("body[^same] and again,[^same] a different one,[^different]", "[^same]: the same note", "[^different]: a different note", "[^twice]: ", "[^single]: ", "[^long]: ");
            const once = await t.text();
            await t.command("Lint footnotes");
            await sleep(300);
            assert.equal(await t.text(), once, "a second lint changed the note");
            assert.equal((await t.reading()).notes.length, 5);
            await t.editing();
            await t.undo();
            await t.undo();
            await t.expectText(text);
        },
    },
    {
        name: "naming style Numbered: lint numbers the named ones in order and leaves inline ones inline",
        settings: { footnoteNaming: "numbered" },
        async run(t) {
            await t.note(text);
            await t.command("Lint footnotes");
            await t.expectHas("[^1]: cited twice, one line", "[^2]: one line", "[^3]: first line", "^[the same note]", "^[a different note]");
            await t.expectLacks("[^twice]", "[^single]", "[^long]");
        },
    },
    ...emptied("converting the last footnote", (t) => t.command(toInline)),
    ...emptied("deleting the last footnote", async (t) => {
        await t.caret("water[^|1]");
        await t.command("Delete footnote everywhere");
    }),
    ...emptied("cutting the last reference", async (t) => {
        await t.select("filter water[^1]");
        await t.key("Mod+X");
    }),
    {
        name: "a footnote cited only inside a comment is skipped, and the toast says why",
        settings: {},
        async run(t) {
            const hidden = "Hidden %%see [^hid]%% text.\n\n[^hid]: hidden one\n";
            await t.note(hidden);
            await t.command(toInline);
            await t.expectNotice('Nothing was converted. Every footnote was skipped: "[^hid]" (cited only inside a %% comment).');
            assert.equal(await t.text(), hidden);
        },
    },
];
