# Footnote Shortcut

![Obsidian Downloads](https://img.shields.io/badge/dynamic/json?logo=obsidian&color=%23483699&label=downloads&query=%24%5B%27obsidian-footnotes%27%5D.downloads&url=https%3A%2F%2Fraw.githubusercontent.com%2Fobsidianmd%2Fobsidian-releases%2Fmaster%2Fcommunity-plugin-stats.json) [![Active Development](https://img.shields.io/badge/Maintenance%20Level-Actively%20Developed-brightgreen.svg)](https://gist.github.com/cheerfulstoic/d107229326a01ff0f333a1d3476e068d) ![Release Version](https://img.shields.io/github/v/release/Comprehensive-Jason/obsidian-footnotes)

Create, navigate, and edit Obsidian footnotes all from the keyboard:

- **One hotkey for footnote creation/editing**: insert a new footnote, and jump between the footnote reference and its definition
- **Popup editor**: edit the footnote right at your cursor, no scrolling to the bottom
- **Numbered, named, and inline** footnote styles
- **Selection to footnote**: turn text you already wrote into a footnote with one press
- **Rename a footnote** everywhere at once, like renaming a variable in a code editor
- **Footnote linter** to keep footnote formatting tidy
- **Per-note footnote prefixes** keep footnotes unique even when multiple chapters are merged into a larger document, such as with the [Longform](https://github.com/kevboh/longform) or [Easy Bake](https://github.com/community-archive/obsidian-easy-bake) plugins
- Works on Obsidian Mobile (on iPhone and iPad, iOS 16.4 or later)

![One hotkey opens the popup at the cursor, a named footnote lands at two cursors at once, a right-click renames it everywhere, and the linter tidies up](README/hero.gif)

## Support the plugin

If this plugin has made your writing a little smoother, you can [buy me a coffee](https://ko-fi.com/comprehensivejason). Tips go toward the hours I spend on bug-hunting, feature requests, and keeping up with Obsidian releases. If Ko-fi doesn't work for you, you can also tip through [GitHub Sponsors](https://github.com/sponsors/Comprehensive-Jason).

[![Support me on Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/comprehensivejason) [![Sponsor on GitHub](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/Comprehensive-Jason)

Bug reports and feature ideas on the [issue tracker](https://github.com/Comprehensive-Jason/obsidian-footnotes/issues) are just as welcome.

## FIRST: set up your hotkeys

The plugin adds its commands **without hotkeys**, so assign your own right after installing by going to:

`Settings → Hotkeys → search for "Footnote Shortcut" → click the ⨁ next to a command → press your preferred keys`

Of the plugin's 10 commands, the ones you'll press constantly should have hotkeys. I personally use:


| Command                               | Recommended hotkey                           |
| ------------------------------------- | -------------------------------------------- |
| Numbered footnote (insert / navigate) | <kbd>Alt</kbd>+<kbd>0</kbd>                  |
| Named footnote (insert / navigate)    | <kbd>Alt</kbd>+<kbd>-</kbd>                  |
| Inline footnote                       | <kbd>Alt</kbd>+<kbd>=</kbd>                  |
| Paste inline footnote                 | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>=</kbd> |

<img src="README/hotkeys.png" width="800" alt="The Hotkeys settings tab filtered to Footnote Shortcut, with the four recommended bindings set">

The other 6 (**Lint footnotes**, **Rename footnote**, **Delete footnote everywhere**, the two **Convert** commands, and **Set footnote prefix**) come up less often, so running them from the command palette works fine. Give them hotkeys too if they become part of your routine.

Everything also works on mobile from the toolbar, each with their own unique toolbar icons.

<img src="README/mobile.png" width="320" alt="Obsidian mobile: the footnote commands sit on the editor toolbar">

## Creating footnotes

### Numbered footnotes

Put your cursor where the footnote belongs and press the hotkey. The plugin finds the next free number, inserts the reference (say `[^1]`), creates the matching `[^1]: ` definition at the bottom of the note, and lets you type the definition text immediately.

Footnotes are never created inside code, math, HTML comments (`<!-- -->`), frontmatter, or another footnote's definition, where they would be invalid. Inside an Obsidian `%%` comment they are allowed, like any other text there: Reading view hides the reference with the rest of the comment, while its definition still shows in the footnote list. Nor are footnotes written into a line's formatting (in front of a list or quote marker, among a heading's `#` marks, inside a task box, on a callout's marker), where they would break the line, or where Obsidian would read them as part of a link, as in `[sic][^1]`. The plugin refuses in those spots and tells you why.

**One rule behind every edit.** Every command, paste, cut, and lint works out its change first and reads the note the way Obsidian would afterwards. If anything you did not ask to change would read differently (another footnote, code, math, a comment, a link, or a line's formatting, such as a list turning into plain text), the plugin refuses with a notice saying why, rather than half doing it, and the linter holds that change back and names it in its alert.

A press at the end of a line ending in a block id (`^id`) puts the reference in front of the id, so links to that block keep working.

![Numbered footnote: the hotkey inserts the reference, the popup opens at the cursor, the definition is typed, the same hotkey closes it](README/numbered.gif)

### Named footnotes

Named footnotes (like `[^smith2024]`) take 2 quick presses:

1. **First press** inserts an empty reference `[^]` with your cursor between the brackets. Type the name.
2. **Second press** (with your cursor still on the reference) creates the matching `[^smith2024]: ` line and lets you write the definition text.

Names can hold almost anything (`[^smith2024]`, `[^arXiv:1234.5678]`, `[^注]`). The exceptions are spaces, backticks, brackets, and `#`, which Obsidian can't render or find. The plugin refuses those invalid characters and alerts you.

![Named footnote: the first press plants the empty reference, the name is typed, the second press writes the footnote](README/named.gif)

### Inline footnotes

2 commands cover Obsidian's inline `^[...]` style:

- **Inline footnote** places `^[]` with your cursor inside, ready to type. Press the hotkey again when you're done and the cursor hops out past the closing bracket, so you never need the arrow keys.
- **Paste inline footnote** wraps whatever you've copied into `^[...]` in one press. Multi-line clipboard text is flattened to one line, and anything that would break the footnote (e.g. stray brackets) is escaped automatically.

![Inline footnotes: one typed in place and hopped out of, then the clipboard wrapped in one press](README/inline.gif)

### Inside tables

Footnotes work in table cells too: the reference goes into the cell and the definition lands below the table. Undoing a footnote made from a cell can take 2 undos, because the cell and the note are separate editors. A notice tells you when the first undo has only removed the definition, and whether a second undo removes the reference too.

### Turn selected text into a footnote

Sometimes you write something mid-sentence and realize it should be a footnote. Select it and press a footnote hotkey:

- The **numbered** hotkey replaces the selection with the next numbered footnote reference and moves the selected text into that footnote's definition. Multi-paragraph selections work too: the whole block becomes one multi-paragraph footnote, including whole code blocks, callouts, etc.
- The **named** hotkey asks you for a name first, then does the same under `[^yourname]`. Confirm with Enter, the Create button, or just press any footnote hotkey again.
- The **inline** hotkey wraps the selection as `^[...]` right where it is. It accepts single-line selections only, as only those format correctly. For a multi-line selection, it points you to the previous 2.
- A selection that starts or ends mid-word grows to whole words first (and takes the punctuation mark that ends it under **After punctuation**, or an abbreviation's own dot under **Before punctuation**), so a sloppy drag still produces a clean footnote. Turn **Expand selections to whole words** off in the settings if you want the exact selection.
- A whole list item or quote line (a triple-click) turns its text into the footnote and keeps the bullet, number, task box, or `>`: `- First point` becomes `- [^1]` with `[^1]: First point`. A block id at the end of the selection stays on the line, so links to the block keep working.
- A selection that starts in a quote's or callout's text takes the words without the `>` marks. One that starts at the left margin and takes the whole quote takes the marks too; if it takes only some of the quote's paragraphs, lists, or other blocks, each complete, the marks stay behind.
- A selection that takes part of a line's formatting (`# Heading` out of `# Heading here`, or into the next bullet's marker), part of a list item, or part of a quote's paragraph from the left margin, refuses with a notice saying what to select instead. So does one that takes a callout's title and leaves its text, or runs from one quote into part of the next. A whole list, quote, heading, table, or code block converts, also inside a quote or a list item: select it from its own first character or from the left margin, and the quote or item around it keeps the reference.
- Whole list items (one or more, each from its bullet or number to its end) move into the footnote as a list, numbers kept; the reference goes at the end of the item above them, or of the paragraph introducing the list.
- A selection that contains/cuts-through an existing footnote refuses to convert, as footnotes can't be nested inside other footnotes. Nesting is prevented throughout the plugin, and linting alerts you if a note already has hand-typed nesting.
- Tables: text inside one cell converts, as well as a whole table selected edge to edge (with or without the text around it). A selection that cuts through a table's pipes refuses, to avoid breaking the table.

![Selection to footnote with the numbered, named, and inline keys](README/selection.gif)

### Creating footnotes at multiple cursors

**Multiple cursors** (<kbd>Alt</kbd>+<kbd>click</kbd>) get the same footnote at every one of them, handy when one source is cited in several places:

- The numbered hotkey puts the same `[^N]` at every cursor, sharing a single definition.
- The named hotkey drops footnote brackets around every cursor and leaves a cursor inside each pair, so you type the name once and it lands everywhere. Press the hotkey again with the cursors still inside to create the shared definition.
- The inline hotkey also drops footnote brackets around every cursor, so you type the footnote text once and it lands everywhere.
- Pasting as an inline footnote wraps the same clipboard text at every cursor.

If any cursor sits where a footnote can't go, nothing is inserted anywhere. Every multi-cursor insertion ends with a single cursor after the first reference.

![Multiple cursors: the numbered, named, inline, and clipboard keys put the same footnote at every cursor](README/multicursor.gif)

## Navigating footnotes

The insert hotkeys double as navigation. What they do depends on where your cursor is:

- **On a footnote reference** (inside `[^3]` in your text): open its definition in a popup right at your cursor (or by jumping to the definition, when the footnote popup is off).
- **On a footnote definition at the bottom** (a `[^3]: …` line): jump back to where its reference is used in your text.
- **Anywhere else**: insert a new footnote, as described above.

One hotkey takes you back and forth between a reference and its note.

![Navigation: on a reference the hotkey opens its definition in the popup; on the definition it jumps back to the reference](README/navigation.gif)

### Renaming a footnote

Put your cursor on any reference or definition and run **Rename footnote**. It works like renaming a variable in a code editor: every reference and the definition get the new name in one step. It's also in the right-click menu when you click on a footnote, just like Obsidian's own rename for headings. Names are case-insensitive, so `[^Note]` and `[^note]` count as the same footnote. The command refuses names that are already taken and names a footnote can't have, and under a per-note prefix the new name gets the prefix added for you. With **Preferred footnote naming style** set to **Numbered**, the next lint numbers a renamed footnote again, and the toast says so.

![Rename footnote: every reference and the definition take the new name together](README/rename.gif)

### Deleting a footnote

Put your cursor on any reference or definition and run **Delete footnote everywhere**. The definition and every reference to it go in one step and one undo (the name was "Delete footnote definition and all references" until the right-click menu proved too narrow for it), and the toast tells you how many of each went. It's also in the right-click menu on a footnote, in red, at the bottom with **Rename footnote** and just above Obsidian's own **Delete footnote and reference**. From Obsidian 1.16 on, Obsidian's item removes only the reference you clicked, and the definition along with the last reference; use the plugin's to remove a footnote cited in several places in one go. Copies inside code, math, or an HTML comment are plain text and stay; a reference inside a `%%` comment is a real reference to Obsidian, so it goes too, and a definition written there goes with its whole line. A definition inside a list item goes too, however many lines it runs, and its bullet stays as an empty item, exactly as Obsidian's own delete leaves it. A reference alone on a line between two lines of text goes with its line, so the text around it stays one paragraph; alone on the line under a heading, a horizontal rule, a table, or a code block, it leaves that line blank. A definition sharing its line with other text (a callout's title, the end of a `%%` comment) goes and leaves that text as it was. A deletion that would change how Obsidian reads the surrounding text is refused with a reason instead of half done, such as one whose definition holds another footnote's definition inside it.

### Copying, cutting, and pasting footnotes

Copy or cut text that holds footnote references and the definitions come along. Nothing to run: it hooks the keys you already press, within one Obsidian window. For now, copy and cut in a pop-out window don't carry footnotes; paste there does. On a phone, the selection menu's Cut, Copy, and Paste, Obsidian's own Cut, Copy, and Paste buttons on the mobile toolbar, and text pasted from the keyboard's clipboard history all carry them the same way.

- **Copy** puts the selection and the definitions its footnotes need into the clipboard text, the definitions after a blank line, including a definition that another carried definition cites. A copy of whole lines ends in a line break, after the definitions, as plain text editors mark one, so it pastes as whole lines again from anywhere, a phone keyboard's clipboard history included. So the footnotes survive a paste into another vault, another window, or another app, where they simply appear as the lines they are. A selection that ends inside a code block, a math block, or a comment, or on the line that opens one, is copied as it is, without its definitions, since they would read as part of that block.
- **Paste** inside Obsidian strips those lines back off and lands the text and the definitions in one undo, where a new footnote would go. A definition the destination already has (same text, whatever its name; spacing counts only inside a code block, and an empty definition never counts as the same) is reused, and the toast says when the references were pointed at a name the note already had; a name the destination already defines for something else is renamed, a number to the next free number, a name to `name-2`, so the pasted footnotes come out unique with no setup. A name the copied text itself defines twice lands as it was, both copies under that one name, and the lint's duplicate alert names it. A definition pasted where its name is cited but not defined keeps its name and fills that gap, even when another footnote has the same text, so a definition moved within its note keeps serving its reference. The toast says how many were added, reused, and renamed, and names any reference that travelled without a definition; such a reference is renamed too when the destination defines its name, so it never cites someone else's footnote.
- **Cut** takes the definitions that nothing else in the note uses along with the text, in the same undo step. A definition still used elsewhere stays in the note and travels as a copy. Ctrl+X with nothing selected is the editor's own cut of the whole line, so the definition stays behind, and the lint alert names it.
- A paste that would put footnotes inside another footnote's text, or break out of inline code, is refused, and nothing is pasted; the notice says why.
- **A cut pasted straight back** (the note unchanged since the cut, the caret where the cut left it, nothing selected) gives the note back exactly as it was, names and blank lines included.
- A definition copied from a list item or a quote arrives as an ordinary definition, without its bullet or `>`, so it reads as a definition wherever it lands.
- A clipboard that ends in definition lines, from anywhere (a copy you made by hand, or the Copy with Footnotes plugin), pastes the same way.

Turn the whole thing off with **Carry footnote definitions on copy, cut, and paste** in the settings.

### Converting between footnote styles

Two commands convert a whole note at once, each way, in one undo, which takes back **Lint on footnote creation**'s changes too when that setting is on:

- **Convert inline footnotes to normal footnotes** turns every `^[body]` into a reference with its definition appended where a new footnote would go (after the last definition, under your section heading, or at the end of the note), carrying the note's prefix if it has one. The references are numbered, or, with **Preferred footnote naming style** set to **Named**, named after the first word of each body that is not a filler word (`^[the same note]` becomes `[^same]`, with `-2`, `-3` for repeats). Inline footnotes whose definitions would read the same become one definition with several references, and the toast says how many merged. An empty `^[]`, one inside a definition's body, and one whose conversion would change how Obsidian reads the text around it are left alone, the rest still convert, and the toast counts what it skipped. A body that starts like a numbered list (`2. Aufl.`) gets a backslash (`2\. Aufl.`), here and when you turn a selection into a footnote, so it stays plain text in its footnote.
- **Convert normal footnotes to inline footnotes** turns every single-line definition into `^[body]` at each of its references and removes the definition. A definition of more than one line has no inline form, so it is skipped and named, as is one whose body holds a footnote (footnotes never nest), one referenced from inside another footnote, one inside a blockquote or list item, an orphan, a name defined twice or also defined inside a `%%` comment, one cited only inside a `%%` comment, and one whose conversion would change how Obsidian reads the text around it. The rest still convert. A definition cited in three places necessarily becomes three copies; the toast says so.

Why: Obsidian's embed renderer drops normal footnote definitions, so a transcluded section keeps only its inline footnotes. Convert to inline before embedding and back afterwards, and a shared definition comes back shared.

### The popup editor

Creating or visiting a footnote opens its definition text in a small editor right at your cursor, so you never lose your place in the note. Close it with the same hotkey, <kbd>Escape</kbd>, or by clicking anywhere outside. Switching to Reading view closes it too. If a footnote has more than one definition, the hotkey jumps to the last definition instead (the one Reading View renders) so you can sort it out (or let the linter merge them). If you prefer the classic jump-to-the-bottom behavior, turn off **Edit footnotes in a popup** in the settings.

## Keeping footnotes tidy: the linter

Writing and revising can leave footnotes messy. The **Lint footnotes** command cleans up the whole note in one pass:

- **Fix footnote reference placement**: Moves references that sit inside closing quotation marks, brackets, or emphasis out past them, and to the side of the punctuation your **Placement relative to punctuation** setting says: after it by default (`word[^1].` becomes `word.[^1]`, and `"quote[^1]".` becomes `"quote".[^1]`), or before it (`句子。[^1]` becomes `句子[^1]。`). Inline footnotes move the same way, whole (`word^[note].` becomes `word.^[note]`). A reference typed with a space before it is attached: `water [^1].` becomes `water.[^1]`. After an email address it stays in front of a closing period (`me@example.com[^1].`), since Obsidian would otherwise take the period into the link. Under **Don't move** the rule does nothing.
- **Move definitions to the footnote section**: Moves every footnote definition under your specified footnote section heading, or to the bottom of the note. A definition inside a list item or a quote stays in its place, and a move that would change how Obsidian reads the note (two lists joining into one, a different copy of a duplicated footnote showing) is left undone.
- **Fix definitions hidden by a missing blank line**: a `[^1]:` line typed directly under a paragraph is plain text to Obsidian, and its footnote never shows. The linter inserts the blank line it needs (or, with the rule off, alerts you about it).
- **Alert/delete orphans**: Orphans are footnote references without a definition or definitions without a reference. You choose whether the plugin alerts you or deletes orphans. Deleting an orphaned definition takes its label and its indented lines; lines under it that aren't indented stay in the note as text, since Obsidian only reads them as part of the footnote because the paragraph carries on.
- **Merge duplicate definitions**: if you accidentally have multiple definitions for the same footnote name, the plugin can alert you or merge them into one.
- **Reindex**: renumbers footnotes `1, 2, 3…` in the order they appear and reorders their definitions to match. What happens to names follows the **Preferred footnote naming style** setting: **Keep as written** (the default) leaves every name alone, **Numbered** renumbers named footnotes too, and **Named** gives numbered footnotes names taken from the first word of their definitions (`[^1]: the Smith paper` becomes `[^Smith]`), leaving the already named alone so a lint never renames twice.

![Lint footnotes: references move past punctuation, numbering follows the text, definitions gather at the bottom](README/lint.gif)

Each rule can be toggled individually in **Settings → Footnote Shortcut → Linting**, along with 2 automatic triggers (both off by default):

- **Lint on save**: lints the note whenever you press <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>S</kbd> (vim users: `:w` works too). In a note with no footnotes it says nothing.
- **Lint on footnote creation**: lints the note right after you create a new footnote, run either **Convert** command, or paste footnotes.

The linter also watches for problems it can't fix by itself and tells you about them, naming every footnote involved:

- an empty `[^]` reference you never named, references with no definition or definitions nothing uses (while **delete orphaned references/definitions** are off)
- a definition typed directly under a paragraph with no blank line above it as Obsidian shows it as plain text (while **Fix definitions hidden by a missing blank line** is off)
- a definition with a line of `=` or `-` right under it, which Obsidian reads as a heading, or, typed directly under a paragraph, as plain text that needs a blank line above it and another below it
- a definition inside a `%%` comment (Obsidian hides it, so its footnote shows nothing) and a definition inside a table
- duplicate definitions (while **Merge duplicate definitions** is off)
- anything the rules left in place because changing it would alter how Obsidian reads the lines around it, a section heading the linter could not add included
- names a footnote can't have (spaces, backticks, brackets, `#`)
- footnotes nested inside another footnote's definition.

## For chapter notes: per-note footnote prefix

If you're writing a book via chapter notes (e.g. when using the [Longform](https://github.com/kevboh/longform) or [Easy Bake](https://github.com/community-archive/obsidian-easy-bake) plugins), plain numbering collides when you merge the chapters back together: every chapter has its own `[^1]`, so Obsidian confuses footnotes from chapter 1 with those from every other chapter.

To fix this, turn on **Per-note footnote prefix** and give each chapter its own unique prefix, so footnotes stay unique across the whole book:

1. Run the **Set footnote prefix** command and enter a prefix, e.g. `2-` for chapter 2 (this saves a `footnote-prefix` property in the note).
2. From then on, the numbered command inserts `[^2-1]`, `[^2-2]`, … and the named command starts new references with the prefix (`[^2-]`) filled in.
3. The linter understands prefixes too: it renumbers `[^2-x]` footnotes within their own namespace, and can also convert a note's existing plain footnotes to carry the prefix (**Apply the note's footnote prefix**, on by default).

Notes without the property keep normal `[^1]`, `[^2]`, … numbering. A prefix follows the same rules as a footnote name and can't end in a digit, as then `[^2-1]` and `[^21]` would be indistinguishable.

![Per-note prefix: set it once, then numbered and named footnotes carry it](README/prefix.gif)

## Other settings

- **Insert footnote reference at end of word** *(on by default)*: pressing the hotkey mid-word places the reference at the end of the word, past any closing quotation marks, brackets, or emphasis, and past or in front of the punctuation after them as the placement setting says, so you don't have to aim. Under **Before punctuation**, a press right after the punctuation hops back in front of it, so you can type the sentence first, unless that punctuation is an abbreviation's own dot (see the next setting).
- **Placement relative to punctuation** *(after punctuation by default, in the Footnote reference placement section)*: which side of the punctuation a reference goes on, for new footnotes and for the lint rule. **After punctuation** is what English, Taiwanese, Korean, and Dutch writing do (`word.[^1]`). **Before punctuation** is mainland Chinese, Japanese, French, Italian, Portuguese, Polish, and the EU style guide (`句子[^1]。`; China's GB/T 7714-2015 shows it in its worked examples). **Don't move** leaves the reference exactly at the end of the word and the lint rule idle, for conventions that place each mark differently (Russian, Polish) or by sense (German), and for notes that mix scripts. Under the other two, a closing quotation mark or bracket is always stepped over, since most conventions put the marker outside the quote (French, which puts it inside the guillemets, `« mot[1] ».`, is an exception the plugin doesn't follow, so use **Don't move** for that), except a square bracket that would leave the reference glued to it: Obsidian reads `[see p. 5][^1]` as a link, so the reference goes inside, `[see p. 5[^1]]`; under **Don't move** nothing is, not even a closing quote, so you place the reference yourself. Under **Before punctuation**, an abbreviation's own dot isn't treated as punctuation, so the reference goes after it, even at the end of a sentence: `in the U.S.[^1]`, `Dr.[^1] Smith`, and `apples, etc.[^1]`. The plugin recognizes one by what it looks like, in any language: dotted pieces (`U.S.`, `e.g.`, `z. B.`), a single letter, or a Latin or Cyrillic word with no vowel (`Dr.`, `bzw.`); a comma, semicolon, colon, question mark, or exclamation mark right after the dot; a word of four letters or fewer before a number (`pp. 12`); and a very short built-in list for the abbreviations that do have a vowel (`etc.`, `et al.`, `ibid.`), which you can't edit. A lower-case word with no vowel can also be a unit or a file type, so `5 km.` and `open the pdf.` count as ending a sentence, as does `Hmm.`. When it can't tell, as with `No.`, `Fig.`, `Art.`, a lone capital like `plan B.`, or a word of four letters or fewer before a lower-case word (unless the line shows lower-case sentence starts, as `first thing. second thing.` does), the reference stays where your cursor put it, so a press in front of the dot gives `No[^1].` and a press after it gives `No.[^1]`, and the linter leaves either one alone. Punctuation is never added or removed: `U.S..` gives `U.S.[^1].`, and `etc.[^1].` stays as written. Changing the setting moves the references in a note the next time it is linted.
- **Expand selections to whole words** *(on by default)*: the selection twin of the above; a selection converted into a footnote grows to whole words first.
- **Enable section heading** *(off by default)*: automatically adds a heading (e.g. `# Footnotes`) above your footnote definitions. The heading text is fully customizable, can span multiple lines, and if it already exists in the note it's reused instead of duplicated.
- **Trim blank lines** *(on by default)*: removes stray blank lines from the end of the note when the first footnote is added.
- **Remove empty section heading** *(off by default)*: when **Convert normal footnotes to inline footnotes**, **Delete footnote everywhere**, a cut that carries the last definition away, or linting leaves no footnotes under the section heading and nothing else below it, the heading goes too. Off, the heading stays, for templates that always carry one.

## More info

- If you're new to footnotes, [+1creator's video tutorial](https://www.youtube.com/watch?v=HapgV7Y52dY) covers footnotes in Obsidian and includes a full walkthrough of the 0.1.3 version of this plugin. <!-- recorded on 0.1.x; popup/linting not shown -->
- [Plugin wiki](https://github.com/Comprehensive-Jason/obsidian-footnotes/wiki)
  - [How footnotes work in Obsidian](https://github.com/Comprehensive-Jason/obsidian-footnotes/wiki/Footnote-Functionality)
  - [Debug guide](https://github.com/Comprehensive-Jason/obsidian-footnotes/wiki/Debug-Guide)

## Background

This plugin is based on the great idea by [jacob.4ristotle](https://forum.obsidian.md/u/jacob.4ristotle/summary) posted in the ["Footnote Shortcut"](https://forum.obsidian.md/t/footnote-shortcut/8872) thread:

> **Use case or problem:**
>
> I use Obsidian to take school notes, write essays and so on, and I find myself needing to add frequent footnotes. Currently, to add a new footnote, I need to:
>
> - scroll to the bottom to check how many footnotes I already have
> - type [^n] in the body of the note, where n is the next number
> - move to the end of the note, type [^n] again, and then add my citation.

Created by Alexis Rondeau and Micha Brugger, maintained and expanded by Jason Qin.

## Credits

Footnote Shortcut reads notes with [remark-obsidian](https://github.com/quartz-community/remark-obsidian), a collaborative project to give all Obsidian plugins one way to agree on how to read Markdown.

## For developers

- **Build**: `npm install`, then `npm run build` (type-checks with `tsc` and bundles with esbuild). `npm run dev` watches for changes.
- **Tests**: `npm test` runs the [Vitest](https://vitest.dev/) unit suite in `test/`; behavioral policies (reindexing rules, reference parsing, edge cases) are pinned there, and the [fast-check](https://fast-check.dev/) property tests fuzz both the linter and the insert commands over randomly generated documents, including a differential oracle that re-parses every document with [micromark](https://github.com/micromark/micromark) before and after linting. `manual-tests/` contains scripted in-app scenarios, and `scripts/smoke-test.mjs` drives a live Obsidian instance.
- **Static checks**: `npm run lint` (ESLint with the Obsidian plugin guidelines plus typescript-eslint's `strict-type-checked`) and `npm run knip` (dead exports and unused files/dependencies, kept at zero findings).
- **Mutation testing**: `npm run mutation` runs [Stryker](https://stryker-mutator.io/) locally as a pre-release audit (incremental cache makes re-runs fast). Not wired into CI on purpose.
- **Architecture**: `src/main.ts` registers commands and settings; the command cascade and creation steps live in `src/commands/`, the note reading (the [remark-obsidian](https://github.com/quartz-community/remark-obsidian) package, which parses Markdown the way Obsidian does, run once per note and remembered) and the footnote grammar in `src/parsing/`, editor and caret utilities in `src/editor/` (among them the result gate every edit passes, `src/editor/result-gate.ts`, see `docs/adr/0003-one-result-gate.md`), and the linter with its pure rules in `src/linting/`.
- Contributions welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and [TESTING.md](TESTING.md).
