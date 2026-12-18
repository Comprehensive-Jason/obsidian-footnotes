import assert from "node:assert/strict";
import { sleep } from "../driver.mjs";

export const theme = "Settings page";

/** One row of the settings, by its name. */
const row = (name) => {
    const item = [...document.querySelectorAll(".setting-item")].find((el) => el.querySelector(".setting-item-name")?.textContent === name);
    if (!item) return null;
    const box = item.getBoundingClientRect();
    return {
        disabled: item.classList.contains("is-disabled"),
        bold: [...item.querySelectorAll(".setting-item-description b")].map((el) => el.textContent),
        code: [...item.querySelectorAll(".setting-item-description code")].map((el) => el.textContent),
        bullets: [...item.querySelectorAll(".setting-item-description li")].map((el) => el.textContent),
        choices: [...(item.querySelector("select")?.options ?? [])].map((el) => el.textContent),
        chosen: item.querySelector("select")?.selectedOptions[0].textContent,
        cutOff: box.right > innerWidth + 1 || item.querySelector(".setting-item-description").scrollWidth > item.querySelector(".setting-item-description").clientWidth + 1,
    };
};

async function choose(page, name, choice) {
    await page.eval((name, choice) => {
        const item = [...document.querySelectorAll(".setting-item")].find((el) => el.querySelector(".setting-item-name")?.textContent === name);
        const select = item.querySelector("select");
        select.value = [...select.options].find((option) => option.textContent === choice).value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
    }, name, choice);
    await sleep(200);
}

async function openLinting(page) {
    await page.eval(() => [...document.querySelectorAll(".setting-item.mod-navigable")].find((el) => el.querySelector(".setting-item-name")?.textContent === "Linting").click());
    await page.until("the Linting page", () => [...document.querySelectorAll(".setting-item-name")].some((el) => el.textContent === "Lint on save"));
    await sleep(200);
}

async function search(page, words) {
    await page.eval(() => document.querySelector(".setting-search-container input").focus());
    await page.send("Input.insertText", { text: words });
    return page.until("the settings search", () => {
        const results = document.querySelector(".setting-search-results");
        return results && results.style.display !== "none" && results.textContent;
    });
}

export const checks = [
    {
        name: "every description's names are bold, its syntax is code, and its lists are lists",
        settings: {},
        async run(t) {
            await t.note("x\n");
            const page = await t.openSettings();
            const bullets = { "Preferred footnote naming style": 3, "Placement relative to punctuation": 3, "Per-note footnote prefix": 2, "Carry footnote definitions on copy, cut, and paste": 2 };
            for (const [name, count] of Object.entries(bullets)) {
                const seen = await page.eval(row, name);
                assert.equal(seen.bullets.length, count, name);
                assert.equal(seen.cutOff, false, `${name} is cut off`);
            }
            const naming = await page.eval(row, "Preferred footnote naming style");
            assert.ok(naming.bold.includes("Keep as written") && naming.code.includes("[^Smith]"), JSON.stringify(naming));
            const prefix = await page.eval(row, "Per-note footnote prefix");
            assert.ok(prefix.bold.includes("Set footnote prefix") && prefix.code.includes("[^2-1]"), JSON.stringify(prefix));
            await t.shot("Settings, top: do the descriptions read well?", { page });
            await page.eval(() => [...document.querySelectorAll(".setting-item-name")].find((el) => el.textContent === "Preferred footnote naming style").scrollIntoView({ block: "start" }));
            await sleep(200);
            await t.shot("Settings, the naming style and the prefix.", { page });
            await page.eval(() => document.querySelector(".vertical-tab-content").scrollTo(0, 1e6));
            await sleep(200);
            await t.shot("Settings, bottom.", { page });
            await openLinting(page);
            await t.shot("The Linting page, top.", { page });
            await page.eval(() => document.querySelector(".vertical-tab-content").scrollTo(0, 1e6));
            await sleep(200);
            await t.shot("The Linting page, bottom.", { page });
        },
    },
    {
        name: "placement has three choices and starts on After punctuation",
        settings: {},
        async run(t) {
            await t.note("x\n");
            const page = await t.openSettings();
            const seen = await page.eval(row, "Placement relative to punctuation");
            assert.deepEqual(seen.choices, ["After punctuation", "Before punctuation", "Don't move"]);
            assert.equal(seen.chosen, "After punctuation");
        },
    },
    {
        name: "the settings search finds placement, and finds naming by the word meaningful",
        settings: {},
        async run(t) {
            await t.note("x\n");
            let page = await t.openSettings();
            assert.match(await search(page, "placement"), /Placement relative to punctuation/);
            await page.eval(() => { document.querySelector(".setting-search-container input").select(); });
            assert.ok(await search(page, "meaningful"));
            await page.until("the naming setting", () => document.querySelector(".setting-search-results").textContent.includes("Preferred footnote naming style"));
        },
    },
    {
        name: "Apply the note's footnote prefix is greyed out while prefixes are off, and live once they are on",
        settings: { enableFootnotePrefix: false },
        async run(t) {
            await t.note("x\n");
            const page = await t.openSettings();
            await openLinting(page);
            assert.equal((await page.eval(row, "Apply the note's footnote prefix")).disabled, true);
            await t.page.eval(() => app.setting.close());
            await sleep(400);
            await t.settings({ enableFootnotePrefix: true });
            const again = await t.openSettings();
            await openLinting(again);
            assert.equal((await again.eval(row, "Apply the note's footnote prefix")).disabled, false);
        },
    },
    {
        name: "Don't move greys out the placement lint rule, a press lands at the word, and lint moves nothing",
        settings: { enablePopupEditor: false },
        async run(t) {
            await t.note('This is "some bravo". The end.\n');
            const page = await t.openSettings();
            await choose(page, "Placement relative to punctuation", "Don't move");
            await openLinting(page);
            assert.equal((await page.eval(row, "Fix footnote reference placement")).disabled, true);
            await t.page.eval(() => app.setting.close());
            await sleep(300);
            await t.page.eval(() => window.__live.view().editor.focus());
            await t.caret('some bra|vo"');
            await t.press("numbered");
            await t.expectHas('This is "some bravo[^1]". The end.');
            await t.command("Lint footnotes");
            await sleep(300);
            await t.expectHas('This is "some bravo[^1]". The end.');
        },
    },
];
