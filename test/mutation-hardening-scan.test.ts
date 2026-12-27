import { describe, expect, it } from "vitest";

import { definitionLabelIn } from "../src/parsing/label-shapes";
import { normalizeEol, removeLineRanges, restoreEol } from "../src/parsing/line-edits";
import { readNote } from "../src/parsing/note-reading";

// Small notes that sit right on the edge of a Markdown rule: which lines are
// protected, what the masked twin of a line blots out, where a definition's
// block ends, and what cutting lines out of a note leaves behind.
//
// Step 2 of the runtime swap (2026-10-03) replaced the scanner's walk and
// its one-line masker with the note reading. The tests of the masker's
// carried state and of the walk's own branches went with that code; the
// masking tests now drive the masked twin the reading builds, and those
// whose expectation Obsidian's parser contradicts say so where they stand.

const NUL = (n: number) => "\0".repeat(n);

/** One letter per line of `doc`: "P" for a protected line, "." for a live one. */
const protection = (doc: string): string =>
    readNote(doc.split("\n")).protectedLines.map((line) => (line ? "P" : ".")).join("");

/** `line` as a one-line note, with every protected character blotted to NUL. */
const masked = (line: string): string => readNote([line]).maskedLine(0);

/** The name, first line, and last line of every definition block in `doc`. */
const blocks = (doc: string) => readNote(doc.split("\n")).blocks.map(({ name, start, end }) => ({ name, start, end }));

describe("normalizeEol / restoreEol", () => {
    it("tags an LF-only document with eol \"\\n\", not empty", () => {
        expect(normalizeEol("a\nb\nc")).toMatchObject({ text: "a\nb\nc", eol: "\n" });
    });

    it("restoreEol with eol \"\\n\" leaves the text untouched", () => {
        expect(restoreEol("a\nb", "\n")).toBe("a\nb");
    });

    it("tags a CRLF document with eol \"\\r\\n\" and flattens to LF", () => {
        expect(normalizeEol("a\r\nb")).toMatchObject({ text: "a\nb", eol: "\r\n" });
    });
});

// A ">" marker may have up to 3 spaces in front of it, and the one space
// after it belongs to the marker.
describe("blockquote markers", () => {
    it("three leading spaces still let a nested quote marker open a fence", () => {
        expect(protection(">    > ```\n> > body\n> > ```\nafter")).toBe("PPP.");
    });

    it("a fourth leading space keeps the nested \">\" as literal text, not a marker", () => {
        // the first line is indented code inside the quote, so it is
        // protected and the next line is live; a fence would have swallowed
        // it (bug-blockquote-indented-code, 2026-08-11, probe P10)
        expect(protection(">     > ```\nafter")).toBe("P.");
    });

    it("a marker with no trailing space consumes nothing extra past the \">\"", () => {
        // the blank line ends the quote's fence; a plain line directly
        // under it would be swallowed (GLM hunt cycle 11, probed 2026-09-16)
        expect(protection(">```\n\nafter")).toBe("P..");
    });

    it("a marker's single trailing space is swallowed by the marker, not left in rest", () => {
        // the closer sits 4 columns in, one too many, so the fence stays open
        expect(protection("> ```\n> content\n>     ```\n> next")).toBe("PPPP");
    });
});

describe("definitionLabelIn", () => {
    it("nameEnd advances past a multi-character name, not backward", () => {
        const label = definitionLabelIn("[^long-name]: text");
        expect(label).not.toBeNull();
        expect(label?.nameStart).toBe(2);
        expect(label?.nameEnd).toBe(2 + "long-name".length);
        expect(label?.labelEnd).toBe("[^long-name]:".length);
    });

    it("a blockquoted definition's name positions shift by the prefix length", () => {
        const prefix = "> ".length;
        expect(definitionLabelIn("> [^abc]: text")).toEqual({
            nameStart: prefix + 2,
            nameEnd: prefix + 2 + "abc".length,
            labelEnd: prefix + "[^abc]:".length,
            quoted: true,
        });
    });
});

// CommonMark: the text after a backtick fence's opener may not hold a
// backtick (the line is a code span in a paragraph instead). A tilde fence
// has no such limit.
describe("a backtick after the fence opener", () => {
    it("a backtick fence whose info string contains a backtick never opens", () => {
        expect(protection("```info`with`backtick\nstill prose[^1]")).toBe("..");
    });

    it("a tilde fence with a backtick in its info string still opens", () => {
        expect(protection("~~~info`x`\ncode\n~~~")).toBe("PPP");
    });
});

