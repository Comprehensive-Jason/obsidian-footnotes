import assert from "node:assert/strict";
import { sleep } from "../driver.mjs";

export const theme = "The check behind every edit";
const settings = { enablePopupEditor: false };
const outro = "\n\nThe end of the note.\n";

/** An edit the plugin refuses: the note stays as it was and the toast gives this reason. */
const refused = (name, { text, mode = "live", settings: extra = {}, act, notice }) => ({
    name,
    settings: { ...settings, ...extra },
    async run(t) {
        await t.note(text, { mode });
        await act(t);
        await t.expectNotice(notice);
        assert.equal(await t.text(), text);
    },
});
const carry = "Carry source: a phrase with its own footnote[^src] and the rest of the line.\n\nA host sentence whose footnote is the paste target[^host].\n\nCode fixture: run `make notes` to build.\n\n[^src]: the carry source's own definition\n[^host]: the host footnote's text";
const copyPhrase = async (t) => {
    await t.select("a phrase with its own footnote[^src]");
    await t.key("Mod+C");
    await sleep(150);
};

/** Clicks the link to a block and says which text Obsidian jumped to and flashed. */
async function follow(t, id) {
    // where Obsidian's own index puts the block
    await t.page.eval(() => window.__live.view().save());
    await t.page.until("Obsidian to index the block", (id) => !!app.metadataCache.getFileCache(window.__live.view().file)?.blocks?.[id], [id]);
    await t.page.eval(() => {
        window.__live.flashed = null;
        new MutationObserver(() => {
            const el = window.__live.view().containerEl.querySelector(".is-flashing");
            if (el) window.__live.flashed = el.textContent;
        }).observe(window.__live.view().containerEl, { subtree: true, attributes: true, childList: true, attributeFilter: ["class"] });
    });
    await t.clickOn(".markdown-source-view .cm-hmd-internal-link .cm-underline, .markdown-preview-view a.internal-link");
    const line = await t.page.until("the jump", () => window.__live.flashed);
    return line;
}

const listFixture = "List fixture:\n\n- First point\n- Second point\n- Third point\n\nEnd of the list fixture.\n";

