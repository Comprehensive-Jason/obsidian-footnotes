import assert from "node:assert/strict";
import { sleep } from "../driver.mjs";

export const theme = "Selection to footnote";
const aside = "A numbered footnote stays alive[^5] here.\n\n[^5]: five\n\nThe paragraph wants to move this aside for later readers. A second sentence rides along.\n\nA line after it.\n";
const fence = "The line above the fence.\n\n```\nselect me in here\n```\n";
const heading = "A reference for the heading fixture[^h] and a plain one[^p].\n\n[^h]: # A heading starts this definition's body\n[^p]: a plain one-line definition\n";

/** How far apart the tops of two pieces of text are drawn, in pixels, read off a picture of each line's letters. */
const tops = () => {
    const popup = window.__live.popup();
    const top = (el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!node.textContent.trim()) continue;
            range.selectNodeContents(node);
            const box = range.getBoundingClientRect();
            const style = getComputedStyle(node.parentElement);
            const pen = document.createElement("canvas").getContext("2d");
            pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const m = pen.measureText(el.matches(".footnote-shortcut-popup-label") ? "[" : "A");
            // the text box spans the font's full height; the letter starts
            // lower by the gap between the two
            return box.top + (box.height - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 + m.fontBoundingBoxAscent - m.actualBoundingBoxAscent;
        }
        return null;
    };
    return top(popup.querySelector(".cm-line")) - top(popup.querySelector(".footnote-shortcut-popup-label"));
};

