import { modules } from "../js/modules.mjs";
import { checkF411Layout } from "../js/dfu.mjs?layout=1";
import { crc32 } from "../js/image.mjs";

const darp = modules.find((m) => m.name === "DARP");
const size = 128 * 1024;
const block = 2048;
const hex = (n) => "0x" + n.toString(16).padStart(8, "0").toUpperCase();
const catalog = [
  ...darp.releases,
  // Factory HEX from DARP commit f66fe6a. Recognition only, never an install option.
  {
    version: "Factory 6d76b32",
    bytes: 97640,
    sha256: "9ce60fa70bd2060328fbaf1c149454118a4142d71ab3f3e7dfbc66581e554f3b",
  },
];

export async function sha256(data) {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function report(first, second) {
  if (first.length !== size || second.length !== size) throw Error("Incomplete application read.");
  const lines = ["DARP USB check · 1", "STM32 bootloader · F411 layout"];
  const differences = first.reduce((sum, b, i) => sum + (b !== second[i]), 0);
  if (differences) {
    return [
      ...lines,
      "Reads disagree. Firmware identification is unreliable.",
      "Different bytes: " + differences,
      "First CRC32: " + hex(crc32(first)),
      "Second CRC32: " + hex(crc32(second)),
    ].join("\n");
  }
  const view = new DataView(first.buffer, first.byteOffset, size);
  const stack = view.getUint32(0, true),
    reset = view.getUint32(4, true);
  const plausible = reset & 1 && reset >= darp.app && reset < darp.appLimit;
  let match;
  for (const entry of catalog) {
    if (entry.bytes <= size && (await sha256(first.subarray(0, entry.bytes))) === entry.sha256) {
      match = entry.version;
      break;
    }
  }
  const text = new TextDecoder().decode(first);
  const markers = darp.firmwareMarkers.map((m) => text.includes(m));
  let summary = "No exact release match";
  if (match) summary = "Exact application match: " + match;
  else if (first.every((b) => b === 255)) summary = "Application area reads as erased (all FF)";
  else if (first.every((b) => b === 0)) summary = "Application area reads as all zeros";
  else if (!plausible || stack !== darp.ramEnd)
    summary = "Startup values differ from expected DARP firmware";
  else if (markers.every(Boolean)) summary = "DARP markers found, version unconfirmed";
  const bounds = [0, 16384, 32768, 49152, 65536, size];
  const sectors = bounds.slice(1).map((end, i) => {
    const bytes = first.subarray(bounds[i], end);
    return bytes.every((b) => b === 255) ? "FF" : bytes.every((b) => b === 0) ? "00" : "data";
  });
  return [
    ...lines,
    "Two identical reads · 128 KiB",
    summary,
    "Stack: " + hex(stack) + (stack === darp.ramEnd ? " (expected)" : " (unexpected)"),
    "Reset: " + hex(reset) + (plausible ? " (in range)" : " (invalid)"),
    "Sectors 0–4: " + sectors.join(" / "),
    ...darp.firmwareMarkers.map(
      (m, i) => m.replaceAll("=", "").trim() + (markers[i] ? ": found" : ": absent"),
    ),
    "CRC32 (128 KiB): " + hex(crc32(first)),
    "SHA-256 (128 KiB): " + (await sha256(first)),
  ].join("\n");
}

// Only check/clear status, abort a transfer, set the volatile read pointer to the
// application base and upload blocks. No arbitrary OUT command or payload.
export async function readTwice(device, iface, progress) {
  const setup = (request, value = 0) => ({
    requestType: "class",
    recipient: "interface",
    index: iface.interfaceNumber,
    request,
    value,
  });
  async function read(request, length, value) {
    const { status, data } = await device.controlTransferIn(setup(request, value), length);
    if (status !== "ok" || data?.byteLength !== length) throw Error("Incomplete USB response.");
    return new Uint8Array(data.buffer, data.byteOffset, length);
  }
  async function abort() {
    const result = await device.controlTransferOut(setup(6), new Uint8Array());
    if (result.status !== "ok" || result.bytesWritten !== 0)
      throw Error("Could not end the transfer.");
  }
  const [initial] = await read(5, 1);
  // STM32 AN3156: CLRSTATUS only clears the DFU error latch. Never
  // interrupt an operation in progress or poll GETSTATUS to advance it.
  if (initial === 10) {
    const result = await device.controlTransferOut(setup(4), new Uint8Array());
    if (result.status !== "ok" || result.bytesWritten !== 0)
      throw Error("Could not clear DFU error status.");
  } else if (initial === 5 || initial === 9) {
    await abort(); // Previous download/upload idle, no operation in progress.
  }
  const state = [10, 5, 9].includes(initial) ? (await read(5, 1))[0] : initial;
  if (state !== 2)
    throw Error(
      `Bootloader not idle (DFU state ${state}). Unplug USB and reconnect in update mode.`,
    );
  async function scan(pass) {
    // STM32 DfuSe SET_ADDRESS_POINTER 0x08000000, block 0.
    const pointer = Uint8Array.of(0x21, 0, 0, 0, 8);
    const result = await device.controlTransferOut(setup(1), pointer);
    if (result.status !== "ok" || result.bytesWritten !== pointer.length)
      throw Error("Could not select the read address.");
    for (let attempt = 0; ; attempt++) {
      const [error, lo, mid, hi, next] = await read(3, 6);
      if (error) throw Error("Bootloader status " + error);
      if (next === 5) break;
      const delay = lo + 256 * mid + 65536 * hi;
      if (![3, 4].includes(next) || delay > 5000 || attempt >= 19)
        throw Error("Bootloader did not become ready.");
      await new Promise((resolve) => setTimeout(resolve, Math.max(delay, 1)));
    }
    await abort();
    const flash = new Uint8Array(size);
    for (let offset = 0; offset < size; offset += block) {
      flash.set(await read(2, block, 2 + offset / block), offset);
      progress(pass, (offset + block) / size);
    }
    await abort();
    return flash;
  }
  const first = await scan(1);
  const second = await scan(2);
  return { first, second, initial };
}

export async function diagnose(device, progress = () => {}) {
  const { first, second, initial } = await withF411(device, (iface) =>
    readTwice(device, iface, progress),
  );
  return (await report(first, second)) + "\nInitial DFU state: " + initial;
}

export async function withF411(device, run) {
  if (
    device.vendorId !== darp.usb.vendorId ||
    device.productId !== darp.usb.productId ||
    device.productName?.trim().replace(/\s+/g, " ") !== darp.product
  )
    throw Error("Select the STM32 BOOTLOADER belonging to DARP.");
  try {
    await device.open();
    if (!device.configuration) await device.selectConfiguration(1);
    const iface = device.configuration.interfaces.find(
      ({ alternate: a }) =>
        a.interfaceClass === 254 && a.interfaceSubclass === 1 && a.interfaceProtocol === 2,
    );
    if (!iface) throw Error("No compatible DFU interface.");
    await device.claimInterface(iface.interfaceNumber);
    if (iface.alternate.alternateSetting !== 0)
      await device.selectAlternateInterface(iface.interfaceNumber, 0);
    await checkF411Layout(device, iface, darp);
    return await run(iface);
  } finally {
    if (device.opened) await device.close().catch(() => {});
  }
}
