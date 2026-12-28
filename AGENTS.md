# Agent instructions

## Working rules

Jason's standing rulings for this repo. Each one was made after the thing went wrong once; the date is when he ruled. The commit history is the style guide for commit messages.

- **Vocabulary lives in `GLOSSARY.md`.** A `[^1]` in the text is a reference; the `[^1]: …` line is a definition, in code identifiers, tests, UI strings, commits, and manual sheets alike (2026-08-10). Where "references" would collide with the verb, write "nothing references this footnote". "Marker" stays only for list, blockquote, and callout markers.
- **Comments are written for Jason as a non-programmer** (2026-09-09). Plain sentences, one idea each: what the code does, then why, then the provenance in parentheses (a ruling date, an issue number, a test name, an ADR). Define a term of art on its first use in a file. Prove a comment-only edit by stripping comments with TypeScript's `transpileModule` (`removeComments: true`) on both versions and diffing; esbuild keeps comments inside expressions and before class members, so it reports them as code. Stryker directive comments keep their exact prefix.
- **Punctuation** (2026-08-29). Comments use " - " where an em dash would go. Settings text, notices, and alerts get a real rewrite with commas, colons, semicolons, or a sentence break.
- **Every bug Jason reports is pinned by a failing test before the fix** (2026-07-14): a unit test when the logic is pure, a smoke test when it needs the live editor. AI writes the tests and Jason reviews them, so flag characterization tests (behaviour pinned as it is) so his review means something.
- **Sweeps and hunts report the whole findings list before fixing anything** (2026-08-28). Deliver a triage: passed, failed with the observed behaviour, needs his eyes. For each failure say whether it is a plugin bug, a sheet defect, or a design question, and offer options with a recommendation. Bugs he reported himself skip the queue. For UI text, offer drafts to pick from.
- **Prefix tests vary the separator** (2026-08-08): `2-`, `2~`, `3=`, `4_`, regex-special ones like `ch2*` and `a$`, plus one dot baseline. `test/prefix-separators.test.ts` is the parameterized suite; extend its `PREFIXES` list rather than duplicating cases.
- **A new feature asks about its settings toggle** (2026-07-16): toggle or always-on, and the default. One question with a recommendation, at planning or the first green milestone. Jason owns the UX surface.
- **Manual sheets mirror into the sandbox vault.** After any edit under `manual-tests/` or `compat-tests/`, copy the folder into `Footnote Tests/` or `Footnote Compat Tests/` at the vault root (two levels above this folder) and confirm with `diff -rq`, after checking that the mirror carries no ticked boxes or local edits. `Footnote Tests USED/` is Jason's working copy: read it to learn what he actually tested, and leave it alone. Sheets are self-contained: fixtures, preexisting footnotes, and frontmatter prefixes all inside the sheet (2026-08-27). A check goes on a sheet only when a script cannot judge it: feel, a design choice, or a real phone's own hardware and keyboard (2026-12-18, replacing the 2026-09-20 list). Rendering, undo steps, menus, toasts, the clipboard, and phone gestures go in `scripts/live-checks/checks/`, with a picture where an eye is needed. Anything the fake editor can observe goes in that theme's `test/manual-<theme>.test.ts`. Sheet numbers change when sheets are renumbered or retired, so a comment cites a retired sheet by its theme and the test file that took it over ("the manual lint-rules tests"), never by its old number (2026-10-04).
- **Manual sheets are terse** (2026-10-22): settings, fixtures, and each check's action and expected result, with exact notice texts; no history, ruling codes, test names, or explanations.
- **Test runs stay bounded** (2026-10-06): leftover runs from stopped agents once took 95% of the laptop's CPU and memory. `scripts/test-run-guard.mjs` lets two runs go at once on a machine (`FOOTNOTES_TEST_SLOTS`) and ends any run past 30 minutes (`FOOTNOTES_TEST_MAX_MINUTES`); `npm run tests:stop` ends every run and refuses new ones for five minutes. Run tests in the foreground, never as a loop left in a background shell, and before handing back, check that `node scripts/stop-test-runs.mjs --list` shows only runs you still need.
- **Live checks run on the newest public Obsidian** (2026-11-05): the smoke suite, the oracle, and new saved answers only count against the release users are on. Before a live run, compare `obsidian version` with `latestVersion` in `desktop-releases.json` of obsidianmd/obsidian-releases, and restart the app if it is behind, because a downloaded update loads only on restart. The installer version, in brackets, must match the newest release that ships one too (2026-12-28; `docs/agents/dev-setup.md`, "Keeping it current"). When `beta.latestVersion` in that file is ahead of it, also run the live checks on that insider build and report what differs (2026-12-28; TESTING.md, "On an insider build"). When the version moves, recheck the saved answers in `test/obsidian-answers/` on it.
- **Commit at every green checkpoint, without asking** (2026-07-16): one completed thought per commit, a fix with its test, a feature milestone, a refactor with the suite green. If describing the working tree needs the word "and", a commit is overdue. Stage deliberately and check `git status` for Jason's own uncommitted files first.
- **Pushing** (2026-11-05): an agent may push its own task branch when the work needs it, such as to open a pull request or run CI. `master` and tags are pushed only when Jason has approved that push, because a push to `master` changes the manifests that BRAT and the community listing read, and a tag starts the release workflow. One standing exception (2026-11-26): `.github/workflows/dependabot-auto-merge.yml` merges Dependabot's grouped minor-and-patch dev-tooling pull request once CI passes. remark-obsidian, major releases, and security fixes still wait for him.
- **Work on this checkout, branch master** (2026-07-13), with absolute paths and `git -C` even when a session anchors in a worktree: his vault hot-reloads from here, so he can work alongside.
- **Beta release notes are a few lines** (2026-10-13, after issue #67): the gist of what changed since the last beta, in two to five short bullets a user can act on. No file paths, test counts, ruling codes, or internals; a parser rework is "Improved Markdown parsing". Nothing repeated from an earlier beta, and the release title is the version alone.
- **Commits carry no AI attribution** (2026-07-13): the plugin is public. The global Claude settings strip the trailer; add none by hand.
- **`docs/architecture.html` is the source of the "Footnote Shortcut Anatomy" artifact** (2026-09-09). Edit the repo file, derive the artifact with `npm run architecture -- <output.html>` (scripts/architecture-artifact.mjs strips the document wrapper), republish to the same URL, and refresh the counts on the page from the filesystem.
- **Writes into Jason's personal vault** (the "Second Brain" vault, used for sweep verification notes) follow that vault's own `AGENTS.md` at its root.

## Verification

`TESTING.md` lists the layers and their commands. The bar for a commit is the one every commit message here states: tests, tsc, eslint, knip, and build green. `npm run test:smoke` deploys `main.js` without building it, so build first.

## Dev environment

`docs/agents/dev-setup.md` holds what the environment cannot tell you: the sandbox vault and hot-reload, how to drive the live app through the Obsidian CLI without touching Jason's open notes, the table-cell and mobile-emulation gotchas, and the release and beta flow. Read it before any live-app work (on your desktop, or on a headless Linux machine set up as it describes) or release step.

## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues (`Comprehensive-Jason/obsidian-footnotes`), driven through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Stock GitHub labels reused where they carry the meaning (`question`, `help wanted`, `wontfix`); `needs-triage` is the only added label, and the AFK-agent role is unused. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` at the repo root plus `docs/adr/`, both extended by `/domain-modeling` when terms or decisions actually get resolved. See `docs/agents/domain.md`.
