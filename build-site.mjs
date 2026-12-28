import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { modules } from "./js/modules.mjs";

mkdirSync("_site");
for (const dir of ["updater", "js", "firmware", "images", "manuals"]) {
  cpSync(dir, "_site/" + dir, { recursive: true });
}

// Keep manuals for hardware-only products out of the USB device selector.
// Dated filenames identify archive snapshots, not firmware versions.
const products = [
  ...modules,
  { name: "4051", manual: "manuals/4051/2026-12-28.pdf" },
  { name: "MC2VQ", manual: "manuals/mc2vq/2026-12-28.pdf" },
  { name: "Passaggio", manual: "manuals/passaggio/2026-12-28.pdf" },
  { name: "T=3ˣ·2ʸ", slug: "t3x2y", manual: "manuals/t3x2y/2026-12-28.pdf" },
];

const rows = [];
products.sort((a, b) => a.name.localeCompare(b.name, "en"));
for (const { name, slug = name.toLowerCase(), releases = [], manual } of products) {
  const editions = releases.filter(r => r.manual);
  const latest = editions[0];
  const pdf = latest?.manual ?? manual;
  if (!pdf) continue;
  for (const edition of editions) {
    copyFileSync(edition.manual, "_site/" + slug + "-" + edition.version + ".pdf");
  }
  copyFileSync(pdf, "_site/manuals/" + slug + "/latest.pdf");
  copyFileSync(pdf, "_site/" + slug + ".pdf");
  const version = latest ? " <small>" + latest.version + "</small>" : "";
  rows.push(`<div class="manual"><strong>${name}</strong>${version}
    <a href="${slug}.pdf" aria-label="Download ${name} manual as PDF">Download PDF ↓</a></div>`);
  if (latest && latest !== releases[0]) {
    rows.push(`<p>This manual covers firmware ${latest.version}. Features added in ${releases[0].version} are not covered.</p>`);
  }
}
writeFileSync("_site/index.html", readFileSync("index.html", "utf8").replace("<!-- manuals -->", rows.join("\n")));
