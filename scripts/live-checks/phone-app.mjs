// Starts Obsidian on an Android emulator for the phone checks. The emulator
// runs read-only, so everything done on it is forgotten when it stops, and
// the emulator's own saved state stays as it was. It never touches a real
// phone: every command names the serial of the emulator started here.

import { execFile, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import process from "node:process";
import { listPages, Page } from "./cdp.mjs";
import { buildVault, PLUGIN_ID } from "./obsidian-app.mjs";

const run = promisify(execFile);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SDK = process.env.ANDROID_HOME ?? join(homedir(), "Android", "Sdk");
export const VAULT = "/storage/emulated/0/Documents/Live checks";
const KEYBOARD = "com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME";

// The longest an emulator may live, in seconds. As with the desktop copies,
// the Linux "timeout" command ends it even when this script was killed.
const LONGEST_RUN = 900;

// The emulators this run booted, by slot. One boots once and stays up for the
// whole run: a failed check restarts only the app on it. Booting a phone
// keeps four processor cores busy, so doing it per failure swamped the machine.
const booted = new Map();
let ending = false;

/** Turns off every emulator this run booted, and lets no new one start. */
export async function stopAllPhones() {
    ending = true;
    await Promise.all([...booted.values()].map(async ({ adb, emulator }) => {
        await adb.call("emu", "kill").catch(() => {});
        for (let i = 0; i < 50 && emulator.exitCode === null; i++) await sleep(100);
        emulator.kill("SIGKILL");
    }));
    booted.clear();
}

/** One running emulator, spoken to with Android's own debugging tool, adb. */
class Adb {
    constructor(serial) {
        if (!/^emulator-\d+$/.test(serial)) throw new Error(`${serial} is not an emulator`);
        this.serial = serial;
    }

    async call(...args) {
        const { stdout } = await run(join(SDK, "platform-tools", "adb"), ["-s", this.serial, ...args], { encoding: "buffer", maxBuffer: 64e6, timeout: 60_000 });
        return stdout;
    }

    async shell(command) {
        return (await this.call("shell", command)).toString().trim();
    }
}

/** The newest Obsidian APK, from OBSIDIAN_APK (a file or a folder of them). */
function apk() {
    const place = process.env.OBSIDIAN_APK;
    if (!place) throw new Error("set OBSIDIAN_APK to Obsidian's Android app file, or to the folder that holds it");
    if (place.endsWith(".apk")) return place;
    const newest = readdirSync(place).filter((name) => /^Obsidian-[\d.]+\.apk$/.test(name)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
    if (!newest) throw new Error(`no Obsidian-<version>.apk in ${place}`);
    return join(place, newest);
}

async function boot(slot) {
    const adbPort = 5580 + 2 * slot;
    const adb = new Adb(`emulator-${adbPort}`);
    const emulator = spawn("timeout", ["--kill-after=5", String(LONGEST_RUN), join(SDK, "emulator", "emulator"),
        "-avd", process.env.PHONE_AVD ?? "s24-ultra", "-port", String(adbPort), "-read-only", "-no-snapshot",
        "-no-window", "-no-audio", "-no-boot-anim", "-gpu", "swiftshader_indirect",
        // its software Vulkan drawing crashed the whole emulator (2026-12-18)
        "-feature", "-Vulkan"], { stdio: "ignore" });
    booted.set(slot, { adb, emulator });
    const deadline = Date.now() + 120_000;
    while (await adb.shell("getprop sys.boot_completed").catch(() => "") !== "1") {
        if (Date.now() > deadline || emulator.exitCode !== null) throw new Error("the emulator did not start within two minutes");
        await sleep(1000);
    }
    await adb.call("install", "-r", "-g", apk());
    // no animations, so a picture never catches something mid-slide
    for (const scale of ["window_animation_scale", "transition_animation_scale", "animator_duration_scale"]) await adb.shell(`settings put global ${scale} 0`);
    return adb;
}

/**
 * Opens the test vault on this slot's emulator, booting it the first time.
 * With PHONE_SERIAL set it uses an emulator that is already running and
 * leaves it running, which saves the boot while writing checks.
 */
export async function startPhone({ pluginFiles, slot }) {
    if (ending) throw new Error("the run is ending");
    const attached = process.env.PHONE_SERIAL;
    const adb = attached ? new Adb(attached) : (booted.get(slot)?.emulator.exitCode === null ? booted.get(slot).adb : await boot(slot));
    const port = 9480 + slot;
    // the same layout width as the real phone (400), in fewer pixels: at full
    // size the emulator runs out of memory and leaves parts undrawn
    await adb.shell("wm size 1080x2340; wm density 432");
    // no banner from another app may drop over the note mid-check
    await adb.shell("settings put global heads_up_notifications_enabled 0; cmd statusbar collapse");
    await adb.shell(`ime enable ${KEYBOARD}; ime set ${KEYBOARD}`);
    const folder = mkdtempSync(join(tmpdir(), "footnotes-phone-"));
    buildVault(join(folder, "Live checks"), pluginFiles);
    // Obsidian 1.16 hands its phone toolbar, menus, toasts, and settings to
    // Android by default ("Native interface" under Appearance), outside the
    // page these checks read and tap. They run with it off, so how the
    // plugin looks with it on still needs a real phone (2026-12-24).
    writeFileSync(join(folder, "Live checks", ".obsidian", "app.json"), JSON.stringify({ mobileNativeInterface: false }));
    // forgetting the app's data brings back its start screen every time
    await adb.shell(`pm clear md.obsidian; appops set md.obsidian MANAGE_EXTERNAL_STORAGE allow; rm -rf '${VAULT}'`);
    await adb.call("push", join(folder, "Live checks"), "/storage/emulated/0/Documents/");
    rmSync(folder, { recursive: true, force: true });
    const page = await openApp(adb, port);
    return { page, port, adb, stop: async () => page.close() };
}

async function openApp(adb, port) {
    await adb.shell("monkey -p md.obsidian -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1");
    const deadline = Date.now() + 60_000;
    let page = null;
    while (page === null) {
        if (Date.now() > deadline) throw new Error("Obsidian did not open on the emulator within 60 seconds");
        await sleep(500);
        try {
            const pid = await adb.shell("pidof md.obsidian");
            if (!pid) continue;
            await adb.call("forward", `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`);
            const target = (await listPages(port)).find((t) => t.url.startsWith("http://localhost"));
            if (target) page = await Page.connect(target.webSocketDebuggerUrl);
        } catch {
            // the web view is not up yet
        }
    }
    page.patience = 3;
    // What Obsidian's own vault chooser and its "do you trust the author"
    // question would store. Both go in before the vault first opens: a reload
    // partway through an opening makes the phone app show a recovery screen.
    await page.until("Obsidian's start screen", () => !!window.Capacitor?.Plugins?.Preferences, [], undefined, 20_000);
    await page.eval(async (vault) => {
        localStorage.setItem("mobile-selected-vault", vault);
        localStorage.setItem(`enable-plugin-${vault}`, "true");
        await Capacitor.Plugins.Preferences.set({ key: "mobile-selected-vault", value: vault });
        setTimeout(() => location.reload(), 50);
    }, VAULT);
    await sleep(800);
    await page.until("the plugin to load", (id) => !!window.app?.workspace?.layoutReady && !!app.plugins.plugins[id], [PLUGIN_ID], undefined, 20_000).catch(async (error) => {
        throw new Error(`${error.message}; the screen says ${JSON.stringify(await page.eval(() => document.body.innerText.slice(0, 400)))}`);
    });
    await page.until("a clear window", () => !document.querySelector(".modal-container"), [], undefined, 5000);
    await page.until("Obsidian's native interface to be off", () => !document.body.classList.contains("has-native-chrome"), [], undefined, 5000);
    return page;
}
