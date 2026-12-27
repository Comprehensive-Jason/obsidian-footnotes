import assert from "node:assert/strict";
import { sleep } from "../driver.mjs";
import { popOut } from "./02-popup.mjs";

export const theme = "Copy, cut, and paste";
const paragraph = "A paragraph with a shared footnote[^shared] and another use of it[^shared], one with its own footnote[^own], and a chained one[^chain].";
const definitions = "[^shared]: used twice above\n[^own]: used once\n[^chain]: this body cites[^inner] another\n[^inner]: only the chained body cites this";
const source = `${paragraph}\n\nSomewhere else.\n\n${definitions}\n`;
const target = "Existing[^1] text.\n\n[^1]: an existing one\n";
const own = "one with its own footnote[^own]";

/** Opens the source and the paste target side by side, copies the paragraph, and goes to the target. */
async function copyAcross(t) {
    const from = await t.note(source);
    const to = await t.note(target, { newPane: true });
    await t.switchTo(from);
    await t.select(paragraph);
    await t.key("Mod+C");
    await sleep(150);
    await t.switchTo(to);
    return { from, to };
}
async function pasteAt(t, spot) {
    await t.forgetNotices();
    if (spot) await t.caret(spot);
    await t.key("Mod+V");
    await sleep(250);
}

/** Pops the note out into its own window, selects the sentence there, and presses the shortcut. */
async function fromPopOut(t, combo) {
    await t.note(source);
    await popOut(t);
    await t.select(own);
    await t.key(combo);
    await sleep(250);
    const note = await t.text();
    t.page = t.main;
    assert.equal(await t.clipboardText(), `${own}\n\n[^own]: used once`);
    return note;
}

