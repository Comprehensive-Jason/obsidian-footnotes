import assert from "node:assert/strict";
import { sleep } from "../driver.mjs";

export const theme = "Linting";
const messy = "start messy[^20] references[^10] here\n\n[^20]: twenty, used first\n[^10]: ten, used second\n";
const tidy = "start messy[^1] references[^2] here\n\n[^1]: twenty, used first\n[^2]: ten, used second\n";
const filler = (word) => Array.from({ length: 50 }, (_, i) => `${word} paragraph ${i + 1}.`).join("\n\n");
const folds = () => (window.__live.view().currentMode.getFoldInfo?.()?.folds ?? []).map((fold) => fold.from);

export const checks = [
    {
        name: "Ctrl+S lints, and one undo brings the mess back",
        settings: { lintOnSave: true },
        async run(t) {
            await t.note(messy);
            await t.caret("messy|[^20]");
            await t.key("Mod+S");
            await t.expectText(tidy);
            await t.undo();
            await t.expectText(messy);
        },
    },
    {
        name: "Ctrl+S in a definition being written: the view and the typing follow it down",
        settings: { lintOnSave: true },
        async run(t) {
            await t.note(`Top[^7] line.\n\n${filler("Early")}\n\n[^7]: being written\n\n${filler("Late")}\n`);
            await t.caret("[^7]: being written|");
            await t.key("Mod+S");
            await t.page.until("the definition to move", () => /\[\^1\]: being written\n*$/.test(window.__live.view().editor.getValue()));
            await t.type("X");
            await t.expectHas("[^1]: being writtenX");
            const visible = await t.page.eval(() => {
                const cm = window.__live.cm();
                const caret = cm.coordsAtPos(cm.state.selection.main.head);
                const box = cm.scrollDOM.getBoundingClientRect();
                return !!caret && caret.top >= box.top && caret.bottom <= box.bottom;
            });
            assert.ok(visible, "the caret is off screen after the jump");
        },
    },
    {
        name: "Ctrl+S keeps a folded heading and a folded list folded, and the caret still",
        settings: { lintOnSave: true },
        async run(t) {
            const before = "Keep the caret here.\n\n- parent item\n    - child one[^20]\n    - child two\n\n## Folded section\n\nInside it[^10], a reference.\n\n## Next section\n\nText.\n\n[^20]: twenty\n[^10]: ten\n";
            await t.note(before);
            for (const line of [2, 6]) {
                await t.page.eval((line) => {
                    window.__live.view().editor.setCursor({ line, ch: 0 });
                    app.commands.executeCommandById("editor:toggle-fold");
                }, line);
                await sleep(200);
            }
            assert.deepEqual(await t.page.eval(folds), [2, 6]);
            await t.caret("Keep the caret| here.");
            await t.key("Mod+S");
            await t.expectHas("child one[^1]", "Inside it,[^2] a reference");
            await sleep(300);
            assert.deepEqual(await t.page.eval(folds), [2, 6], "a fold opened");
            assert.equal(await t.caretLine(), "Keep the caret| here.");
        },
    },
    {
        name: "switching between notes lints nothing",
        settings: { lintOnFootnoteCreation: true },
        async run(t) {
            const first = await t.note(messy);
            await t.note("Another note.\n", { newPane: true });
            await t.switchTo(first);
            await sleep(700);
            assert.equal(await t.text(), messy);
            await t.expectNoNotice();
        },
    },
    {
        name: "with every rule off, the command and Ctrl+S both say so",
        settings: {
            lintOnSave: true, lintFixPunctuation: false, lintMoveToBottom: false, lintFixLazyDefinitions: false, lintApplyPrefix: false, lintReindex: false,
            lintDeleteOrphanedReferences: false, lintDeleteOrphanedDefinitions: false, lintMergeDuplicateDefinitions: false,
        },
        async run(t) {
            const message = "All lint rules are turned off in the plugin settings, so there is nothing to lint.";
            await t.note(messy);
            await t.command("Lint footnotes");
            await t.expectNotice(message);
            await t.forgetNotices();
            await t.key("Mod+S");
            await t.expectNotice(message);
            assert.equal(await t.text(), messy);
        },
    },
    {
        name: "the palette offers Delete everywhere and both convert commands, and each has an icon to show",
        settings: {},
        async run(t) {
            await t.note(messy);
            for (const name of ["Delete footnote everywhere", "Convert inline footnotes to normal footnotes", "Convert normal footnotes to inline footnotes"]) {
                const offers = await t.paletteOffers(name);
                assert.equal(offers[0].name, `Footnote Shortcut${name}`);
            }
            const without = await t.page.eval(() => Object.values(app.commands.commands).filter((command) => command.id.startsWith("obsidian-footnotes:") && !command.icon).map((command) => command.name));
            assert.deepEqual(without, []);
        },
    },
    {
        name: "a divider as the section heading is found again, however often the note is linted",
        settings: { enableFootnoteSectionHeading: true, footnoteSectionHeading: "<hr>" },
        async run(t) {
            await t.note("Intro[^1] here.\n\n[^1]: one\n\nLast words.\n");
            for (let i = 0; i < 3; i++) await t.command("Lint footnotes");
            await t.expectHas("Last words.\n\n<hr>\n\n[^1]: one");
            assert.equal((await t.text()).split("<hr>").length - 1, 1);
        },
    },
    {
        name: "Lint on save says nothing in a note without footnotes",
        settings: { lintOnSave: true },
        async run(t) {
            await t.note("Plain words only.\n");
            await t.caret("Plain| words");
            await t.forgetNotices();
            await t.key("Mod+S");
            await sleep(500);
            await t.expectNoNotice();
        },
    },
];
