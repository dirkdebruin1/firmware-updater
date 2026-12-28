import { recovery, loadRecoveryImage } from "./recovery-release.mjs";

import { modules, usbFilters, compareFirmware, releaseLabel, manualFor } from "./modules.mjs";
import { imageCapacity, parseUpdate, versionName } from "./image.mjs";
import { compatibilityMessage, usbBlockedByPolicy, usbHelp } from "./help.mjs";
import {
  connect,
  ModuleMismatchError,
  UnidentifiedFirmwareError,
  BlankApplicationError,
  UsbAccessError,
} from "./dfu.mjs";

import { traced } from "./trace.mjs";
import { journal, previousLog } from "./journal.mjs?v=2";
import { offerLog } from "./share.mjs";

const get = (selector) => document.querySelector(selector);
const menu = get("#module"),
  firmware = get("#firmware");
const file = get("input[type=file]"),
  button = get("#program");
const link = get("#connect"),
  installed = get("#current-version");
const bar = get("progress"),
  help = get("#usb-help");
const connectionStatus = get("#connect-status"),
  installStatus = get("#install-status");
let target, image, device, session, verifyOnly, retriedTransfer;
const blankRecovery = get("#blank-recovery");
let record,
  programming = false,
  retry = false,
  recovering = false,
  originalSerial;
const confirmation = get("#confirm-model"),
  restore = get("#restore");