export const checks = [
    {
        name: "a copy in a pop-out window takes the definitions along",
        settings: {},
        async run(t) {
            assert.equal(await fromPopOut(t, "Mod+C"), source);
        },
    },
    {
        name: "a cut in a pop-out window takes the definitions along and leaves none behind",
        settings: {},
        async run(t) {
            assert.equal(await fromPopOut(t, "Mod+X"), source.replace(own, "").replace("[^own]: used once\n", ""));
        },
    },
    {
        name: "into another note: text and definitions land, it renders, and one undo removes both",
        settings: {},
        async run(t) {
            await copyAcross(t);
            await pasteAt(t, "Existing[^1] text.|");
            await t.expectNotice("Pasted with 4 footnote definitions: 4 added.");
            await t.expectText(`Existing[^1] text.${paragraph}\n\n[^1]: an existing one\n${definitions}\n`);
            const { notes, references } = await t.reading();
            assert.equal(notes.length, 5);
            assert.equal(references.length, 5);
            await t.editing();
            await t.undo();
            await t.expectText(target);
        },
    },
    {
        name: "a second paste reuses the definitions, and a clash renames only the one that clashes",
        settings: {},
        async run(t) {
            await copyAcross(t);
            await pasteAt(t, "Existing[^1] text.|");
            await t.expectNotice(/4 added/);
            await pasteAt(t);
            await t.expectNotice(/4 reused/);
            const twice = await t.text();
            assert.equal(twice.split("[^own]: ").length - 1, 1);
            // a fresh target whose own [^own] says something else
            await t.page.eval((text) => window.__live.view().editor.setValue(text), `Existing[^1] text[^own].\n\n[^1]: an existing one\n[^own]: a different body\n`);
            await sleep(300);
            await pasteAt(t, "text[^own].|");
            await t.expectNotice(/1 renamed/);
            await t.expectHas("footnote[^own-2], and", "[^own-2]: used once", "[^own]: a different body");
            await pasteAt(t);
            await t.expectNotice("Pasted with 4 footnote definitions: 3 reused and 1 matched an existing footnote (same definition, different name).");
        },
    },
    {
        name: "a numbered footnote keeps its number where it is free, and takes the next where it is not",
        settings: {},
        async run(t) {
            const from = await t.note(target);
            const to = await t.note(source, { newPane: true });
            await t.switchTo(from);
            await t.select("Existing[^1]");
            await t.key("Mod+C");
            await sleep(150);
            await t.switchTo(to);
            await pasteAt(t, "Somewhere else.|");
            await t.expectHas("Somewhere else.Existing[^1]", "[^1]: an existing one");
            await t.page.eval((text) => window.__live.view().editor.setValue(text), `Other[^1] note.\n\n[^1]: not the same\n`);
            await sleep(300);
            await pasteAt(t, "note.|");
            await t.expectText("Other[^1] note.Existing[^2]\n\n[^1]: not the same\n[^2]: an existing one\n");
        },
    },
    {
        name: "a cut takes its definition in the same undo step, and a paste brings both back",
        settings: {},
        async run(t) {
            await t.note(source);
            await t.select(own);
            await t.key("Mod+X");
            await t.expectLacks("[^own]");
            await t.expectNotice(/^Cut with 1 footnote definition/);
            await t.undo();
            await t.expectText(source);
            await t.select(own);
            await t.key("Mod+X");
            await sleep(150);
            await pasteAt(t, "Somewhere else.|");
            await t.expectHas(`Somewhere else.${own}`, "[^own]: used once");
        },
    },
    {
        name: "cutting one of two uses leaves the definition, and the copy pastes back onto it",
        settings: {},
        async run(t) {
            await t.note(source);
            await t.select("another use of it[^shared]");
            await t.key("Mod+X");
            await t.expectHas("[^shared]: used twice above");
            await t.expectNoNotice();
            assert.ok((await t.clipboardText()).includes("[^shared]: used twice above"));
            await pasteAt(t, "Somewhere else.|");
            await t.expectNotice(/1 reused/);
            assert.equal((await t.text()).split("[^shared]: ").length - 1, 1);
        },
    },
    {
        name: "a cut in the search box leaves the note alone",
        settings: {},
        async run(t) {
            await t.note(source);
            await t.select(own);
            await t.key("Mod+F");
            await t.page.until("the search box", () => document.activeElement?.closest(".document-search-container"));
            await t.page.eval(() => document.activeElement.select());
            await t.type("paragraph");
            await t.key("Mod+A");
            await t.key("Mod+X");
            await t.page.until("the search box to empty", () => document.activeElement.value === "");
            assert.equal(await t.text(), source);
            await t.expectNoNotice();
            await t.key("Escape");
        },
    },
    {
        name: "a cut in the note's title leaves the note alone",
        settings: {},
        async run(t) {
            await t.note(source, { name: "Title to cut" });
            await t.select(own);
            const at = await t.page.eval(() => {
                const box = window.__live.view().containerEl.querySelector(".inline-title").getBoundingClientRect();
                return { x: box.left + 20, y: box.top + box.height / 2 };
            });
            await t.page.click(at.x, at.y, { count: 2 });
            await t.key("Mod+X");
            await sleep(200);
            const title = await t.page.eval(() => window.__live.view().containerEl.querySelector(".inline-title").textContent);
            assert.ok(title.length < "Title to cut".length, `the title is still ${JSON.stringify(title)}`);
            assert.equal(await t.text(), source);
            await t.expectNoNotice();
            await t.type("Title ");
        },
    },
    {
        name: "another app gets the text, a blank line, and the definition lines",
        settings: {},
        async run(t) {
            await copyAcross(t);
            const plain = (await t.clipboardText()).replaceAll("\r\n", "\n").trimEnd();
            assert.equal(plain, `${paragraph}\n\n${definitions}`);
            await pasteAt(t, "Existing[^1] text.|");
            assert.ok((await t.text()).endsWith(`[^1]: an existing one\n${definitions}\n`), "the definitions are not at the bottom");
        },
    },
    {
        name: "cut, through another app, and back: it lands as a footnote again",
        settings: {},
        async run(t) {
            await t.note(source);
            await t.select(own);
            await t.key("Mod+X");
            await sleep(150);
            const plain = await t.clipboardText();
            assert.match(plain.replaceAll("\r\n", "\n"), /^one with its own footnote\[\^own\]\n\n\[\^own\]: used once\s*$/);
            await t.copyElsewhere(plain);
            await pasteAt(t, "Somewhere else.|");
            await t.expectHas(`Somewhere else.${own}\n\n[^shared]: used twice above`);
            assert.equal((await t.text()).split("[^own]: used once").length - 1, 1);
        },
    },
    {
        name: "a footnote of more than 1,024 characters is cut and pasted with a second one, and both arrive",
        settings: {},
        async run(t) {
            // Obsidian looks only so far into a definition for its end, so the
            // two need a blank line between them (review of 2026-12-24)
            const long = "oyster ".repeat(200).trim();
            const cited = "Long one[^long] and short one[^short].";
            const to = await t.note("Target note.\n");
            await t.note(`${cited}\n\n[^long]: ${long}\n\n[^short]: the second note\n`);
            await t.select(cited);
            await t.key("Mod+X");
            await sleep(150);
            await t.quickSwitch(to);
            await pasteAt(t, "Target note.|");
            await t.expectText(`Target note.${cited}\n\n[^long]: ${long}\n\n[^short]: the second note`);
            await t.reading({ bottom: true });
            const drawn = await t.page.eval(() => [...window.__live.view().previewMode.containerEl.querySelectorAll(".footnotes li")].map((li) => li.textContent.trim().slice(0, 15)));
            assert.equal(drawn.length, 2, JSON.stringify(drawn));
            assert.match(drawn[1], /^the second note/);
        },
    },
];
