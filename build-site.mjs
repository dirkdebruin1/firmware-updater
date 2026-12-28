import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { modules } from "./js/modules.mjs";

mkdirSync("_site");
for (const dir of ["updater", "js", "firmware", "images", "manuals"]) {
  cpSync(dir, "_site/" + dir, { recursive: true });
}

const rows = [];
for (const { name, releases } of modules) {
  const editions = releases.filter(r => r.manual);
  if (!editions.length) continue;
  const slug = name.toLowerCase();
  const latest = editions[0];
  for (const { version, manual } of editions) {
    copyFileSync(manual, "_site/" + slug + "-" + version + ".pdf");
  }
  copyFileSync(latest.manual, "_site/manuals/" + slug + "/latest.pdf");
  copyFileSync(latest.manual, "_site/" + slug + ".pdf");
  rows.push(`<div class="manual"><strong>${name}</strong> <small>${latest.version}</small>
    <a href="${slug}.pdf" aria-label="Download ${name} ${latest.version} manual as PDF">Download PDF ↓</a></div>`);
  if (latest !== releases[0]) {
    rows.push(`<p>This manual covers firmware ${latest.version}. Features added in ${releases[0].version} are not covered.</p>`);
  }
}
writeFileSync("_site/index.html", readFileSync("index.html", "utf8").replace("<!-- manuals -->", rows.join("\n")));
