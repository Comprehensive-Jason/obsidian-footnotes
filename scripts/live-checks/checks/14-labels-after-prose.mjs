import assert from "node:assert/strict";

export const theme = "Definition labels right after a prose line";
const prose = "After a paragraph line, reference before it, alpha[^p1] here:\npara line\n[^p1]: after a paragraph\n\nAfter a paragraph line, reference after it:\npara line\n[^p2]: after a paragraph again\n\nuse it here[^p2] too.\n\nAfter a list item, bravo[^l1] here:\n- item\n[^l1]: after a list item\n\nAfter a quote line, charlie[^q1] here:\n> quote\n[^q1]: after a quote line\n\nInside a callout, under its body line, delta[^cb] here:\n> [!note]\n> callout body\n> [^cb]: under the callout body\n\nTwo labels under a paragraph, echo[^d1] and foxtrot[^d2] here:\n[^d2]: first label\n[^d1]: second label\n";
const real = "After a blank line, golf[^c1] here:\n\n[^c1]: after a blank line\n\nAfter a heading, hotel[^c2] here:\n# Heading line\n[^c2]: after a heading\n\nAfter a closed fence, india[^c3] here:\n```\ncode\n```\n[^c3]: after a closed fence\n\nInside a callout, right under its title line, juliet[^c4] here:\n> [!note]\n> [^c4]: under the callout title\n\nInside a quote after a blank quote line, kilo[^c5] here:\n> quote body\n>\n> [^c5]: after the quote's blank line\n";

export const checks = [
    {
        name: "a label glued under prose is plain text, and no footnote renders",
        settings: {},
        async run(t) {
            await t.note(prose);
            const { references, notes, body } = await t.reading();
            assert.deepEqual(references, []);
            assert.deepEqual(notes, []);
            for (const words of ["after a paragraph", "after a paragraph again", "after a list item", "after a quote line", "under the callout body", "first label", "second label"]) assert.ok(body.includes(words), `the label line "${words}" should read as prose`);
        },
    },
    {
        name: "the five labels Obsidian does accept render as footnotes",
        settings: {},
        async run(t) {
            await t.note(real);
            const { references, notes } = await t.reading();
            assert.deepEqual(references, ["[1]", "[2]", "[3]", "[4]", "[5]"]);
            assert.deepEqual(notes.map((note) => note.text), ["after a blank line", "after a heading", "after a closed fence", "under the callout title", "after the quote's blank line"]);
        },
    },
];
