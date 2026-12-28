import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { modules, manualFor } from "./js/modules.mjs";

mkdirSync("_site");
for (const dir of [
  "updater",
  "darp-check",
  "darp-recovery",
  "js",
  "firmware",
  "images",
  "manuals",
]) {
  cpSync(dir, "_site/" + dir, { recursive: true });
}

// Give support a fresh URL for the page and its relative recovery scripts.
cpSync("darp-recovery", "_site/darp-recovery-v4", { recursive: true });

// Keep manuals for hardware-only products out of the USB device selector.
// Dated filenames identify archive snapshots, not firmware versions.
const products = [
  ...modules,
  { name: "4051", manual: "manuals/4051/Trilling 4051 Manual 2026-12-28.pdf" },
  { name: "MC2VQ", manual: "manuals/mc2vq/Trilling MC2VQ Manual 2026-12-28.pdf" },
  { name: "Passaggio", manual: "manuals/passaggio/Trilling Passaggio Manual 2026-12-28.pdf" },
  {
    name: "T=3ˣ·2ʸ",
    slug: "t3x2y",
    filename: "T3x2y",
    manual: "manuals/t3x2y/Trilling T3x2y Manual 2026-12-28.pdf",
  },
];

// Keep the original archive URLs valid even after newer editions appear.
const previousURLs = {
  "darp-Build 69fefc7.pdf": "manuals/darp/Trilling DARP Manual 2026-12-28.pdf",
  "manuals/4051/2026-12-28.pdf": "manuals/4051/Trilling 4051 Manual 2026-12-28.pdf",
  "manuals/darp/2026-12-28.pdf": "manuals/darp/Trilling DARP Manual 2026-12-28.pdf",
  "manuals/mc2vq/2026-12-28.pdf": "manuals/mc2vq/Trilling MC2VQ Manual 2026-12-28.pdf",
  "manuals/passaggio/2026-12-28.pdf": "manuals/passaggio/Trilling Passaggio Manual 2026-12-28.pdf",
  "manuals/resolve/Resolve-v0.1.1.pdf": "manuals/resolve/Trilling Resolve Manual v0.1.1.pdf",
  "manuals/t3x2y/2026-12-28.pdf": "manuals/t3x2y/Trilling T3x2y Manual 2026-12-28.pdf",
};
for (const [url, source] of Object.entries(previousURLs)) {
  copyFileSync(source, "_site/" + url);
}

const rows = [];
products.sort((a, b) => a.name.localeCompare(b.name, "en"));
for (const {
  name,
  slug = name.toLowerCase(),
  filename = name,
  releases = [],
  manual,
} of products) {
  const editions = releases.filter((r) => r.manual);
  const { pdf, version, notice } = manualFor({ releases, manual }, releases[0]);
  if (!pdf) continue;
  for (const edition of editions) {
    copyFileSync(edition.manual, "_site/" + slug + "-" + edition.version + ".pdf");
  }
  copyFileSync(pdf, "_site/manuals/" + slug + "/latest.pdf");
  copyFileSync(pdf, "_site/" + slug + ".pdf");
  const download = `Trilling ${filename} Manual.pdf`;
  copyFileSync(pdf, "_site/" + download);
  const label = version ? " <small>" + version + "</small>" : "";
  rows.push(`<div class="manual"><strong>${name}</strong>${label}
    <a href="${encodeURIComponent(download)}" target="_blank" rel="noopener" aria-label="View ${name} manual as PDF in a new tab">View PDF ↗</a></div>`);
  if (notice) rows.push(`<p>${notice}</p>`);
}
writeFileSync(
  "_site/index.html",
  readFileSync("index.html", "utf8").replace("<!-- manuals -->", rows.join("\n")),
);
