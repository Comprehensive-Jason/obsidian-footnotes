import assert from "node:assert/strict";

export const theme = "Selected blocks in a footnote";

const fixtures = {
    list: "before the list\n\n- alpha\n    - nested\n- beta\n\nafter the list",
    callout: "before the callout\n\n> [!note] Heads up\n> callout body\n\nafter the callout",
    table: "before the table\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nafter the table",
};

/**
 * Selects a whole fixture, presses the numbered key, and asks the footnote
 * Reading view drew a few questions. `look` runs inside the app on the
 * footnote's list item and returns what is missing, or nothing.
 */
const block = (name, fixture, look, { through = fixture } = {}) => ({
    name,
    settings: { enablePopupEditor: false },
    async run(t) {
        await t.note(`Intro line.\n\n${fixture}\n\nOutro line.\n`, { mode: "source" });
        await t.select(through);
        await t.press("numbered");
        await t.expectHas("[^1]: ");
        const { notes } = await t.reading();
        assert.equal(notes.length, 1, "one footnote should render");
        await t.page.until("the footnote to draw the block", look, [], (missing) => missing === "", 4000);
        await t.shot(`The footnote at the bottom: ${name}.`, { selector: ".markdown-preview-view section.footnotes" });
        await t.editing();
        await t.undo();
        await t.expectText(`Intro line.\n\n${fixture}\n\nOutro line.\n`);
    },
});

export const checks = [
    block("a bulleted list keeps its nesting", fixtures.list, () => {
        const li = document.querySelector("section.footnotes li");
        return li.querySelector("ul > li > ul > li")?.textContent.trim() === "nested" && li.querySelectorAll("ul").length === 2 ? "" : li.innerHTML;
    }),
    block("a numbered list and a task item", "before numbers\n\n1. first\n2. second\n- [ ] task item\n\nafter numbers", () => {
        const li = document.querySelector("section.footnotes li");
        return li.querySelectorAll("ol > li").length === 2 && li.querySelector("ul input[type=checkbox]") ? "" : li.innerHTML;
    }),
    block("a blockquote", "before the quote\n\n> quoted line\n> second quoted\n\nafter the quote", () => {
        const li = document.querySelector("section.footnotes li");
        return /quoted line\s*second quoted/.test(li.querySelector("blockquote")?.textContent ?? "") ? "" : li.innerHTML;
    }),
    block("a callout", fixtures.callout, () => {
        const li = document.querySelector("section.footnotes li");
        return li.querySelector(".callout[data-callout=note] .callout-title")?.textContent.trim() === "Heads up" && li.querySelector(".callout-content")?.textContent.trim() === "callout body" ? "" : li.innerHTML;
    }),
    block("a horizontal rule", "before the rule\n\n---\n\nafter the rule", () => {
        const li = document.querySelector("section.footnotes li");
        return li.querySelectorAll("hr").length === 1 && !li.querySelector("h1,h2") && !li.textContent.includes("---") ? "" : li.innerHTML;
    }),
    block("a heading's text", "before the heading\n\n## Section title\n\nafter the heading", () => {
        const li = document.querySelector("section.footnotes li");
        return li.textContent.includes("Section title") && !li.textContent.includes("##") ? "" : li.innerHTML;
    }),
    block("images, as a Markdown link and as a wikilink", "before the images\n![alt text](some%20vault%20image.png)\n![[some vault image.png]]\nafter the images", () => {
        const images = [...document.querySelectorAll("section.footnotes li img")];
        return images.length === 2 && images.every((image) => image.complete && image.naturalWidth > 0) ? "" : document.querySelector("section.footnotes li").innerHTML;
    }),
    block("a table", fixtures.table, () => {
        const li = document.querySelector("section.footnotes li");
        return li.querySelectorAll("table th").length === 2 && li.querySelectorAll("table tbody td").length === 2 ? "" : li.innerHTML;
    }),
    block("fenced code and math", "before the fence\n```\nfenced code here\n```\n$$\nE = mc^2\n$$\ninline math before $1+1\\neq3$ and after\nafter the fence", () => {
        const li = document.querySelector("section.footnotes li");
        return li.querySelector("pre code")?.textContent.trim() === "fenced code here" && li.querySelector(".math-block mjx-container") && li.querySelector(".math-inline mjx-container") ? "" : li.innerHTML;
    }),
    block("two whole tables in one selection", "before the two tables\n\n| e | f |\n| --- | --- |\n| 5 | 6 |\n\n| g | h |\n| --- | --- |\n| 7 | 8 |\n\nafter the two tables", () => {
        const tables = [...document.querySelectorAll("section.footnotes li table")];
        return tables.map((table) => [...table.querySelectorAll("th,td")].map((cell) => cell.textContent.trim()).join("")).join() === "ef56,gh78" ? "" : document.querySelector("section.footnotes li").innerHTML;
    }, { through: "| e | f |\n| --- | --- |\n| 5 | 6 |\n\n| g | h |\n| --- | --- |\n| 7 | 8 |" }),
    block("a quoted line of indented code", "before the quoted code\n\n>     > gap code\n\nafter the quoted code", () => {
        const li = document.querySelector("section.footnotes li");
        return li.querySelector("blockquote pre code")?.textContent.trim() === "> gap code" ? "" : li.innerHTML;
    }, { through: ">     > gap code\n" }),
    {
        name: "a single image under the inline key still shows inside the inline footnote",
        settings: {},
        async run(t) {
            await t.note("Intro line.\n\n![[some vault image.png]]\n\nOutro line.\n");
            await t.select("![[some vault image.png]]");
            await t.press("inline");
            await t.expectHas("^[![[some vault image.png]]]");
            await t.reading();
            await t.page.until("the image in the footnote", () => {
                const image = document.querySelector("section.footnotes li img");
                return !!image?.complete && image.naturalWidth > 0;
            });
        },
    },
    ...Object.entries(fixtures).map(([name, fixture]) => ({
        name: `popup: the ${name} shows whole and editable, and Esc gives the caret back`,
        settings: { enablePopupEditor: true },
        async run(t) {
            await t.note(`---\ntags: demo\n---\nIntro line.\n\n${fixture}\n\nOutro line.\n`, { mode: "source" });
            await t.select(fixture);
            await t.press("numbered");
            const body = await t.popup();
            for (const line of fixture.split("\n").filter(Boolean)) assert.ok(body.includes(line), `the popup lacks ${JSON.stringify(line)}:\n${body}`);
            assert.equal(await t.page.eval(() => [...window.__live.popup().querySelectorAll(".metadata-container")].some((el) => el.getBoundingClientRect().height > 0)), false, "a Properties box shows in the popup");
            await t.shot(`The popup holds the whole ${name}.`, { selector: ".footnote-shortcut-popup" });
            await t.type("X");
            await t.page.until("typing to reach the popup", () => window.__live.popupText().includes("X"));
            await t.key("Escape");
            await t.popupGone();
            t.measures.push(`caret: ${await t.caretLine()}`);
            assert.ok(await t.page.eval(() => window.__live.cm().hasFocus), "the note did not get the caret back");
        },
    })),
];