describe("reference-shaped brackets and math (the masked twin)", () => {
    it("recognizes a reference bracket that starts the line (index 0)", () => {
        // both dollars are footnote-id characters; neither opens math
        expect(masked("[^a$b$c]")).toBe("[^a$b$c]");
    });

    it("a bracket without a caret does not suppress math scanning", () => {
        expect(masked("[x$y$ done")).toBe("[x" + NUL(3) + " done");
    });

    it("a dollar inside a footnote reference never opens math, even with a real $ later", () => {
        expect(masked("[^a$b] and $real$")).toBe("[^a$b] and " + NUL("$real$".length));
    });

    it("a dollar immediately after a reference still opens its own math", () => {
        expect(masked("[^a$b]$y$")).toBe("[^a$b]" + NUL(3));
    });
});

// Backticks inside a footnote-reference shape are literal, like dollars
// (Jason's find 2026-09-08, verified live: Obsidian tokenizes "[^…]" before
// it pairs backticks - "[^aa`a] [^bb#b] [^cc`c]" renders no code span and
// "[^bb#b]" is a live footnote, while the scanner paired the two backticks
// into one span and reported ONE merged name). Validity is a separate
// question: a name with a backtick is still invalid; it is now FOUND so it
// can be reported.
describe("backticks inside a footnote reference are literal (2026-09-08)", () => {
    const line = "x [^aa`a] [^bb#b] [^cc`c] y";

    it("pairs no code span across two references", () => {
        expect(masked(line)).toBe(line);
    });

    it("so the reference finder sees all three names", () => {
        expect(readNote([line]).referencesOn(0).map((o) => o.name)).toEqual(["aa`a", "bb#b", "cc`c"]);
    });

    it("a backtick that opens a code span before a reference is closed by the first backtick after it, inside the brackets or not", () => {
        // Corrected in step 2 of the runtime swap (2026-10-03): Obsidian's
        // parser reads left to right, so a reference shape only shields a
        // backtick it reaches first; a span already open closes at the
        // next run of its length (remark-parse 8, as CommonMark). The
        // scanner's "closer guard" was an extrapolation from the verified
        // case above, never probed.
        expect(masked("`code [^a`b] end` tail")).toBe(NUL("`code [^a`".length) + "b] end` tail");
    });

    it("ordinary code spans still mask, reference-shaped content included", () => {
        expect(masked("a `[^x]` b")).toBe("a " + NUL(6) + " b");
        expect(masked("use `git log` and [^n`ote]")).toBe("use " + NUL("`git log`".length) + " and [^n`ote]");
    });

    it("a bracket without a caret does not protect its backtick", () => {
        expect(masked("[x`y`] z")).toBe("[x" + NUL(3) + "] z");
    });
});

describe("the masked twin: code spans and escapes", () => {
    it("a trailing escape at the very end of the line does not overrun", () => {
        expect(masked("text\\")).toBe("text\\");
    });

    it("an unmatched backtick run at EOL stays literal", () => {
        expect(masked("a `unclosed")).toBe("a `unclosed");
    });

    // a code span closes only at a run of as many backticks as opened it
    it("a double-backtick opener is not closed by a lone single backtick", () => {
        expect(masked("``a`b``")).toBe(NUL("``a`b``".length));
    });
    it("an unclosed double-backtick run leaves its second backtick free to open a span", () => {
        // Corrected in step 2 of the runtime swap (2026-10-03): with no
        // closing double run, Obsidian's parser (remark-parse 8) moves on
        // one character and reads "`a`" as a code span; strict CommonMark
        // would leave the whole run literal
        expect(masked("``a`b")).toBe("`" + NUL(3) + "b");
    });

    it("the space between two code spans stays", () => {
        expect(masked("`a` `b`")).toBe(NUL(3) + " " + NUL(3));
    });
});

// Corrected in step 2 of the runtime swap (2026-10-03): newer CommonMark
// (0.30, section 6.6) counts "<!-->" and "<!--->" as whole comments, but
// Obsidian's parser, remark-parse 8, follows the older rule, where neither
// is a comment: both stay literal text, and the code span after them still
// masks.
describe("the masked twin: short-form HTML comments", () => {
    it("\"<!-->\" is literal text, and the code span after it masks", () => {
        expect(masked("a<!-->`b`")).toBe("a<!-->" + NUL(3));
    });

    it("\"<!--->\" is literal text too", () => {
        expect(masked("a<!--->`b`")).toBe("a<!--->" + NUL(3));
    });
});

