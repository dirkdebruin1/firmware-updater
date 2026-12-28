import { traced } from "../js/trace.mjs";
import { withF411, readTwice, report, sha256 } from "../darp-check/check.mjs?recovery=1";
import { darp, recovery } from "../js/recovery-release.mjs";
import { parseUpdate } from "../js/image.mjs";

const readSize = 2048;
const writeSizes = [512, 256, 128];
const alignment = writeSizes.at(-1);
const settleMs = 5;
const size = 128 * 1024;

async function compare(device, iface, expected, progress, log, phase) {
  const { first, second, initial } = await readTwice(device, iface, progress);
  // Summarize only the scans already required by recovery, even when blocked.
  const summary = await report(first, second);
  log(phase + " · initial DFU state " + initial + "\n" + summary);
  if (first.length !== size || second.length !== size || first.some((b, i) => b !== second[i]))
    throw Error("USB reads disagree.");

  if (expected) {
    const mismatch = first.findIndex((b, i) => b !== expected[i]);
    if (mismatch >= 0)
      throw Error(
        "Firmware verification failed at 0x" + (0x08000000 + mismatch).toString(16) + ".",
      );
  }
  return first;
}

// All recovery versions write backwards. Only accept an erased prefix followed
// by an exact suffix of the pinned image, with erased padding to the sector end.
function resumeOffset(flash, app) {
  const first = flash.findIndex((b) => b !== 255);
  if (first < 0) return app.length;
  const offset = first - (first % alignment);
  if (
    offset < alignment ||
    offset >= app.length ||
    flash.subarray(offset).some((b, i) => b !== (app[offset + i] ?? 255))
  )
    throw Error("Flash is not blank and does not match an interrupted recovery. Recovery is blocked.");
  return offset;
}

// End is exclusive. A resumed range can end between two larger block boundaries.
function nextOffset(end, limit) {
  return Math.floor((end - 1) / limit) * limit;
}

function address(offset) {
  return "0x" + (darp.app + offset).toString(16).padStart(8, "0");
}

class TransferError extends Error {}

// No erase, reset, option bytes or caller-supplied addresses.
function writer(device, iface) {
  const setup = (request, value = 0) => ({
    requestType: "class",
    recipient: "interface",
    index: iface.interfaceNumber,
    request,
    value,
  });
  async function send(request, value, data) {
    const result = await device.controlTransferOut(setup(request, value), data);
    if (result.status !== "ok" || result.bytesWritten !== data.length)
      throw new TransferError("Incomplete USB transfer.");
  }
  async function download(value, bytes) {
    await send(1, value, bytes);
    for (let attempt = 0; attempt < 20; attempt++) {
      const { status, data } = await device.controlTransferIn(setup(3), 6);
      if (status !== "ok" || data?.byteLength !== 6) throw new TransferError("Incomplete bootloader status.");
      const [error, lo, mid, hi, state] = new Uint8Array(data.buffer, data.byteOffset, 6);
      if (error) throw Error("Bootloader error " + error);
      if (state === 5) return;
      const delay = lo + 256 * mid + 65536 * hi;
      if (![3, 4].includes(state) || delay > 5000) break;
      await new Promise((resolve) => setTimeout(resolve, Math.max(delay, 1)));
    }
    throw Error("Bootloader did not become ready.");
  }
  return {
    async write(offset, bytes) {
      const pointer = Uint8Array.of(0x21, 0, 0, 0, 0);
      new DataView(pointer.buffer).setUint32(1, darp.app + offset, true);
      await download(0, pointer);
      await download(2, bytes);
    },
    abort: () => send(6, 0, new Uint8Array()),
  };
}

// The main updater and cached pages expect a callable for blank boards only.
export async function prepare(raw, hex, progress, log) {
  const plan = await prepareRecovery(raw, hex, progress, log);
  if (plan.resumed) throw Error("The application area is not blank. Recovery is blocked.");
  return plan.restore;
}

