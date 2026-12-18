import assert from "node:assert/strict";

export const theme = "Lint alerts";
const text = "---\n\nThe rule above is part of the fixture.\n\nOysters filter water [^w].\n\nA claim [^claim], and more.\n\nIt was free[^free]!(sic) here.\n\nPara text[^lazy]\n[^lazy]: lazy text that Obsidian reads as more of the paragraph\n===\n\n[^w]: Smith 2020\n[^claim]: Jones 2021\n[^free]: the reference the lint cannot move past the exclamation mark\n";
const lazy = 'Obsidian reads "[^lazy]:" as plain text, not as a footnote definition. Put a blank line above it and another below it.';
const held = 'The lint left "[^free]" as it is, because changing it would change how Obsidian reads the text around it. Fix it by hand.';

export const checks = [
    {
        name: "a label that needs blank lines and a change held back each get their own alert",
        settings: {},
        async run(t) {
            await t.note(text);
            await t.command("Lint footnotes");
            await t.expectNotice(lazy);
            await t.expectNotice(held);
            await t.shot("The lint's alerts: does each read well on its own?", { selector: ".notice" });
        },
    },
    {
        name: "references typed after a space are pulled up to their words, and one undo puts the spaces back",
        settings: {},
        async run(t) {
            await t.note(text);
            await t.command("Lint footnotes");
            await t.expectHas("Oysters filter water.[^w]\n", "A claim,[^claim] and more.");
            const { body } = await t.reading();
            assert.ok(body.includes("Oysters filter water.[1]"), body);
            assert.ok(body.includes("A claim,[2] and more."), body);
            await t.editing();
            await t.undo();
            await t.expectText(text);
        },
    },
    {
        name: "a section heading that would change the note is left out, with an alert",
        settings: { enableFootnoteSectionHeading: true, footnoteSectionHeading: "---\n## Footnotes" },
        async run(t) {
            await t.note(text);
            await t.command("Lint footnotes");
            await t.expectHas("Oysters filter water.[^w]\n");
            await t.expectLacks("## Footnotes");
            for (const alert of [lazy, held, "The lint did not add the footnote section heading, because it would change how Obsidian reads the text around it."]) await t.expectNotice(alert);
        },
    },
    {
        name: "three definitions nothing references share one alert",
        settings: {},
        async run(t) {
            await t.note("Text.\n\n[^o1]: one\n\n[^o2]: two\n\n[^o3]: three\n");
            await t.command("Lint footnotes");
            await t.expectNotice('This note has 3 footnote definitions nothing references ("[^o1]", "[^o2]", and "[^o3]"). Add their references in the text, or delete the definitions.');
        },
    },
    {
        name: "a very long footnote with 100 packed under it lints at once, changes one blank line, and renders",
        settings: {},
        async run(t) {
            const paragraphs = Array.from({ length: 101 }, (_, i) => `Paragraph ${i + 1} cites a source.[^${i + 1}]`).join("\n\n");
            const long = `[^1]: ${"Lorem ipsum dolor sit amet, consectetur adipiscing. ".repeat(110).trim()}`;
            const rest = Array.from({ length: 100 }, (_, i) => `[^${i + 2}]: Source ${i + 2}, p. ${i + 2}.`).join("\n");
            const before = `${paragraphs}\n\n${long}\n${rest}\n`;
            await t.note(before);
            const took = await t.page.eval(async () => {
                const { editor } = window.__live.view();
                const was = editor.getValue();
                const began = performance.now();
                app.commands.executeCommandById("obsidian-footnotes:lint-footnotes");
                while (editor.getValue() === was && performance.now() - began < 5000) await new Promise((resolve) => setTimeout(resolve, 0));
                return performance.now() - began;
            });
            t.measure("the lint", took);
            assert.ok(took < 1000, `the lint took ${took} ms`);
            await t.expectText(`${paragraphs}\n\n${long}\n\n${rest}\n`);
            const { notes } = await t.reading({ bottom: true });
            assert.equal(notes.length, 101);
            assert.ok(notes[0].text.startsWith("Lorem ipsum") && !notes[0].text.includes("Source"), "footnote 1 took in its neighbours");
            notes.slice(1).forEach((note, i) => assert.equal(note.text, `Source ${i + 2}, p. ${i + 2}.`));
            await t.editing();
            await t.undo();
            await t.expectText(before);
        },
    },
];