describe("the masked twin: dollars and math", () => {
    it("a simple inline math span is masked end to end", () => {
        expect(masked("$x+y$ done")).toBe(NUL("$x+y$".length) + " done");
    });

    it("an unmatched single dollar with no closing partner stays literal", () => {
        expect(masked("cost $5 no close")).toBe("cost $5 no close");
    });

    it("an escaped dollar inside candidate math content is not the closer", () => {
        expect(masked("$a\\$b$")).toBe(NUL("$a\\$b$".length));
    });

    it("content starting with a space is not math (Obsidian's rule)", () => {
        expect(masked("$ x$ prose")).toBe("$ x$ prose");
    });
    it("content ending with a space is not math (Obsidian's rule)", () => {
        expect(masked("$x $ prose")).toBe("$x $ prose");
    });
    it("content with no leading or trailing space IS math", () => {
        expect(masked("$x y$ prose")).toBe(NUL("$x y$".length) + " prose");
    });

    it("a code span right after the closing dollar still masks", () => {
        expect(masked("$a$`b`")).toBe(NUL("$a$".length) + NUL("`b`".length));
    });
    it("a backtick that is the math's last character opens no code span", () => {
        expect(masked("$a`$ `z`")).toBe(NUL(4) + " " + NUL(3));
    });
});

describe("YAML frontmatter", () => {
    it("a closing \"---\" on the very last line still closes frontmatter", () => {
        expect(protection("---\nkey: 1\n---")).toBe("PPP");
    });

    it("a bare \"...\" line does not close frontmatter: Obsidian renders the whole block as prose", () => {
        // probed in Reading view 2026-09-21 (Opus hunt cycle 1): the
        // Properties panel shows nothing and the three lines render as
        // text, so the block never closes and nothing is protected
        expect(protection("---\nkey: 1\n...\nafter[^1]")).toBe("....");
    });
    it("trailing whitespace after the closing delimiter is still a valid closer", () => {
        expect(protection("---\nkey: 1\n---   \nafter")).toBe("PPP.");
    });

    it("protects every line through the closing delimiter, inclusive", () => {
        expect(protection("---\na: 1\nb: 2\n---")).toBe("PPPP");
    });

    it("a line that only ends with \"---\" does not close frontmatter early", () => {
        expect(protection("---\nnotaclose---\nkey: 1\n---\nafter")).toBe("PPPP.");
    });

    it("a fence opener inside the frontmatter opens no fence", () => {
        expect(protection("---\n```\n---\nafter\n```\nmore")).toBe("PPP.PP");
    });
});

describe("the end of a comment or math region", () => {
    it("a bare comment closer ends its block, letting indented code open right after", () => {
        // a comment opened at the start of a line is an HTML block, so its
        // opener and closer lines are dead in full (2026-09-15)
        expect(protection("<!--\nhidden\n-->\n    code")).toBe("PPPP");
    });
    it("a comment closer with live trailing text does NOT end the block (no code opens after)", () => {
        // "tail" is live prose, so the next indented line continues its
        // paragraph
        expect(protection("x <!--\nhidden\n--> tail\n    cont")).toBe(".P..");
    });

    it("math reopened one quote deeper ends when the quote gets shallower", () => {
        expect(protection("> x <!--\n> > --> $$\n> after\nplain")).toBe("....");
    });

    it("an indented line right after a quote is code, whatever the quote left open", () => {
        // Since 2026-09-16 (Kimi hunt cycle 2, probed in Reading view)
        expect(protection("> x <!--\n> > --> $$\n    indented")).toBe("..P");
    });
});

// CommonMark: a fence closes at a line of the same character, at least as
// many of them as the opener, indented at most 3 spaces, with nothing but
// spaces after them.
describe("where a fence closes", () => {
    it("a fence in a blockquote ends with the quote, and a definition after it is live", () => {
        // the fence dies at the blank line (a label directly under the
        // fence's content would be swallowed, GLM hunt cycle 11, probed
        // 2026-09-16), and "    cont" continues the definition
        expect(protection("> ```\n> code\n\n[^1]: def\n    cont")).toBe("PP...");
    });

    it("a document-level fence closes with exactly 3 leading spaces", () => {
        expect(protection("```\ncode\n   ```\nafter")).toBe("PPP.");
    });
    it("a document-level fence does NOT close with 4 leading spaces", () => {
        expect(protection("```\ncode\n    ```\nswallowed")).toBe("PPPP");
    });
    it("a doubly-quoted fence closes with a closer 3 spaces in", () => {
        expect(protection("> > ```\n> > code\n> >    ```\n> > after")).toBe("PPP.");
    });
    it("a fence opener with leading spaces still accepts a closer indented to match it", () => {
        expect(protection("   ```\ncode\n   ```\nafter")).toBe("PPP.");
    });

    it("a two-character run does not close a three-character fence", () => {
        expect(protection("```\ncode\n``\nstill code\n```\nafter")).toBe("PPPPP.");
    });
    it("trailing text after the closer's backticks disqualifies it as a closer", () => {
        expect(protection("```\ncode\n``` not a closer\nstill code\n```\nafter")).toBe("PPPPP.");
    });
    it("a content line that merely ends with backticks does not close the fence", () => {
        expect(protection("```\ncode\nxyz```\nafter")).toBe("PPPP");
    });
    it("a closer with trailing whitespace after the delimiter still closes the fence", () => {
        expect(protection("```\ncode\n```   \nafter")).toBe("PPP.");
    });

    it("a tilde run never closes a backtick fence", () => {
        expect(protection("```\ncode\n~~~~\nstill code\n```\nafter")).toBe("PPPPP.");
    });
    it("a shorter run of the same character never closes a longer opener", () => {
        expect(protection("````\ncode\n```\nstill code\n````\nafter")).toBe("PPPPP.");
    });
});

