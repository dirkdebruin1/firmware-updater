import { recovery, loadRecoveryImage } from "../js/recovery-release.mjs";
import { prepare } from "./recover.mjs?v=2";

const el = (id) => document.getElementById(id);
for (const label of document.querySelectorAll("[data-version]"))
  label.textContent = recovery?.version ?? "";
const bar = document.querySelector("progress");
const key = "trilling.darp.recovery.1";
let lines = "",
  previous = "",
  selected,
  restore,
  busy = false,
  writing = false;
function download(id, text) {
  const link = el(id);
  if (link.href) URL.revokeObjectURL(link.href);
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  link.hidden = false;
}
function storageWarning() {
  el("privacy").textContent =
    "Browser storage unavailable. Download this log before closing or reloading. Nothing is uploaded.";
}
try {
  previous = localStorage.getItem(key) || "";
  if (previous) download("old", previous);
} catch {
  storageWarning();
}
el("save").onclick = () => download("save", lines);
function log(message) {
  if (el("save").hidden) download("save", "");
  lines += new Date().toISOString() + " " + message + "\n";
  try {
    localStorage.setItem(key, lines);
  } catch {
    storageWarning();
  }
}
function status(text, error = false) {
  el("status").className = error ? "error" : "";
  el("status").textContent = text;
}
function progress(label, fraction) {
  status(label + " · " + Math.floor(100 * fraction) + "% · Keep USB connected.");
  bar.hidden = false;
  bar.value = fraction;
}
function finish() {
  selected = null;
  busy = false;
  bar.hidden = el("confirm").hidden = true;
  el("save").textContent = "Download log";
}
function fail(error) {
  log("STOP " + error.name + " " + error.message);
  status(
    (writing ? "Recovery stopped. " : "No firmware written. ") +
      error.message +
      " Download the log and send it to Trilling before trying again.",
    true,
  );
  finish();
}
window.addEventListener("beforeunload", (event) => {
  if (busy) {
    event.preventDefault();
    event.returnValue = true;
  }
});
window.addEventListener("pagehide", () => {
  if (selected) log("Page closed before completion");
});
if (!recovery) {
  status("The approved recovery file is unavailable. Contact Trilling.", true);
} else if (window.top !== window || !navigator.usb || !crypto.subtle) {
  status("Open this page directly in Chrome or Edge on a computer.", true);
} else {
  navigator.usb.addEventListener("disconnect", (event) => {
    if (event.device !== selected) return;
    log("USB disconnected");
    if (!busy) fail(Error("Module disconnected."));
  });
  status("");
  el("run").disabled = false;
}
el("run").onclick = async () => {
  el("run").disabled = true;
  try {
    selected = await navigator.usb.requestDevice({
      filters: [{ vendorId: 0x0483, productId: 0xdf11 }],
    });
    busy = true;
    log("DARP recovery 1 · " + recovery.version + " · " + navigator.userAgent);
    el("setup").hidden = true;
    status("Checking the firmware file…");
    restore = await prepare(selected, await loadRecoveryImage(), progress, log);
    log("Blank check passed. Waiting for confirmation");
    busy = false;
    bar.hidden = true;
    status("Both reads confirmed a blank application area.");
    el("confirm").hidden = false;
    el("name").value = "";
    el("name").focus();
  } catch (error) {
    if (!selected && error.name === "NotFoundError") {
      el("run").disabled = false;
      status("No module selected.");
    } else fail(error);
  }
};
el("name").oninput = () => {
  el("restore").disabled = el("name").value !== "DARP";
};
el("restore").onclick = async () => {
  if (!selected || busy || el("name").value !== "DARP") return;
  busy = writing = true;
  el("confirm").hidden = true;
  log("DARP confirmed");
  try {
    await restore(el("name").value);
    log("Complete installation verified twice");
    status(
      "DARP " +
        recovery.version +
        " verified. Unplug USB, then reconnect USB without holding BOOT0. Check that the display starts. Unplug USB before reconnecting rack power with the rack switched off.",
    );
    finish();
  } catch (error) {
    fail(error);
  }
};
