// The live checks: what used to be the manual sheets, done by a script in a
// real Obsidian with real key presses and clicks (Jason, 2026-12-18). Run on a
// Linux machine that has Obsidian and Xvfb:
//
//   npm run build && npm run test:live
//   npm run test:live -- --filter "popup"     only checks whose name holds the text
//   npm run test:live -- --jobs 2             fewer copies of Obsidian at once
//   npm run test:live -- --out <folder>       where the report goes
//   npm run test:live -- --phone              the phone checks, on an Android
//                                             emulator (phone-app.mjs)
//
// It starts several throwaway copies of Obsidian, shares the checks out
// between them, and writes report.html: every check's outcome, and the
// pictures a person should look through.

import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { Driver, sleep } from "./driver.mjs";
import { startObsidian, stopAll } from "./obsidian-app.mjs";
import { startPhone, stopAllPhones } from "./phone-app.mjs";
import { Phone } from "./phone.mjs";
import { writeReport } from "./report.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const flag = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at === -1 ? fallback : process.argv[at + 1];
};
const filter = flag("filter", "").toLowerCase();
const onPhone = process.argv.includes("--phone");
const jobs = Number(flag("jobs", onPhone ? "1" : "6"));
const out = resolve(flag("out", join(here, "..", "..", "reports", onPhone ? "live-checks-phone" : "live-checks")));
const pluginFiles = resolve(here, "..", "..");

const checks = [];
for (const file of readdirSync(join(here, "checks")).filter((name) => name.endsWith(".mjs")).sort()) {
    const module = await import(`./checks/${file}`);
    if ((module.phone ?? false) !== onPhone) continue;
    for (const check of module.checks) {
        const name = `${module.theme}: ${check.name}`;
        if (name.toLowerCase().includes(filter)) checks.push({ ...check, theme: module.theme, name });
    }
}
if (checks.length === 0) {
    console.error(`no check's name holds "${filter}"`);
    process.exit(2);
}

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
        stopping = true;
        void Promise.all([stopAll(), stopAllPhones()]).finally(() => process.exit(130));
    });
}

const start = onPhone ? startPhone : startObsidian;
const Person = onPhone ? Phone : Driver;
const longest = onPhone ? 150 : 60;
const queue = [...checks];
const results = new Map();
const started = Date.now();

/** A fresh copy, ready for a check. A phone that has just booted can hang the app, so a start gets three tries. */
async function open(slot) {
    for (let tries = 1; ; tries++) {
        let instance = null;
        try {
            instance = await start({ pluginFiles, slot });
            const driver = new Person(instance);
            await driver.start();
            return { instance, driver };
        } catch (error) {
            await instance?.stop();
            if (tries === 3 || stopping) throw error;
            console.log(`  (start ${tries} failed, trying again: ${error.message.split("\n")[0]})`);
            await sleep(3000);
        }
    }
}

async function worker(slot) {
    let { instance, driver } = await open(slot);
    try {
        for (let check = queue.shift(); check; check = queue.shift()) {
            const began = Date.now();
            let problem = null;
            try {
                await driver.reset(check.settings);
                await Promise.race([
                    check.run(driver),
                    new Promise((_, reject) => setTimeout(() => reject(new Error(`the check took over ${longest} seconds`)), longest * 1000).unref()),
                ]);
            } catch (error) {
                problem = error.message;
                try {
                    const focus = await driver.main.eval(() => `${document.activeElement?.tagName}.${document.activeElement?.className}; window has the keyboard: ${document.hasFocus()}; dialogs: ${document.querySelectorAll(".modal-container").length}; toasts: ${JSON.stringify(window.__live.notices)}; note: ${JSON.stringify(window.__live.view()?.editor?.getValue().slice(0, 300))}`);
                    problem += `\n(the keyboard was on ${focus})`;
                } catch {
                    // the app itself is gone
                }
                try {
                    await driver.shot("When it failed", { page: driver.main });
                } catch {
                    // the app itself is gone; the message says enough
                }
            }
            results.set(check, { problem, shots: driver.shots, measures: driver.measures, seconds: (Date.now() - began) / 1000 });
            console.log(`  ${problem === null ? "PASS" : "FAIL"}  ${check.name}${onPhone ? ` [${Math.round((Date.now() - began) / 1000)} s]` : ""}${driver.measures.length ? `  (${driver.measures.join(", ")})` : ""}${problem === null ? "" : `\n        ${problem.replaceAll("\n", "\n        ")}`}`);
            if (problem !== null) {
                // a failed check may leave the app in any state, so the next
                // one gets a fresh copy
                await instance.stop();
                ({ instance, driver } = await open(slot));
            }
        }
    } finally {
        await instance.stop();
    }
}

try {
    await Promise.all(Array.from({ length: Math.min(jobs, checks.length) }, (_, slot) => worker(slot)));
} catch (error) {
    // one copy would not start: nothing may be left running behind it
    await Promise.all([stopAll(), stopAllPhones()]);
    console.error(`the run ended early: ${error.message}`);
    process.exit(1);
}
await stopAllPhones();
const failed = checks.filter((check) => results.get(check)?.problem !== null);
mkdirSync(out, { recursive: true });
writeReport(join(out, "report.html"), checks.map((check) => ({ ...check, ...results.get(check) })));
rmSync(join(out, "pictures"), { recursive: true, force: true });
mkdirSync(join(out, "pictures"));
for (const check of checks) {
    results.get(check)?.shots.forEach((shot, i) => {
        const name = `${check.name.replace(/[^a-z0-9]+/gi, "-").slice(0, 70)}-${i + 1}.png`;
        writeFileSync(join(out, "pictures", name), Buffer.from(shot.png, "base64"));
    });
}
writeFileSync(join(out, "failures.json"), JSON.stringify(failed.map((check) => ({ name: check.name, problem: results.get(check)?.problem })), null, 2));
console.log(`\n${checks.length - failed.length} of ${checks.length} live checks passed in ${Math.round((Date.now() - started) / 1000)} seconds; report: ${join(out, "report.html")}`);
process.exit(failed.length === 0 ? 0 : 1);
