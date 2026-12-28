// Starts a throwaway Obsidian for the live checks, on a Linux machine with no
// monitor. Each one gets its own virtual screen, its own settings folder, its
// own vault, its own runtime folder, and so its own clipboard and links.
// Nothing it does can reach a vault someone works in, several can run side by
// side, and the whole folder is deleted at the end.

import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { listPages, Page, sleep } from "./cdp.mjs";

export const PLUGIN_ID = "obsidian-footnotes";

// The longest any copy may live, in seconds. The Linux "timeout" command
// wraps each one, so a copy ends by itself even when its run was killed
// outright and could not clean up (a laptop restart left six running,
// 2026-12-18).
const LONGEST_RUN = 600;
const bounded = (command, args) => ["--kill-after=5", String(LONGEST_RUN), command, ...args];

export const HOTKEYS = {
    numbered: "Alt+1",
    named: "Alt+2",
    inline: "Alt+3",
};

/**
 * The newest app file Obsidian's updater has downloaded, if there is one.
 * FOOTNOTES_LIVE_OBSIDIAN=1.15.1 picks that version's file instead, to tell
 * a change in Obsidian from a change in the plugin (2026-12-24, when 1.16.2
 * went public). It also takes the full path of an app file, for an insider
 * build: those stay out of the folder below, so that a plain run is always
 * on the public release (2026-12-28).
 */
function newestAppFile() {
    const wanted = process.env.FOOTNOTES_LIVE_OBSIDIAN;
    if (wanted?.endsWith(".asar")) return wanted;
    const folder = join(homedir(), ".config", "obsidian");
    if (!existsSync(folder)) return null;
    const versions = readdirSync(folder)
        .filter((name) => /^obsidian-[\d.]+\.asar$/.test(name))
        .filter((name) => wanted === undefined || name === `obsidian-${wanted}.asar`)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (wanted !== undefined && versions.length === 0) throw new Error(`no obsidian-${wanted}.asar in ${folder}`);
    const newest = versions.at(-1);
    return newest === undefined ? null : join(folder, newest);
}

/** A vault holding only the plugin under test. */
export function buildVault(folder, pluginFiles) {
    const plugin = join(folder, ".obsidian", "plugins", PLUGIN_ID);
    mkdirSync(plugin, { recursive: true });
    for (const name of ["main.js", "manifest.json", "styles.css"]) copyFileSync(join(pluginFiles, name), join(plugin, name));
    writeFileSync(join(folder, ".obsidian", "community-plugins.json"), JSON.stringify([PLUGIN_ID]));
    const hotkey = (keys) => {
        const [modifier, key] = keys.split("+");
        return [{ modifiers: [modifier], key }];
    };
    writeFileSync(join(folder, ".obsidian", "hotkeys.json"), JSON.stringify({
        [`${PLUGIN_ID}:insert-autonumbered-footnote`]: hotkey(HOTKEYS.numbered),
        [`${PLUGIN_ID}:insert-named-footnote`]: hotkey(HOTKEYS.named),
        [`${PLUGIN_ID}:insert-inline-footnote`]: hotkey(HOTKEYS.inline),
    }));
    // a plain teal rectangle, for the checks that embed an image
    writeFileSync(join(folder, "some vault image.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAHgAAAAwCAIAAABVDSmEAAAAW0lEQVR42u3QMQ0AAAgDsElB8ETjgoM0qYJmWg5EgWjRiBYt2oJo0YgWLdqCaNGIFi0a0aIRLVo0okUjWrRoRItGtGjRiBaNaNGiES0a0aJFI1o0okWLRvSH6AVJNG2WFuCHCgAAAABJRU5ErkJggg==", "base64"));
}

const running = new Set();

let ending = false;

/** Ends every copy this run started, and lets no new one start. */
export async function stopAll() {
    ending = true;
    await Promise.all([...running].map((stop) => stop()));
}