export async function prepareRecovery(raw, hex, progress = () => {}, log = () => {}) {
  const device = traced(raw, log);
  const { app } = parseUpdate(hex, darp);
  if (!recovery || app.length !== recovery.bytes || (await sha256(app)) !== recovery.sha256)
    throw Error("DARP recovery file check failed.");
  log("Verified DARP " + recovery.version + " SHA-256 " + recovery.sha256);
  const scan = (label) => (pass, fraction) => {
    if (fraction === readSize / size) log(label + " pass " + pass);
    progress(label, (pass - 1 + fraction) / 2);
  };
  const initial = await withF411(device, (iface) =>
    compare(device, iface, null, scan("Checking the module"), log, "Before recovery"),
  );
  const offset = resumeOffset(initial, app);
  const resumed = offset < app.length;
  log("Verified existing firmware bytes: " + Math.max(0, app.length - offset));
  log("Next write address " + address(nextOffset(offset, writeSizes[0])));
  let used = false;
  async function restore(confirmation) {
    if (used || confirmation !== "DARP") throw Error("DARP confirmation required.");
    used = true;
    await withF411(device, async (iface) => {
      await compare(device, iface, initial, scan("Rechecking the module"), log, "After confirmation");
      const usb = writer(device, iface);
      const expected = initial.slice();
      let end = offset;
      let level = 0;
      let pending = false;
      log("Write limit " + writeSizes[level] + " bytes, settling delay " + settleMs + " ms");
      progress("Writing firmware", 0);
      while (end > 0) {
        const start = nextOffset(end, writeSizes[level]);
        const bytes = app.subarray(start, end);
        if (start === 0) {
          // Reverify the entire body if fallback subdivided the startup block.
          if (pending) await usb.abort();
          const body = new Uint8Array(size).fill(255);
          body.set(app.subarray(end), end);
          await compare(device, iface, body, scan("Verifying firmware"), log, "Before startup block");
          log("Body verified. Writing startup block");
          progress("Writing startup block", 0);
        }
        try {
          await usb.write(start, bytes);
        } catch (error) {
          const transport = error instanceof TransferError ||
            ["NetworkError", "TimeoutError"].includes(error.name);
          if (!transport || !device.opened) throw error;
          log("Write interrupted at " + address(start) +
              " · " + bytes.length + " bytes · " + error.message);
          // Keep the same claimed device. readTwice refuses pending/busy DFU
          // states and never polls GETSTATUS to advance an uncertain download.
          const label = "USB transfer interrupted. Checking flash";
          progress(label, 0);
          const actual = await compare(device, iface, null, scan(label), log, "Fallback check");
          pending = false;
          // Accept only the complete pre-write or post-write image. Even a
          // valid-looking suffix is unsafe if it changed outside this attempt.
          if (actual.some((b, i) => b !== expected[i])) {
            expected.set(bytes, start);
            if (actual.some((b, i) => b !== expected[i]))
              throw Error("Unexpected flash change after USB failure. Recovery stopped.");
            log("Interrupted block verified in flash. Skipping it.");
            end = start;
            if (!end) break;
          } else {
            log("Flash unchanged. Failed block remains erased.");
          }
          if (++level >= writeSizes.length)
            throw Error("USB transfer failed at the smallest write size. Recovery stopped.");
          const message = "Resuming with " + writeSizes[level] + "-byte writes";
          log(message + " at " + address(nextOffset(end, writeSizes[level])));
          progress(message, (offset - end) / offset);
          continue;
        }
        pending = true;
        expected.set(bytes, start);
        end = start;
        await new Promise((resolve) => setTimeout(resolve, settleMs));
        const label = level ? "Writing firmware (" + writeSizes[level] + "-byte limit)" : "Writing firmware";
        progress(end ? label : "Writing startup block", (offset - end) / offset);
      }
      if (pending) await usb.abort();
      // Compare against the pinned file independently of the write history.
      const complete = new Uint8Array(size).fill(255);
      complete.set(app);
      await compare(device, iface, complete, scan("Checking the complete installation"), log, "After recovery");
    });
  }
  return { restore, resumed };
}
