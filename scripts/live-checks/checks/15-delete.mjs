import assert from "node:assert/strict";
import { sleep } from "../driver.mjs";
import { clickCell } from "./06-tables.mjs";

export const theme = "Delete footnote everywhere";
const body = "A footnote cited twice[^twice] and again here[^twice], a right-click fixture[^menu], a chained one[^chain] whose definition cites another footnote, and one inside a list item below.\n\n- item with a footnote[^item]\n- [^item]: defined inside the list item\n\n";
const definitions = "[^twice]: cited twice\n[^menu]: the right-click fixture\n[^chain]: this body cites[^inner] another footnote\n[^inner]: only the chained body cites this one\n";
const text = body + definitions;

const withCaret = (name, caret, run) => ({
    name,
    settings: {},
    async run(t) {
        await t.note(text);
        await t.caret(caret);
        await t.command("Delete footnote everywhere");
        await run(t);
    },
});
const twiceGone = text.replaceAll("[^twice]: cited twice\n", "").replaceAll("[^twice]", "");

export const checks = [
    {
        name: "with the caret in a table cell, the cell's footnote goes, not one selected in the text before",
        settings: {},
        async run(t) {
            const text = "Prose with one[^prose] here.\n\n| a | b |\n| --- | --- |\n| cell[^cell] | d |\n\n[^prose]: in the prose\n[^cell]: in the cell\n";
            await t.note(text);
            await t.select("[^prose] here", "[^prose] here");
            await clickCell(t, "cell");
            await t.key("End");
            await t.key("Left");
            await t.command("Delete footnote everywhere");
            await t.expectHas("one[^prose] here.", "[^prose]: in the prose");
            await t.expectLacks("[^cell]");
        },
    },
    withCaret("both references and the definition go, the toast counts them, and one undo brings all back", "cited twice[^tw|ice]", async (t) => {
        await t.expectText(twiceGone);
        await t.expectNotice(/2 references and 1 definition/);
        t.measures.push((await t.notices())[0]);
        await t.shot("The toasts after a delete: do the counts read clearly?", { selector: ".notice" });
        const caretWas = "cited twice[^tw|ice]";
        await t.undo();
        await t.expectText(text);
        assert.ok((await t.caretLine()).includes(caretWas), await t.caretLine());
    }),
    withCaret("the definition's label works the same as a reference", "[^tw|ice]: cited", async (t) => {
        await t.expectText(twiceGone);
    }),
    withCaret("a chained footnote goes, and the alert names the one nothing references now", "chained one[^ch|ain]", async (t) => {
        await t.expectLacks("[^chain]");
        await t.expectHas("[^inner]: only the chained body cites this one");
        await t.expectNotice(/\[\^inner\].*(nothing references|no references)|nothing references.*\[\^inner\]/);
    }),
    withCaret("inside a list item the text goes and the bullet stays, as Obsidian's own delete leaves it", "with a footnote[^it|em]", async (t) => {
        await t.expectText(text.replace("footnote[^item]", "footnote").replace("- [^item]: defined inside the list item", "- "));
    }),
    {
        name: "with the popup open, the first press settles the popup and deletes nothing",
        settings: { enablePopupEditor: true },
        async run(t) {
            await t.note(text);
            await t.caret("fixture[^me|nu],");
            await t.press("numbered");
            await t.popup();
            await t.command("Delete footnote everywhere");
            await t.popupGone();
            await sleep(400);
            assert.equal(await t.text(), text);
        },
    },
    {
        name: "right-click offers it in red with a bin icon, under Rename footnote, in a group right above Obsidian's own item, and it works like the command",
        settings: {},
        async run(t) {
            await t.note(text);
            const items = await t.rightClick("fixture[^me|nu],");
            const own = items.find((item) => item.title === "Delete footnote everywhere");
            assert.ok(own, JSON.stringify(items));
            assert.match(own.icon, /trash|delete/);
            const rename = items.findIndex((item) => item.title === "Rename footnote");
            assert.equal(items.indexOf(own), rename + 1, "the item is not right under Rename footnote");
            assert.equal(own.section, items[rename].section);
            assert.equal(own.red, true, "the item is not red");
            const obsidians = items.find((item) => item.title === "Delete footnote and reference");
            assert.ok(obsidians, "Obsidian's own item is gone");
            assert.notEqual(own.section, obsidians.section);
            assert.equal(items.indexOf(obsidians), items.indexOf(own) + 1, "the footnote group does not sit right above Obsidian's own item");
            await t.shot("The whole right-click menu, with both delete items.", { selector: ".menu" });
            await t.chooseMenu("Delete footnote everywhere");
            await t.expectText(text.replace("[^menu]: the right-click fixture\n", "").replace("[^menu]", ""));
            await t.expectNotice(/1 reference and 1 definition/);
        },
    },
    {
        // Obsidian 1.16 changed its own item: it deletes the reference under
        // the caret, and the definition only with the last reference (1.15
        // took the definition at once)
        name: "Obsidian's own item still works beside ours: it deletes the clicked reference, and the definition with the last one",
        settings: {},
        async run(t) {
            await t.note(text);
            const count = async () => (await t.text()).split("[^twice]").length - 1;
            assert.equal(await count(), 3);
            await t.rightClick("cited twice[^tw|ice]");
            await t.chooseMenu("Delete footnote and reference");
            await t.page.until("Obsidian's delete", () => window.__live.view().editor.getValue().split("[^twice]").length - 1 === 2);
            assert.ok((await t.text()).includes("[^twice]: cited twice"), "the definition went while a reference was left");
            await t.rightClick("again here[^tw|ice]");
            await t.chooseMenu("Delete footnote and reference");
            await t.page.until("Obsidian's second delete", () => !window.__live.view().editor.getValue().includes("[^twice]"));
        },
    },
    {
        name: "a task whose only text is the footnote keeps its box in Reading view",
        settings: {},
        async run(t) {
            await t.note("- [ ] [^gone]\n- [ ] keep this one\n\n[^gone]: a whole task made into a footnote\n");
            await t.caret("[^go|ne]\n- [ ] keep");
            await t.command("Delete footnote everywhere");
            await t.expectHas("- [ ] \n- [ ] keep this one");
            await t.expectLacks("gone");
            await t.reading();
            const boxes = await t.page.eval(() => window.__live.view().previewMode.containerEl.querySelectorAll("input[type=checkbox]").length);
            assert.equal(boxes, 2);
        },
    },
];
