// The Obsidian command line, for the scripts that drive the sandbox vault:
// the smoke tests, the oracle, and the README GIF recorder.

import { execFileSync } from "node:child_process";
import process from "node:process";

// The vault is named on EVERY call: without it the CLI follows whichever
// vault window is focused, and a run started while the personal vault was in
// front wrote its scratch note there (2026-09-08).
export const VAULT_NAME = "Obsidian-Plugin-Sandbox";

// on Windows the console entry point is Obsidian.com
const CANDIDATES = process.env.OBSIDIAN_CLI
    ? [process.env.OBSIDIAN_CLI]
    : process.platform === "win32"
        ? ["Obsidian.com", "obsidian"]
        : ["obsidian"];
let found = null;

/** One CLI call. It is spawned without a shell, so multiline and quoted arguments survive intact. `options` go to execFileSync. */
export function obsidian(args, options = {}) {
    let lastError;
    for (const candidate of found ? [found] : CANDIDATES) {
        try {
            const out = execFileSync(candidate, [`vault=${VAULT_NAME}`, ...args], { encoding: "utf8", ...options }).trim();
            found = candidate;
            return out;
        } catch (e) {
            lastError = e;
            if (e.code !== "ENOENT" && e.code !== "EINVAL") break;
        }
    }
    throw new Error(`obsidian CLI failed (${args[0]}): ${lastError.message}`);
}

/** Evaluates `code` in the app and returns the printed value without its "=> " prefix. The CLI sometimes swallows the output, so it gets three tries. */
export function evalRead(code, options) {
    for (let i = 0; i < 3; i++) {
        const out = obsidian(["eval", `code=${code}`], options);
        const m = out.match(/^=>\s?([\s\S]*)$/);
        if (m) return m[1];
        if (out) return out;
    }
    return "";
}