describe("indented code vs. definition/list continuation", () => {
    it("a third consecutive indented-code line is still protected", () => {
        expect(protection("para\n\n    one\n    two\n    three")).toBe("..PPP");
    });

    it("a line indented exactly to the list item's content column keeps the item open", () => {
        // the text of "- " starts at column 2, so a line at column 2
        // continues the item, and code inside it starts at column 6
        expect(protection("- item\n\n  cont[^1]\n\n        code")).toBe("....P");
    });
    it("a shallower line closes the list item, restoring the document code threshold", () => {
        expect(protection("- item\n\n  cont\n\npara\n\n    code")).toBe("......P");
    });

    it("a normal single-space gap uses its literal width, not the collapse rule", () => {
        expect(protection("- item\n\n     cont[^1]")).toBe("...");
    });
    it("a four-space gap after the marker uses its literal width, not the collapse rule", () => {
        // CommonMark: only a gap of 5 spaces or more counts as one space
        expect(protection("-    item\n\n       code")).toBe("...");
    });

    it("a line under a list item is part of the item", () => {
        expect(protection("- a\n  b")).toBe("..");
    });
    it("a nested marker landing exactly on its parent's content column nests instead of replacing it", () => {
        expect(protection("- a\n  - b\n\n  para\n\n     d")).toBe("......");
    });
});

describe("a fence opened on a list item's line", () => {
    it("a fence opens after a list marker is stripped, for both fence characters", () => {
        expect(protection("- ```\n  code\n  ```\nafter")).toBe("PPP.");
        expect(protection("- ~~~\n  code\n  ~~~\nafter")).toBe("PPP.");
    });

    it("its closer may sit up to 3 columns past the item's text", () => {
        expect(protection("- ```\n  code\n     ```\nafter")).toBe("PPP.");
    });

    it("prose ending in backticks after a list marker does not open a fence", () => {
        expect(protection("- xyz```\ncontent\nafter")).toBe("...");
    });

    it("two tildes after a list marker do not open a fence", () => {
        expect(protection("- ~~text\ncontent\nafter")).toBe("...");
    });
});

describe("a region still open at the end of the note", () => {
    it.each([
        ["an unclosed fence is one", "```\ncode", true],
        ["a closed fence is not", "```\ncode\n```", false],
        ["plain text is not", "plain\ntext", false],
    ])("%s", (_title, doc, open) => {
        expect(readNote(doc.split("\n")).openRegionFrom !== -1).toBe(open);
    });
});

describe("maskedLine: an index before the note", () => {
    // the index past the end is in test/masked-line-at.test.ts
    it("returns empty string for a negative index instead of crashing", () => {
        expect(readNote(["only"]).maskedLine(-1)).toBe("");
    });
});

/** `lines` with the one line at index `at` cut out. */
const cutLine = (lines: string[], at: number): string[] => removeLineRanges(lines, [{ start: at, end: at }]);

// A blank line right after a cut goes too, when the text before the cut is
// already blank or there is none.
describe("removeLineRanges: the blank line after a cut", () => {
    it("swallows a leading blank line after a cut at document start", () => {
        expect(cutLine(["cut1", "", "after"], 0)).toEqual(["after"]);
    });
    it("does not swallow a blank line that legitimately separates two surviving paragraphs", () => {
        expect(cutLine(["keep", "cut1", "", "after"], 1)).toEqual(["keep", "", "after"]);
    });
});

