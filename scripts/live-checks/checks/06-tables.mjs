import assert from "node:assert/strict";
import { sleep } from "../driver.mjs";

export const theme = "Tables";
const table = "Above.\n\n| Insert here    | And here          |\n| -------------- | ----------------- |\n| Click in me () | Named one here () |\n\nBelow.\n";

/** Clicks into a table cell as drawn in Live Preview. */
export async function clickCell(t, words) {
    await t.page.until("the table to be drawn", () => !!document.querySelector(".cm-table-widget td"));
    const at = await t.page.eval((words) => {
        const cell = [...document.querySelectorAll(".cm-table-widget td")].find((td) => td.textContent.includes(words));
        const box = cell.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, words);
    await t.page.click(at.x, at.y);
    await t.page.until("the cell's own editor", (words) => {
        const editor = document.activeElement?.closest(".cm-table-widget .cm-content");
        return !!editor && editor.textContent.includes(words);
    }, [words]);
}

const cell = () => window.__live.cm().constructor.findFromDOM(document.activeElement).state.doc.toString();

export const checks = [
    {
        name: "the inline key inside a cell writes the footnote and shows no refusal",
        settings: {},
        async run(t) {
            await t.note(table);
            await clickCell(t, "Click in me");
            await t.key("End");
            await t.key("Left");
            await t.press("inline");
            await t.type("a source");
            await t.expectHas("Click in me (^[a source])");
            await t.expectNoNotice(/No footnote was created/);
        },
    },
    {
        name: "a selection with a list-like line in a cell is refused and the cell stays as it was",
        settings: {},
        async run(t) {
            await t.note(table);
            await clickCell(t, "Named one here");
            await t.key("Mod+A");
            await t.type("Sources:");
            await t.key("Shift+Enter");
            await t.type("- Smith");
            await sleep(200);
            const before = await t.page.eval(cell);
            assert.match(before, /Sources:.*- Smith/s);
            await t.key("Mod+A");
            await t.press("numbered");
            await t.expectNotice("No footnote was created: Obsidian wouldn't read it as a footnote here.");
            assert.equal(await t.page.eval(cell), before);
            await t.expectLacks("[^");
        },
    },
];
