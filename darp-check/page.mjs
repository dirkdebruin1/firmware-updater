import { diagnose } from "./check.mjs?v=2";
import { modules } from "../js/modules.mjs";

const darp = modules.find((m) => m.name === "DARP");
const get = (id) => document.querySelector(id);
const run = get("#run"),
  status = get("#status"),
  progress = get("progress");
const report = get("pre"),
  copy = get("#copy");
if (navigator.usb && window.isSecureContext && window.top === window) {
  run.disabled = false;
  status.textContent = "";
} else {
  status.textContent = "Open this link directly in Google Chrome or Microsoft Edge on a computer.";
}

run.onclick = async () => {
  run.disabled = true;
  status.className = "";
  status.textContent = "Select STM32 BOOTLOADER in the USB window.";
  let device;
  try {
    device = await navigator.usb.requestDevice({ filters: [darp.usb] });
    status.textContent = "Checking the USB connection…";
    progress.hidden = false;
    progress.removeAttribute("value");
    report.textContent = await diagnose(device, (pass, fraction) => {
      status.textContent = "Reading firmware · " + pass + " of 2. Keep USB connected.";
      progress.value = pass - 1 + fraction;
    });
    status.textContent = "Check complete. No firmware was written.";
    get("#setup").hidden = true;
    get("#results").hidden = false;
  } catch (error) {
    status.className = "error";
    status.textContent =
      !device && error.name === "NotFoundError"
        ? "No device selected. If the list was empty, check the USB data cable and repeat the BOOT0 steps."
        : "Check stopped. No firmware was written. " +
          error.message +
          " Send Trilling a screenshot of this message.";
    run.disabled = false;
  } finally {
    progress.hidden = true;
  }
};

copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText(report.textContent);
    copy.textContent = "Report copied";
  } catch {
    window.getSelection().selectAllChildren(report);
    status.textContent = "Use your computer’s Copy command or take a screenshot.";
  }
};