if (recovery) restore.textContent = "Restore DARP " + recovery.version;
const supportText = get("#report p").innerHTML;
function recovered() {
  record.log("Recovery successful");
  record.saveLog();
  get("#previous").hidden = true;
  get("#again").before(get("#report"));
  get("#report p").textContent =
    "Recovery worked. Could you send the full log to Trilling? It helps us investigate the original problem. Sharing is optional.";
  offerLog(get("#report"), record.text(), "Trilling-" + target.name + "-recovered.txt");
}
function retryOnce(error, message) {
  if (retry || recovering) {
    stopForSupport(error, "Recovery stopped. The firmware could not be verified.");
    return;
  }
  record.failure(error);
  retry = true;
  get("#previous").hidden = true;
  show(connectionStatus, message + " Reconnect the same module for a fresh check.", true);
}
function showPrevious() {
  const previous = previousLog();
  if (previous) offerLog(get("#previous"), previous, "Trilling-previous.txt");
}
showPrevious();
function stopForSupport(error, message) {
  record ??= journal(target.name, navigator.userAgent);
  record.failure(error);
  get("#report p").innerHTML = supportText;
  show(connectionStatus, message, true);
  help.hidden = blankRecovery.hidden = get("#previous").hidden = true;
  offerLog(get("#report"), record.text(), "Trilling-" + target.name + ".txt");
  get("#report").scrollIntoView({ block: "nearest" });
}
window.addEventListener("beforeunload", (event) => {
  if (programming) {
    event.preventDefault();
    event.returnValue = true;
  }
});
function showMismatch(error) {
  if (error instanceof BlankApplicationError) {
    record.log("Two blank reads. DARP confirmation required");
    recovering = true;
    confirmation.value = "";
    restore.disabled = true;
    blankRecovery.hidden = false;
    get("#previous").hidden = true;
    show(
      connectionStatus,
      record.history() + "Two checks found no firmware. USB cannot identify a blank module.",
    );
  } else if (error instanceof UnidentifiedFirmwareError) {
    if (retry || recovering)
      stopForSupport(
        error,
        "The firmware still cannot be identified. No further changes were made.",
      );
    else retryOnce(error, "The updater could not identify the firmware.");
  } else {
    show(connectionStatus, error.message, true);
  }
}
function refreshComparison() {
  const latest = target?.releases?.[0];
  get("#available-row").hidden = !latest;
  get("#available").textContent = latest?.version ?? "";
  const selected = session && image ? versionName(target, image.app) : null;
  const comparison = selected
    ? compareFirmware(target.releases ?? [], session.installed, selected)
    : null;
  get("#comparison").textContent = comparison?.message ?? "";
  get("#downgrade").hidden = !comparison?.downgrade;
  if (comparison?.downgrade) button.setAttribute("aria-describedby", "downgrade");
  else button.removeAttribute("aria-describedby");
  verifyOnly = Boolean(
    !session?.resume &&
      selected &&
      selected === session.installed &&
      target.releases?.some((r) => r.version === selected),
  );
  button.textContent = session?.resume
    ? "Resume installation"
    : verifyOnly
      ? "Verify and restart"
      : "Install firmware";
}
function busy(value) {
  file.disabled = firmware.disabled = link.disabled = value || !target;
  if (session?.resume) firmware.disabled = file.disabled = true;
  const connected = Boolean(session);
  const stopped = !get("#report").hidden;
  const awaitingConfirmation = !blankRecovery.hidden;
  link.hidden = stopped || awaitingConfirmation;
  get("#instructions").hidden = !target || stopped || awaitingConfirmation;
  get("#install-step").hidden = !target || stopped || awaitingConfirmation || retry;
  get("#connect-badge").hidden = stopped || awaitingConfirmation;
  menu.disabled = value || connected || retry || awaitingConfirmation;
  button.disabled = value || !image || !connected;
  link.textContent = connected ? "Disconnect" : retry ? "Reconnect and check" : "Connect";
  get("#retry-unplug").hidden = !retry;
  get("#connect-action").textContent = link.textContent;
  get("#setup").hidden = connected || stopped || awaitingConfirmation;
  get("#installed").hidden = !connected;
  refreshComparison();
  get("#connect-step").classList.toggle("complete", connected);
  get("#install-step").classList.toggle("pending", !connected);
  get("#connect-badge").textContent = connected ? "✓" : "1";
  const heading = get("#connect-heading");
  if (stopped) heading.textContent = target.name + " update stopped";
  else if (awaitingConfirmation) heading.textContent = "DARP recovery";
  else if (retry) heading.textContent = target.name + " update interrupted";
  else if (connected) heading.textContent = target.name + " connected";
  else heading.textContent = "Connect your module";
}
function show(output, message, error = false) {
  output.classList.toggle("error", error);
  output.textContent = message;
}
for (const module of modules) menu.add(new Option(module.name, module.name));
function reset() {
  get("#report").hidden = true;
  record = originalSerial = null;
  retry = recovering = false;
  blankRecovery.hidden = true;
  target = modules.find((module) => module.name === menu.value);
  show(connectionStatus, "");
  help.hidden = true;
  firmware.replaceChildren();
  if (!target) {
    image = null;
    file.value = "";
    bar.hidden = true;
    show(installStatus, "");
    busy(false);
    return;
  }
  get("#model").textContent = target.name;
  get("#hold").textContent = target.instructions.hold;
  get("#cable").textContent = target.instructions.cable;
  get("#release").textContent = target.instructions.release;
  get("#usb-name").textContent = target.product;
  for (const release of target.releases ?? []) {
    firmware.add(new Option(releaseLabel(target.name, release), release.file));
  }
  if (target.protocol !== "stm32f411-rom")
    firmware.add(new Option(`Upload ${target.name} firmware (.hex)…`, ""));
  firmware.selectedIndex = 0;
  return changeSource();
}
function changeSource() {
  const release = target.releases?.find((r) => r.file === firmware.value);
  const notes = release?.notes ?? [];
  const { pdf, version, notice } = manualFor(target, release);
  get("#manual").hidden = !pdf;
  if (pdf) {
    const manual = get("#manual a");
    manual.href = pdf;
    manual.textContent = `View ${target.name} manual (PDF)${version ? " · " + version : ""}`;
    const message = get("#manual span");
    message.textContent = notice;
    message.hidden = !notice;
  }
  get("#notes").hidden = !notes.length;
  get("#changes").replaceChildren(
    ...notes.map((note) => {
      const item = document.createElement("li");
      item.textContent = note;
      return item;
    }),
  );
  file.value = "";
  file.hidden = Boolean(firmware.value);
  return loadImage();
}
async function loadImage() {
  image = null;
  bar.hidden = true;
  busy(true);
  try {
    let source = file.files[0];
    if (firmware.value) {
      show(installStatus, "Loading firmware…");
      const response = await fetch(firmware.value);
      if (!response.ok)
        throw Error("Could not load the bundled firmware. Reload or choose a file.");
      source = await response.blob();
    }
    if (!source) return show(installStatus, "Choose a trusted update file.");
    if (source.size > 16 * imageCapacity(target)) throw Error("File too large.");
    image = parseUpdate(await source.text(), target);
    if (
      firmware.value &&
      versionName(target, image.app) !== target.releases[firmware.selectedIndex].version
    )
      throw Error("The firmware file does not match the selected release.");
    show(installStatus, "");
  } catch (error) {
    image = null;
    show(installStatus, error.message, true);
    record ??= journal(target.name, navigator.userAgent);
    record.failure(error);
    showPrevious();
  } finally {
    busy(false);
  }
}
menu.onchange = reset;
firmware.onchange = changeSource;
file.onchange = loadImage;
const embedded = document.documentElement.classList.contains("framed");
if (embedded && new URLSearchParams(location.search).has("embed")) {
  const card = get("main");
  card.classList.add("embedded");
  // Report only the card height. The viewport can be taller when a panel closes.
  new ResizeObserver(() => {
    const height = Math.ceil(card.getBoundingClientRect().height);
    window.parent.postMessage({ type: "trilling-updater-height", height }, "*");
  }).observe(card, { box: "border-box" });
}
const policy = document.permissionsPolicy ?? document.featurePolicy;
const warning = compatibilityMessage(navigator, window.isSecureContext, embedded, policy);
if (warning) {
  show(get("#compatibility"), warning, true);
  if (embedded && window.isSecureContext && usbBlockedByPolicy(navigator, policy)) {
    const standalone = get("#standalone");
    standalone.href = location.href;
    standalone.hidden = false;
  }
} else {
  get("#compatibility").hidden = true;
  get("#controls").hidden = false;
  menu.value = "";
  reset();
}
async function disconnect() {
  const current = device;
  device = session = null;
  installed.textContent = "";
  if (current?.opened) await current.close().catch(() => {});
}

