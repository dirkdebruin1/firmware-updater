import { modules } from "./modules.mjs";

// Blank boards cannot identify the application. Pin the approved recovery
// image independently of which version is first in the release menu.
const approved = "9eaa3763f81499ac1b5d925a7b148fdd6abf8b5521af5034b1bdd8c67a63ee70";
export const darp = modules.find((model) => model.name === "DARP");
export const recovery = darp.releases.find((release) => release.sha256 === approved);

export async function loadRecoveryImage() {
  if (!recovery) throw Error("The approved DARP recovery release is unavailable.");
  const url = new URL("../" + recovery.file, import.meta.url);
  const response = await fetch(url, { redirect: "error" });
  if (!response.ok) throw Error("Recovery download failed " + response.status);
  return response.text();
}
