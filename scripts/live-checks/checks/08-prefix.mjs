import assert from "node:assert/strict";

export const theme = "Footnote prefix";
const settings = { enableFootnotePrefix: true };
const text = "---\nfootnote-prefix: P-\n---\nOne prefixed footnote[^P-1] exists.\n\n[^P-1]: the first prefixed footnote\n";

export const checks = [
    {
        name: "the dialog opens with the note's prefix filled in, selected, and ready to type over",
        settings,
        async run(t) {
            await t.note(text);
            await t.command("Set footnote prefix");
            const dialog = await t.dialog();
            assert.equal(dialog.value, "P-");
            assert.equal(dialog.selected, "P-");
            await t.shot("The Set footnote prefix dialog.", { selector: ".footnote-shortcut-text-modal" });
        },
    },
    {
        name: "an invalid prefix in the note is shown as it is, and Esc leaves it alone",
        settings,
        async run(t) {
            const bad = text.replace("footnote-prefix: P-", "footnote-prefix: bad prefix");
            await t.note(bad);
            await t.command("Set footnote prefix");
            assert.equal((await t.dialog()).value, "bad prefix");
            await t.key("Escape");
            await t.dialogGone();
            assert.equal(await t.text(), bad);
        },
    },
    {
        name: "in Reading view the palette still offers Set footnote prefix, and no other footnote command",
        settings,
        async run(t) {
            await t.note(text);
            await t.reading();
            const offers = (await t.paletteOffers("footnote")).map((offer) => offer.name).filter((name) => name.startsWith("Footnote Shortcut"));
            assert.deepEqual(offers, ["Footnote ShortcutSet footnote prefix"]);
        },
    },
];
