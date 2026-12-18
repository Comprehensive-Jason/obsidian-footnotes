import assert from "node:assert/strict";

export const theme = "Protected text";
const comments = `Hidden reference, live definition: november[^n1] here.
%%
A commented paragraph with a hidden reference[^n2] in it.
%%

Dead definition: oscar[^o1] here.
%%
[^o1]: this definition sits inside a comment and never renders
%%

Inline comment with a hidden reference: papa %%hidden[^n3]%% here.

Numbering counts hidden references: romeo[^1] %%hidden[^2]%% sierra[^3] here.

A comment-only line is still a paragraph line, tango[^p9] here:
%% a comment-only line %%
[^p9]: a label right under a comment line (lazy)

An HTML comment line is a block, uniform[^h1] here:
<!-- an HTML comment line -->
[^h1]: a label right under an HTML comment line (a definition)

[^n1]: november
[^n2]: the hidden reference's definition
[^n3]: papa's hidden reference's definition
[^1]: romeo
[^2]: the hidden second reference's definition
[^3]: sierra
`;

export const checks = [
    {
        name: "%% comments: Reading view agrees with the plugin on what is a footnote",
        settings: {},
        async run(t) {
            await t.note(comments);
            const { references, notes, body } = await t.reading();
            t.measures.push(`references ${references.join("")}`);
            // the hidden ones take a number and a line in the list, but show no marker
            assert.deepEqual(notes.map((note) => note.text), [
                "november", "the hidden reference's definition", "papa's hidden reference's definition",
                "romeo", "the hidden second reference's definition", "sierra",
                "a label right under an HTML comment line (a definition)",
            ]);
            assert.ok(notes.every((note) => note.backArrows >= 1), "a footnote in the list lacks its back arrow");
            assert.deepEqual(references, ["[1]", "[4]", "[6]", "[7]"]);
            // Reading view drops the brackets of a reference with no definition,
            // so a dead [^o1] reads "o1", as plain text
            assert.match(body, /oscar\S*o1\S* here/);
            assert.match(body, /tango\S*p9\S* here/);
            assert.match(body, /p9\S*: a label right under a comment line/);
            await t.shot("Comments: november, romeo, sierra, and uniform have markers; oscar and tango are plain text.");
        },
    },
    {
        name: "a note that ends inside an open fence: lint gathers the definitions above it",
        settings: { enableFootnoteSectionHeading: true, footnoteSectionHeading: "## Sheet 11b footnotes", enablePopupEditor: false },
        async run(t) {
            const open = "```\ncode in a fence that never closes\n";
            await t.note(`alpha[^a] and bravo[^b] here.\n\n[^a]: alpha's definition\n[^b]: bravo's definition\n\nProse between the definitions and the heading.\n\n## Sheet 11b footnotes\n\n${open}`);
            await t.command("Lint footnotes");
            await t.expectLacks("here.\n\n[^a]:");
            const text = await t.text();
            const [heading, a, b, fence] = ["## Sheet 11b footnotes", "[^a]: alpha's definition", "[^b]: bravo's definition", "```\ncode in a fence that never closes"].map((part) => text.indexOf(part));
            assert.ok(heading !== -1 && heading < a && a < b && b < fence, text);
            const { references, notes, bodyHtml } = await t.reading();
            assert.deepEqual(references, ["[1]", "[2]"]);
            assert.deepEqual(notes.map((note) => note.text), ["alpha's definition", "bravo's definition"]);
            assert.match(bodyHtml, /<pre[^>]*>.*<code[^>]*>code in a fence that never closes/s);
        },
    },
];
