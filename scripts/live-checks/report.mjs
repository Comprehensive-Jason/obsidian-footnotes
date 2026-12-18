// The page a person looks through after a run: failures first, then every
// picture with what to look for, then the plain list of what passed.

import { writeFileSync } from "node:fs";

const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const picture = (shot) => `<figure><img src="data:image/png;base64,${shot.png}" alt="${escape(shot.caption)}"><figcaption>${escape(shot.caption)}</figcaption></figure>`;

export function writeReport(path, results) {
    const failed = results.filter((result) => result.problem !== null);
    const toLookAt = results.filter((result) => result.problem === null && result.shots.length > 0);
    const section = (result) => `<section><h3>${escape(result.name)}</h3>${result.problem === null || result.problem === undefined ? "" : `<pre>${escape(result.problem)}</pre>`}${result.shots.map(picture).join("")}</section>`;
    writeFileSync(path, `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Footnote live checks</title>
<style>
body { font: 16px/1.5 system-ui, sans-serif; max-width: 60rem; margin: 2rem auto; padding: 0 1rem; color: #222; background: #fff; }
figure { margin: 1rem 0; } img { max-width: 100%; border: 1px solid #bbb; border-radius: 6px; } figcaption { color: #555; }
pre { background: #fbeaea; padding: .75rem; white-space: pre-wrap; border-radius: 6px; } section { border-top: 1px solid #ddd; padding: .5rem 0; }
@media (prefers-color-scheme: dark) { body { color: #ddd; background: #1c1c1c; } figcaption { color: #aaa; } pre { background: #4a2525; } section { border-color: #444; } }
</style>
<h1>Footnote live checks</h1>
<p>${results.length - failed.length} of ${results.length} passed.</p>
${failed.length ? `<h2>Failed (${failed.length})</h2>${failed.map(section).join("")}` : ""}
${toLookAt.length ? `<h2>Please look at these (${toLookAt.length})</h2>${toLookAt.map(section).join("")}` : ""}
<h2>Passed</h2>
<ul>${results.filter((result) => result.problem === null).map((result) => `<li>${escape(result.name)}${result.measures.length ? ` <small>(${escape(result.measures.join(", "))})</small>` : ""}</li>`).join("")}</ul>
</html>
`);
}