export async function startObsidian({ pluginFiles, slot }) {
    if (ending) throw new Error("the run is ending");
    const folder = mkdtempSync(join(tmpdir(), "footnotes-live-"));
    const vault = join(folder, "Live checks");
    const config = join(folder, "config");
    mkdirSync(vault);
    mkdirSync(config);
    // Obsidian hands a link from another app to the copy that is already open
    // through a socket in this folder, and the last copy to start owns it. In
    // the shared folder a link reached whichever copy that was, and every run
    // took the socket away from the Obsidian a person has open (2026-12-18).
    const runtime = join(folder, "runtime");
    mkdirSync(runtime, { mode: 0o700 });
    buildVault(vault, pluginFiles);
    const appFile = newestAppFile();
    if (appFile !== null) copyFileSync(appFile, join(config, appFile.split("/").at(-1)));
    writeFileSync(join(config, "obsidian.json"), JSON.stringify({
        vaults: { "00000000footnote": { path: vault, ts: Date.now(), open: true } },
        updateDisabled: true,
    }));
    const display = `:${70 + slot}`;
    const port = 9370 + slot;
    const environment = { ...process.env, DISPLAY: display, XDG_RUNTIME_DIR: runtime };
    delete environment.XAUTHORITY;
    const screen = spawn("timeout", bounded("Xvfb", [display, "-screen", "0", "1400x1000x24", "-nolisten", "tcp"]), { stdio: "ignore" });
    await sleep(500);
    const app = spawn("timeout", bounded("/usr/bin/obsidian", [`--user-data-dir=${config}`, `--remote-debugging-port=${port}`, "--disable-gpu"]), { env: environment, stdio: "ignore", detached: true });
    const stop = async () => {
        running.delete(stop);
        try {
            process.kill(-app.pid, "SIGTERM");
        } catch {
            // it has already gone
        }
        await sleep(400);
        try {
            process.kill(-app.pid, "SIGKILL");
        } catch {
            // it stopped when asked
        }
        screen.kill();
        await sleep(100);
        rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    };
    // Follows an obsidian:// link to a note the way the desktop does: it starts
    // Obsidian with the link, and that start passes it on and ends.
    const openLink = async (file) => {
        const link = `obsidian://open?vault=${encodeURIComponent("Live checks")}&file=${encodeURIComponent(file)}`;
        const follow = spawn("timeout", ["15", "/usr/bin/obsidian", `--user-data-dir=${config}`, "--disable-gpu", link], { env: environment, stdio: "ignore" });
        const code = await new Promise((resolve) => follow.once("exit", resolve));
        if (code !== 0) throw new Error(`the link was not passed on (exit code ${code})`);
    };
    running.add(stop);
    try {
        const page = await firstPage(port);
        await page.until("Obsidian's workspace", () => !!window.app?.workspace?.layoutReady, [], undefined, 20_000);
        await trustVault(page);
        return { page, port, vault, stop, openLink };
    } catch (error) {
        await stop();
        throw error;
    }
}

async function firstPage(port) {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
        try {
            const target = (await listPages(port)).find((page) => page.url.startsWith("app://"));
            if (target) return await Page.connect(target.webSocketDebuggerUrl);
        } catch {
            // the port is not open yet
        }
        await sleep(200);
    }
    throw new Error("Obsidian did not start within 20 seconds");
}

/**
 * A vault Obsidian has not seen before opens with a "do you trust the author"
 * question, and answering it opens the settings. Turning plugins on and
 * loading the window again skips both.
 */
async function trustVault(page) {
    await page.eval(async () => {
        await app.plugins.setEnable(true);
        setTimeout(() => location.reload(), 50);
    });
    await sleep(600);
    await page.until("the plugin to load", (id) => !!window.app?.workspace?.layoutReady && !!app.plugins.plugins[id], [PLUGIN_ID], undefined, 20_000);
    await page.until("a clear window", () => !document.querySelector(".modal-container"), [], undefined, 5000);
}