export const checks = [
    {
        name: "numbered key on a selection: one undo gives the sentence back",
        settings: { enablePopupEditor: false },
        async run(t) {
            await t.note(aside);
            await t.select("move this aside");
            await t.press("numbered");
            await t.expectHas("wants to[^6] for later readers", "[^6]: move this aside");
            await t.undo();
            await t.expectText(aside);
        },
    },
    {
        name: "numbered key with the popup on: Esc and one undo give the sentence back",
        settings: { enablePopupEditor: true },
        async run(t) {
            await t.note(aside);
            await t.select("move this aside");
            await t.press("numbered");
            assert.equal(await t.popup(), "move this aside");
            await t.key("Escape");
            await t.popupGone();
            await t.undo();
            await t.expectText(aside);
        },
    },
    {
        name: "named key on a selection: a name, Enter, and one undo give the sentence back",
        settings: { enablePopupEditor: false },
        async run(t) {
            await t.note(aside);
            await t.select("move this aside");
            await t.press("named");
            await t.dialog();
            await t.fill("later");
            await t.key("Enter");
            await t.dialogGone();
            await t.expectHas("wants to[^later] for later readers", "[^later]: move this aside");
            await t.undo();
            await t.expectText(aside);
        },
    },
    {
        name: "several paragraphs: the popup shows the whole body and no Properties box",
        settings: { enablePopupEditor: true },
        async run(t) {
            await t.note(`---\ntags: demo\n---\n${aside}`);
            await t.select("The paragraph wants", "A line after it.");
            await t.press("numbered");
            const body = await t.popup();
            for (const part of ["The paragraph wants to move this aside", "A second sentence rides along.", "A line after it."]) assert.ok(body.includes(part), body);
            const properties = await t.page.eval(() => [...window.__live.popup().querySelectorAll(".metadata-container")].some((el) => el.getBoundingClientRect().height > 0));
            assert.equal(properties, false, "a Properties box shows in the popup");
            await t.shot("The popup holds both paragraphs, with no Properties box.", { selector: ".footnote-shortcut-popup" });
        },
    },
    {
        name: "the name dialog stays open on a bad name and says why; Esc changes nothing",
        settings: { enablePopupEditor: false },
        async run(t) {
            await t.note(aside);
            await t.select("move this aside");
            await t.press("named");
            await t.dialog();
            for (const [name, reason] of [["5", /already used by another footnote/], ["two words", /space/i]]) {
                await t.fill(name);
                await t.key("Enter");
                assert.match((await t.dialog()).error, reason);
                await t.fill(name);
                assert.equal((await t.dialog()).error, "");
                for (const key of ["numbered", "named", "inline"]) {
                    await t.press(key);
                    assert.match((await t.dialog()).error, reason, `the ${key} key`);
                }
            }
            await t.shot("The dialog explains why the name is refused.", { selector: ".footnote-shortcut-text-modal" });
            await t.key("Escape");
            await t.dialogGone();
            assert.equal(await t.text(), aside);
        },
    },
    {
        name: "a whole code fence alone renders as a code block in the footnote",
        settings: { enablePopupEditor: false },
        async run(t) {
            await t.note(fence);
            await t.select("```\nselect me in here\n```");
            await t.press("numbered");
            const { notes } = await t.reading();
            assert.equal(notes.length, 1);
            assert.match(notes[0].html, /<pre[^>]*>.*<code[^>]*>select me in here/s);
            assert.equal(notes[0].text.replace("Copy", "").trim(), "select me in here");
        },
    },
    {
        name: "with the section heading on, a quote's code selected from its text moves without the quote's marks, and taken with them it moves whole",
        settings: { enablePopupEditor: false, enableFootnoteSectionHeading: true },
        async run(t) {
            const quoted = "A line.\n\n> ```\n> code\n> ```\n";
            await t.note(quoted);
            await t.select("```\n> code\n> ```");
            await t.press("numbered");
            await t.expectHas("A line.\n\n> [^1]\n", "# Footnotes\n\n[^1]: \n    ```\n    code\n    ```");
            await t.undo();
            await t.expectText(quoted);
            await t.select("> ```\n> code\n> ```");
            await t.press("numbered");
            await t.expectHas("A line.\n\n[^1]\n", "# Footnotes\n\n[^1]: > ```\n    > code\n    > ```");
        },
    },
    {
        name: "a quote's words and the code under them move without the quote's marks, and one undo brings them back",
        settings: { enablePopupEditor: false },
        async run(t) {
            const quoted = "A line.\n\n> Words here:\n> ```\n> > code\n> ```\n>\n> Last words.\n";
            await t.note(quoted);
            await t.select("Words here:\n> ```\n> > code\n> ```\n>\n> Last words.");
            await t.press("numbered");
            await t.expectHas("A line.\n\n> [^1]\n", "[^1]: Words here:\n    ```\n    > code\n    ```\n    \n    Last words.");
            const { notes } = await t.reading();
            assert.equal(notes.length, 1);
            assert.match(notes[0].html, /<p[^>]*>Words here:.*<pre[^>]*>.*<code[^>]*>&gt; code.*<p[^>]*>Last words\./s);
            assert.doesNotMatch(notes[0].html, /<blockquote/);
        },
    },
    {
        name: "code under a list item's words, indented with tabs, moves without the item's indent and draws as code",
        settings: { enablePopupEditor: false },
        async run(t) {
            await t.note("- Words here:\n\t```\n\tcode\n\t```\n\nLast line.\n");
            await t.select("```\n\tcode\n\t```");
            await t.press("numbered");
            await t.expectHas("- Words here:\n\t[^1]\n\nLast line.\n", "[^1]: \n    ```\n    code\n    ```");
            const { notes } = await t.reading();
            assert.equal(notes.length, 1);
            assert.match(notes[0].html, /<pre[^>]*>.*<code[^>]*>code\n/s);
            assert.doesNotMatch(notes[0].html, /```/);
        },
    },
    {
        name: "with the section heading on, a whole table and a whole list inside a quote move out, and the quote keeps both references",
        settings: { enablePopupEditor: false, enableFootnoteSectionHeading: true },
        async run(t) {
            await t.note("> Words here.\n>\n> | a | b |\n> | - | - |\n> | 1 | 2 |\n>\n> ## Head\n>\n> - one\n> - two\n\nLast line.\n");
            await t.select("| a | b |\n> | - | - |\n> | 1 | 2 |");
            await t.press("numbered");
            await t.expectHas("> Words here.\n>\n> [^1]\n>\n> ## Head\n", "[^1]: | a | b |\n    | - | - |\n    | 1 | 2 |");
            // from the left margin, "> " and all: the mark stays behind
            await t.select("> - one\n> - two");
            await t.press("numbered");
            await t.expectHas("> ## Head\n>\n> [^2]\n\nLast line.\n", "[^2]: - one\n    - two");
            const { notes } = await t.reading();
            assert.equal(notes.length, 2);
            assert.match(notes[0].html, /<table/);
            assert.match(notes[1].html, /<li[^>]*>.*one.*<li[^>]*>.*two/s);
            for (const note of notes) assert.doesNotMatch(note.html, /<blockquote/);
        },
    },
    {
        name: "a paragraph and the fence under it render as both",
        settings: { enablePopupEditor: false },
        async run(t) {
            await t.note(fence);
            await t.select(fence.trimEnd());
            await t.press("numbered");
            const { notes } = await t.reading();
            assert.equal(notes.length, 1);
            assert.match(notes[0].html, /<p[^>]*>The line above the fence\..*<pre[^>]*>.*<code[^>]*>select me in here/s);
        },
    },
    {
        name: "a definition that starts with a heading sits level with its label in the popup",
        settings: { enablePopupEditor: true },
        async run(t) {
            await t.note(heading);
            await t.caret("fixture[^|h]");
            await t.press("numbered");
            await t.popup();
            const headingGap = await t.page.eval(tops);
            await t.shot("Heading: the top of the heading's letters is level with the top of [^h]:.", { selector: ".footnote-shortcut-popup" });
            await t.key("Escape");
            await t.popupGone();
            await t.caret("plain one[^|p]");
            await t.press("numbered");
            await t.popup();
            await t.shot("Plain text: the label and the text sit on one line.", { selector: ".footnote-shortcut-popup" });
            t.measures.push(`heading ${headingGap.toFixed(1)}px from the label`);
            assert.ok(Math.abs(headingGap) <= 4, `the heading's top is ${headingGap.toFixed(1)}px from the label's`);
        },
    },
    {
        name: "Obsidian's own Footnotes view keeps a heading level with its number while editing",
        settings: {},
        async run(t) {
            await t.note(heading);
            await t.page.eval(async () => {
                await app.internalPlugins.plugins.footnotes.enable(true);
                const leaf = app.workspace.getRightLeaf(false);
                await leaf.setViewState({ type: "footnotes", active: true });
                await app.workspace.revealLeaf(leaf);
                app.workspace.rightSplit.expand();
                app.workspace.setActiveLeaf(window.__live.leaf, { focus: true });
            });
            await t.page.until("the Footnotes view", () => document.querySelector(".footnotes-view .footnote-content h1")?.getBoundingClientRect().width > 50);
            await sleep(400); // the side panel slides open
            await t.shot("Before clicking: the number and the heading in the Footnotes view.", { selector: ".footnotes-view" });
            const before = await t.page.eval(() => document.querySelector(".footnotes-view .footnote-content h1").getBoundingClientRect().top);
            await t.clickOn(".footnotes-view .footnote-content h1");
            const after = await t.page.until("the small editor", () => document.querySelector(".footnotes-view .footnote-content .cm-line.HyperMD-header")?.getBoundingClientRect().top);
            await t.shot("While editing: the heading has not moved.", { selector: ".footnotes-view" });
            await t.page.eval(() => app.workspace.rightSplit.collapse());
            assert.ok(Math.abs(after - before) <= 4, `the heading moved ${(after - before).toFixed(1)}px when clicked`);
        },
    },
    {
        name: "a link that opens another note while the name dialog is open creates nothing there",
        settings: {},
        async run(t) {
            // the same words in the same place, as two notes from one template have
            const other = "Same first words here.\n\nThe other note.\n";
            const note = "Same first words here.\n\nThis note.\n";
            const otherPath = await t.note(other);
            const path = await t.note(note);
            await t.select("first words");
            await t.press("named");
            await t.dialog();
            await t.fill("zeta");
            await t.followLink(otherPath);
            await t.key("Enter");
            await t.dialogGone();
            await t.expectNotice("The note changed while naming the footnote. Reselect the text and try again.");
            assert.equal(await t.onDisk(otherPath), other);
            assert.equal(await t.onDisk(path), note);
        },
    },
];