// A "---" or "===" line that a cut leaves right under text would turn that
// text into a heading, so a blank line goes between them.
describe("removeLineRanges: a stranded heading underline", () => {
    it("guards a stranded \"---\" from becoming a setext heading underline", () => {
        expect(cutLine(["para", "cut1", "---"], 1)).toEqual(["para", "", "---"]);
    });
    it("a multi-character equals-run setext underline is still guarded", () => {
        expect(cutLine(["para", "cut1", "==="], 1)).toEqual(["para", "", "==="]);
    });
    it("a blockquoted setext underline is still recognized behind its prefix", () => {
        expect(cutLine(["> para", "> cut1", "> ---"], 1)).toEqual(["> para", "", "> ---"]);
    });
    it("a setext underline with leading whitespace (within CommonMark's 3-space limit) is still guarded", () => {
        expect(cutLine(["para", "cut1", "  ---"], 1)).toEqual(["para", "", "  ---"]);
    });

    it("a stray dash-string that is not a valid setext underline is not guarded", () => {
        expect(cutLine(["para", "cut1", "-- not --"], 1)).toEqual(["para", "-- not --"]);
    });
    // A "---" with spaces after it is no underline to Obsidian's parser
    // (remark-parse 8 takes the marks only when they end the line; live
    // Obsidian 1.14.4, 2026-10-06: "--- " is a horizontal rule of its
    // own), so no blank line goes in. This test used to expect one,
    // after CommonMark, which allows the spaces (hunt 2026-10-06, cycle
    // 3, pin bug-underline-regex-too-wide).
    it("a '---' with trailing whitespace is no underline and gets no blank line", () => {
        expect(cutLine(["para", "cut1", "---   "], 1)).toEqual(["para", "---   "]);
    });
    it("does not add a guard blank when no text is left above", () => {
        expect(cutLine(["cut1", "==="], 0)).toEqual(["==="]);
    });
    it("does not add a redundant setext guard blank when the last output line is already blank", () => {
        expect(cutLine(["para", "", "cut1", "---"], 2)).toEqual(["para", "", "---"]);
    });
});

// A "---" that a cut leaves as the note's first line would open frontmatter,
// so a blank line goes in front of it.
describe("removeLineRanges: a \"---\" left at the top of the note", () => {
    it("gets a blank line in front when it is the only line left", () => {
        expect(cutLine(["cut1", "---"], 0)).toEqual(["", "---"]);
    });
    it("gets a blank line in front when text follows", () => {
        expect(cutLine(["cut1", "---", "body"], 0)).toEqual(["", "---", "body"]);
    });
    it("does not add the document-start guard when the surviving line is not exactly \"---\"", () => {
        expect(cutLine(["cut1", "--- not exactly"], 0)).toEqual(["--- not exactly"]);
    });
});

describe("where a definition's block ends", () => {
    it("stops the block at a protected fence line, not a comment/math region", () => {
        expect(blocks("x[^1]\n\n[^1]: a\n    cont\n```\nfence\n```")).toEqual([{ name: "1", start: 2, end: 3 }]);
    });

    it("a blank run followed by indented content continues the block", () => {
        expect(blocks("[^1]: a\n\n    more")).toEqual([{ name: "1", start: 0, end: 2 }]);
    });
    it("a blank run followed by a column-0 line ends the block at the blank", () => {
        expect(blocks("[^1]: a\n\nnot indented")).toEqual([{ name: "1", start: 0, end: 0 }]);
    });
    it("a multi-line blank run is walked past correctly to find the next content", () => {
        expect(blocks("[^1]: a\n\n\n\n    more")).toEqual([{ name: "1", start: 0, end: 4 }]);
    });
    it("a whitespace-only line within a blank run is swept over like an empty line", () => {
        expect(blocks("[^1]: a\n   \n    more")).toEqual([{ name: "1", start: 0, end: 2 }]);
    });
    it("a blank run at the very end of the note is not part of the block", () => {
        expect(blocks("[^1]: a\n")).toEqual([{ name: "1", start: 0, end: 0 }]);
    });

    it("indented content after a blank run does not continue the block when it is protected code", () => {
        expect(blocks("[^1]: a\n\n```\n    fenced\n```")).toEqual([{ name: "1", start: 0, end: 0 }]);
    });
    it("a blank run landing on a protected (indented) fence opener does not get absorbed", () => {
        expect(blocks("[^1]: a\n\n ```\n code\n ```")).toEqual([{ name: "1", start: 0, end: 0 }]);
    });

    it("owns the whole comment its continuation line opened", () => {
        // since 2026-09-16, the closer line too
        // (bug-definition-block-owns-region-opener)
        expect(blocks("[^1]: a\n    <!--\nhidden\n-->")).toEqual([{ name: "1", start: 0, end: 3 }]);
    });
});