export const checks = [
    refused("a selection that takes the quote marker with it", {
        text: `> The sky is blue today.${outro}`, mode: "source",
        act: async (t) => { await t.select("> The sky"); await t.press("numbered"); },
        notice: "No footnote was created: it would break the line's formatting. Select the whole line, or only its text.",
    }),
    refused("two whole lines out of a three-line quote", {
        text: `Quote fixture:\n\n> One.\n> Two.\n> Three.${outro}`, mode: "source",
        act: async (t) => { await t.select("> One.\n> Two."); await t.press("numbered"); },
        notice: "No footnote was created: it would break the line's formatting. Select one line's text, or the whole quote.",
    }),
    refused("a word after a backslash, under the inline key", {
        text: `Escape fixture: the file sits in C:\\notes today.${outro}`, mode: "source",
        act: async (t) => { await t.select("notes"); await t.press("inline"); },
        notice: "No footnote was created: Obsidian wouldn't read it as a footnote here.",
    }),
    refused("a footnote pasted into another footnote's definition", {
        text: carry,
        act: async (t) => { await copyPhrase(t); await t.caret("the host footnote's text|"); await t.key("Mod+V"); },
        notice: "Nothing was pasted: footnotes can't be nested inside other footnotes.",
    }),
    refused("a footnote pasted into a code span", {
        text: carry,
        act: async (t) => { await copyPhrase(t); await t.caret("make| notes"); await t.key("Mod+V"); },
        notice: "Nothing was pasted: footnotes can't go inside code, math, or other protected text.",
    }),
    {
        name: "a dragged cut that would join a bullet and a paragraph",
        settings,
        async run(t) {
            const text = `- Oysters filter[^filter] water\n\nThe next paragraph goes on\nover two lines.\n- and a list starts right under it\n\nEnd of the cut fixture.\n\n[^filter]: the cut fixture's footnote\n`;
            await t.note(text);
            await t.copyElsewhere("something copied earlier");
            await t.page.drag(await t.point("- Oysters| filter"), await t.point("The next| paragraph"));
            assert.equal(await t.page.eval(() => window.__live.view().editor.getSelection()), " filter[^filter] water\n\nThe next");
            await t.key("Mod+X");
            await t.expectNotice("Nothing was cut: it would change how Obsidian reads the text around it.");
            assert.equal(await t.text(), text);
            assert.equal(await t.clipboardText(), "something copied earlier");
        },
    },
    {
        name: "inside square brackets: the footnote renders within them",
        settings,
        async run(t) {
            await t.note("Brackets fixture: as noted [see p. 5] here.\n");
            await t.caret("p. 5|]");
            await t.press("numbered");
            await t.type("x");
            await t.expectHas("as noted [see p. 5[^1]] here.");
            const { body, notes } = await t.reading();
            assert.equal(body, "Brackets fixture: as noted [see p. 5[1]] here.");
            assert.equal(notes.length, 1);
        },
    },
    {
        name: "after an email address: the address stays a link and stops at its own end",
        settings,
        async run(t) {
            await t.note("Email fixture: Write to me@example.com.\n");
            await t.caret("example.com.|");
            await t.press("numbered");
            await t.type("x");
            await t.expectHas("Write to me@example.com[^1].");
            const { bodyHtml, body } = await t.reading();
            assert.match(bodyHtml, /<a[^>]*href="mailto:me@example\.com"[^>]*>me@example\.com<\/a><sup/);
            assert.ok(body.endsWith("me@example.com[1]."), body);
        },
    },
    {
        name: "a triple-clicked bullet with a block id: the link still finds the bullet",
        settings,
        async run(t) {
            await t.note("Block id fixture:\n\n- An item ^i1\n- Another item\n\nSee [[#^i1]] for the item.\n");
            await t.click("An it|em ^i1", { count: 3 });
            await t.press("numbered");
            await t.expectHas("- [^1] ^i1\n", "[^1]: An item");
            const { bodyHtml } = await t.reading();
            assert.match(bodyHtml, /<li[^>]*>.*?<sup/s);
            assert.ok(!/<li[^>]*>[^<]*\^i1/.test(bodyHtml), "the ^i1 shows in Reading view");
            const jumped = await follow(t, "i1");
            assert.ok(!jumped.includes("An item"), `the link went into the footnote: ${jumped}`);
            // "[1]", or "1" since Obsidian 1.16
            assert.match(jumped, /^\[?1\]?(?!\d)/);
        },
    },
    {
        name: "a selection across a two-line item with a block id: the link still finds the item",
        settings,
        async run(t) {
            await t.note("Two lines:\n\n- The tide rose early\n  and fell late ^tide1\n- next\n\nSee [[#^tide1]] for the tide item.\n");
            await t.select("rose early\n  and fell late ^tide1");
            await t.press("numbered");
            await t.expectHas("- The tide[^1] ^tide1\n");
            await t.caret("for the tide| item");
            const jumped = await follow(t, "tide1");
            assert.ok(jumped.includes("The tide"), jumped);
        },
    },
    {
        name: "a press at the end of a line with a block id: the link works before and after it",
        settings,
        async run(t) {
            await t.note("Above.\n\nPara one ^id1\n\nSee [[#^id1]] for the paragraph.\n");
            await t.caret("for the| paragraph");
            assert.ok((await follow(t, "id1")).includes("Para one"));
            await t.caret("Para one ^id1|");
            await t.press("numbered");
            await t.expectHas("[^1]: ");
            await t.caret("for the| paragraph");
            assert.ok((await follow(t, "id1")).includes("Para one"));
        },
    },
    {
        name: "two whole bullets leave the list for the footnote, and one undo puts them back",
        settings,
        async run(t) {
            await t.note(listFixture, { mode: "source" });
            await t.select("- First point\n- Second point");
            await t.press("numbered");
            await t.expectHas("List fixture:[^1]\n", "[^1]: - First point\n    - Second point");
            const { bodyHtml, notes } = await t.reading();
            assert.equal((bodyHtml.match(/<li/g) ?? []).length, 1);
            assert.match(notes[0].html, /<ul>?.*First point.*<li.*Second point/s);
            await t.editing();
            await t.undo();
            await t.expectText(listFixture);
        },
    },
    {
        name: "a cut pasted straight back restores the note exactly, and one undo takes it away again",
        settings,
        async run(t) {
            const text = "Paste-back fixture:\n\n[^back]: a definition that sits above the paragraph citing it\n\nA paragraph that cites it[^back].\n\nEnd of the paste-back fixture.\n";
            await t.note(text);
            await t.select("A paragraph that cites it[^back].");
            await t.key("Mod+X");
            await t.expectNotice("Cut with 1 footnote definition that nothing else used; paste to carry it along.");
            await t.expectLacks("[^back]");
            const cut = await t.text();
            await t.forgetNotices();
            await t.key("Mod+V");
            await t.expectText(text);
            await t.expectNoNotice();
            await t.undo();
            await t.expectText(cut);
        },
    },
    {
        name: "cutting a first bullet by Shift+Down leaves its sub-bullet, and one undo brings both back",
        settings,
        async run(t) {
            const text = "Outline fixture:\n\n- Oysters filter water[^outline].\n  - up to 50 gallons a day\n- Tides rise.\n\nEnd of the outline fixture.\n\n[^outline]: Smith 2020\n";
            await t.note(text, { mode: "source" });
            await t.caret("|- Oysters");
            await t.key("Shift+Down");
            await t.key("Mod+X");
            await t.expectNotice(/^Cut with 1 footnote definition/);
            await t.expectLacks("[^outline]");
            await t.expectHas("  - up to 50 gallons a day\n- Tides rise.");
            await t.undo();
            await t.expectText(text);
        },
    },
    {
        name: "a paragraph pasted at its own start: two copies, one definition",
        settings,
        async run(t) {
            const text = "Duplicate fixture:\n\nWater cites a source[^dup].\n\nEnd of the duplicate fixture.\n\n[^dup]: the duplicate fixture's footnote\n";
            await t.note(text);
            await t.caret("|Water cites");
            await t.key("Shift+Down");
            await t.key("Shift+Down");
            await t.key("Mod+C");
            await sleep(150);
            await t.key("Left");
            await t.key("Mod+V");
            await t.expectNotice("Pasted with 1 footnote definition: 1 reused.");
            await t.expectText(text.replace("Water cites a source[^dup].\n\n", "Water cites a source[^dup].\n\nWater cites a source[^dup].\n\n"));
            await t.undo();
            await t.expectText(text);
        },
    },
    {
        name: "converting skips an inline footnote that holds another, and says so",
        settings,
        async run(t) {
            const text = "A plain inline footnote^[a plain note] and one whose text cites another^[see [^cvt] there].\n\nMore text.\n";
            await t.note(text);
            await t.command("Convert inline footnotes to normal footnotes");
            await t.expectNotice("Converted 1 inline footnote into 1 normal footnote. Skipped: its text holds a footnote (1).");
            await t.expectHas("footnote[^1] and", "another^[see [^cvt] there].", "[^1]: a plain note");
            await t.undo();
            await t.expectText(text);
        },
    },
    refused("a press in a note that opens with a rule, when the section heading holds one too", {
        text: "---\n\nFixture: alpha beta gamma, the line the checks select in.",
        settings: { enableFootnoteSectionHeading: true, footnoteSectionHeading: "---\n## Footnotes" },
        act: async (t) => { await t.select("beta"); await t.press("numbered"); },
        notice: "No footnote was created: it would change how Obsidian reads the text around it.",
    }),
    {
        name: "a carried paste in a note that opens with a rule is refused the same way",
        settings: { ...settings, enableFootnoteSectionHeading: true, footnoteSectionHeading: "---\n## Footnotes" },
        async run(t) {
            await t.note(carry);
            await copyPhrase(t);
            const text = "---\n\nFixture: alpha beta gamma, the line the checks select in.";
            await t.note(text);
            await t.caret("select in.|");
            await t.key("Mod+V");
            await t.expectNotice("Nothing was pasted: it would change how Obsidian reads the text around it.");
            assert.equal(await t.text(), text);
        },
    },
    {
        name: "Paste inline footnote with two carets writes nothing when another note opens while it reads the clipboard",
        settings: {},
        async run(t) {
            const other = "Meeting notes for Monday.\nBuy oysters and rope.\n";
            const otherPath = await t.note(other);
            const pasted = "Alpha one.\nBravo two.\n";
            const pastedPath = await t.note(pasted);
            // The clipboard answers after two seconds, as a slow one would.
            await t.page.eval(() => {
                window.__realRead = navigator.clipboard.readText;
                navigator.clipboard.readText = () => new Promise((done) => setTimeout(() => done("Smith 2020"), 2000));
                const { editor } = window.__live.view();
                editor.focus();
                editor.setSelections([{ anchor: { line: 0, ch: 9 } }, { anchor: { line: 1, ch: 9 } }]);
            });
            try {
                await t.page.eval(() => {
                    app.commands.executeCommandById("obsidian-footnotes:paste-inline-footnote");
                });
                await t.quickSwitch(otherPath);
                await t.expectNotice("No footnotes were created: the note changed while the clipboard was read. Try again.");
                await sleep(2500);
                assert.equal(await t.onDisk(otherPath), other);
                assert.equal(await t.onDisk(pastedPath), pasted);
            } finally {
                await t.page.eval(() => {
                    navigator.clipboard.readText = window.__realRead;
                });
            }
        },
    },
];