navigator.usb?.addEventListener("disconnect", (event) => {
  if (event.device !== device) return;
  if (!blankRecovery.hidden && !programming) {
    stopForSupport(
      Error("USB disconnected before confirmation"),
      "DARP disconnected before recovery could start.",
    );
    disconnect();
    busy(false);
    return;
  }
  if (!session) return;
  record.log("USB disconnected");
  if (programming) return;
  disconnect();
  retryOnce(Error("Unexpected USB disconnect"), "USB disconnected.");
  busy(link.disabled);
});

link.onclick = async () => {
  blankRecovery.hidden = true;
  busy(true);
  bar.hidden = help.hidden = true;
  show(connectionStatus, "");
  if (image) show(installStatus, "");
  try {
    if (session) {
      await disconnect();
      return show(connectionStatus, "Disconnected.");
    }
    get("#report").hidden = true;
    if (retry) record.log("Recovery reconnect");
    else {
      recovering = false;
      originalSerial = null;
      record = journal(target.name, navigator.userAgent);
    }
    record.log("Requesting USB device · selected " + (firmware.value || "local file"));
    device = await navigator.usb.requestDevice({ filters: usbFilters });
    show(connectionStatus, "Checking the module and reading firmware…");
    if (retry && originalSerial && device.serialNumber !== originalSerial)
      throw Error("Different USB device selected");
    originalSerial = device.serialNumber;
    await record.lookup(originalSerial);
    session = await connect(traced(device, record.log, target.pageSize ?? 2048), target, modules, {
      store: target.name === "DARP" ? localStorage : undefined,
      log: record.log,
      onRetry: () => {
        retriedTransfer = true;
      },
    });
    if (session.resume && firmware.value !== session.resume.file) {
      firmware.value = session.resume.file;
      await changeSource();
      if (!image) throw Error("Could not load the interrupted release.");
    }
    record.identified(session.installed);
    installed.textContent = session.installed;
    const needsRepair =
      target.manifest &&
      ["No firmware record", "Invalid firmware record", "Firmware checksum failed"].includes(
        session.installed,
      );
    recovering = Boolean(session.resume) || retry || needsRepair || record.pending();
    retry = false;
    show(
      connectionStatus,
      session.resume
        ? "Interrupted DARP installation found. Resume " + session.resume.version + " below."
        : needsRepair
          ? record.history() +
            target.name +
            " needs recovery. Select the latest firmware below and click Install firmware."
          : "",
    );
  } catch (error) {
    if (error instanceof BlankApplicationError) {
      showMismatch(error);
      // Release the interface but keep the exact handle for recovery.
      if (device.opened) await device.close().catch(() => {});
      return;
    }
    if (retry && (device || error.name !== "NotFoundError")) {
      stopForSupport(error, "The same module could not be verified. No further changes were made.");
    } else if (error instanceof ModuleMismatchError) {
      showMismatch(error);
    } else if (!device || error instanceof UsbAccessError) {
      const cancelled = !device && error.name === "NotFoundError";
      const blocked = !device && ["SecurityError", "NotAllowedError"].includes(error.name);
      show(
        connectionStatus,
        cancelled
          ? "No device selected."
          : blocked
            ? "Check USB permissions in your browser’s site settings and try again."
            : error.message,
        !cancelled,
      );
      if (!cancelled) {
        record.failure(error);
        retry = true;
      }
      get("#help").textContent = usbHelp(target);
      help.hidden = false;
      help.open = !cancelled;
    } else {
      retryOnce(error, "The connection failed.");
    }
    await disconnect();
  } finally {
    busy(false);
  }
};

