import { traced } from "../js/trace.mjs";
import { withF411, readTwice, sha256 } from "../darp-check/check.mjs?recovery=1";
import { darp, recovery } from "../js/recovery-release.mjs";
import { parseUpdate } from "../js/image.mjs";

const block = 2048;
const size = 128 * 1024;

async function compare(device, iface, expected, progress) {
  const { first, second } = await readTwice(device, iface, progress);
  if (first.length !== size || second.length !== size || first.some((b, i) => b !== second[i]))
    throw Error("USB reads disagree.");
  if (!expected && first.some((b) => b !== 255))
    throw Error("The application area is not blank. Recovery is blocked.");
  if (expected) {
    const mismatch = first.findIndex((b, i) => b !== expected[i]);
    if (mismatch >= 0)
      throw Error(
        "Firmware verification failed at 0x" + (0x08000000 + mismatch).toString(16) + ".",
      );
  }
}

// No erase, reset, option bytes or caller-supplied addresses.
async function writeBlocks(device, iface, app, last, stop, progress) {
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
      throw Error("Incomplete USB transfer.");
  }
  async function download(value, bytes) {
    await send(1, value, bytes);
    for (let attempt = 0; attempt < 20; attempt++) {
      const { status, data } = await device.controlTransferIn(setup(3), 6);
      if (status !== "ok" || data?.byteLength !== 6) throw Error("Incomplete bootloader status.");
      const [error, lo, mid, hi, state] = new Uint8Array(data.buffer, data.byteOffset, 6);
      if (error) throw Error("Bootloader error " + error);
      if (state === 5) return;
      const delay = lo + 256 * mid + 65536 * hi;
      if (![3, 4].includes(state) || delay > 5000) break;
      await new Promise((resolve) => setTimeout(resolve, Math.max(delay, 1)));
    }
    throw Error("Bootloader did not become ready.");
  }
  for (let offset = last; offset >= stop; offset -= block) {
    const pointer = Uint8Array.of(0x21, 0, 0, 0, 0);
    new DataView(pointer.buffer).setUint32(1, 0x08000000 + offset, true);
    await download(0, pointer);
    await download(2, app.subarray(offset, offset + block));
    progress((last - offset + block) / (last - stop + block));
  }
  await send(6, 0, new Uint8Array());
}

export async function prepare(raw, hex, progress = () => {}, log = () => {}) {
  const device = traced(raw, log);
  const { app } = parseUpdate(hex, darp);
  if (!recovery || app.length !== recovery.bytes || (await sha256(app)) !== recovery.sha256)
    throw Error("DARP recovery file check failed.");
  log("Verified DARP " + recovery.version + " SHA-256 " + recovery.sha256);
  const scan = (label) => (pass, fraction) => {
    if (fraction === block / size) log(label + " pass " + pass);
    progress(label, (pass - 1 + fraction) / 2);
  };
  await withF411(device, (iface) =>
    compare(device, iface, null, scan("Checking for blank firmware")),
  );
  let used = false;
  return async function restore(confirmation) {
    if (used || confirmation !== "DARP") throw Error("DARP confirmation required.");
    used = true;
    await withF411(device, async (iface) => {
      await compare(device, iface, null, scan("Rechecking the module"));
      const last = Math.floor((app.length - 1) / block) * block;
      const expected = new Uint8Array(size).fill(255);
      expected.set(app.subarray(block), block);
      // Keep the startup vectors blank until the rest has been read back twice.
      log("Writing firmware body");
      progress("Writing firmware", 0);
      await writeBlocks(device, iface, app, last, block, (f) => progress("Writing firmware", f));
      await compare(device, iface, expected, scan("Verifying firmware"));
      log("Body verified. Writing startup block");
      expected.set(app.subarray(0, block));
      await writeBlocks(device, iface, app, 0, 0, (f) => progress("Writing startup block", f));
      await compare(device, iface, expected, scan("Checking the complete installation"));
    });
  };
}