confirmation.oninput = () => {
  restore.disabled = confirmation.value !== "DARP";
};
restore.onclick = async () => {
  if (!device || programming || blankRecovery.hidden || confirmation.value !== "DARP") return;
  programming = true;
  restore.disabled = confirmation.disabled = true;
  blankRecovery.hidden = true;
  try {
    if (!recovery) throw Error("DARP recovery unavailable.");
    record.log("DARP recovery confirmed");
    show(connectionStatus, "Checking DARP " + recovery.version + "…");
    const { prepare } = await import("../darp-recovery/recover.mjs?v=2");
    const run = await prepare(
      device,
      await loadRecoveryImage(),
      (label, fraction) => {
        show(
          connectionStatus,
          label + " · " + Math.floor(100 * fraction) + "% · Keep USB connected.",
        );
      },
      record.log,
    );
    record.begin("Blank application", recovery.version);
    await run("DARP");
    record.complete(recovery.version);
    get("#outcome").textContent = "DARP recovered";
    get("#verified").textContent = "DARP " + recovery.version + " · Installed and verified.";
    get("#restart").textContent = "Recovery is complete. You can now reinstall DARP.";
    get("#controls").hidden = true;
    get("#finished").hidden = false;
    recovered();
    get("#result").focus();
  } catch (error) {
    stopForSupport(error, "DARP recovery stopped. The firmware could not be verified.");
  } finally {
    await disconnect();
    programming = confirmation.disabled = false;
    busy(false);
  }
};

get("#again").onclick = () => {
  get("#usb-help").before(get("#report"));
  get("#finished").hidden = true;
  get("#controls").hidden = false;
  menu.value = "";
  reset();
  menu.focus();
};

button.onclick = async () => {
  if (!session || !image) return;
  let writeStarted = false;
  retriedTransfer = false;
  programming = true;
  get("#report").hidden = true;
  const requested = versionName(target, image.app);
  record.log((verifyOnly ? "Verify " : "Install ") + requested);
  let lastPhase;
  busy(true);
  try {
    const { updated, restartAccepted } = await session.program(
      image,
      (phase, done, total) => {
        if (phase !== lastPhase) {
          record.log(phase);
          lastPhase = phase;
        }
        bar.hidden = false;
        bar.max = total;
        bar.value = done;
        show(
          installStatus,
          phase + " · " + Math.floor((done * 100) / total) + "% — Keep USB connected.",
        );
      },
      {
        verifyOnly,
        onWriteStart: () => {
          record.begin(session.installed, requested);
          writeStarted = true;
        },
      },
    );
    record.complete(requested);
    record.log("Restart accepted: " + restartAccepted);
    await disconnect();
    get("#outcome").textContent = updated ? "Update complete" : "Already installed";
    get("#verified").textContent =
      target.name +
      " · " +
      versionName(target, image.app) +
      (updated ? " — Installed and verified." : " — Verified. No changes needed.");
    get("#restart").textContent = restartAccepted
      ? target.name + " is starting in normal mode."
      : "Automatic restart was not confirmed. The firmware was verified. Follow the steps below to restart.";
    get("#controls").hidden = true;
    get("#finished").hidden = false;
    get("#result").focus();
    if (recovering || retriedTransfer) recovered();
    else if (!restartAccepted) {
      record.failure(Error("Firmware verified, automatic restart unconfirmed"));
      showPrevious();
    }
  } catch (error) {
    bar.hidden = true;
    show(installStatus, "");
    if (writeStarted) {
      retryOnce(error, "The installation was interrupted.");
    } else if (error instanceof BlankApplicationError) {
      session = null;
      if (device.opened) await device.close().catch(() => {});
      showMismatch(error);
      return;
    } else if (error instanceof ModuleMismatchError) {
      showMismatch(error);
    } else {
      retryOnce(error, "The update stopped before any firmware was erased or written.");
    }
    await disconnect();
  } finally {
    programming = false;
    busy(false);
  }
};
