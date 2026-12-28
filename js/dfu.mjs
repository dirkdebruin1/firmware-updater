import { crc32, versionName } from "./image.mjs";
import { checkpoints, equal, programSectors } from "./sectors.mjs";
import { modules } from "./modules.mjs";

// Matches firmware/Targets/f103-usb-boot/Src/boot_dfu.c.
export class UsbAccessError extends Error {}

export class ModuleMismatchError extends Error {
  constructor(selected, detected, reason = "The connected device could not be identified.") {
    const description = detected
      ? `You selected ${selected.name}, but ${detected.name} is connected.`
      : `You selected ${selected.name}. ${reason}`;
    const choice = detected ? detected.name : "the correct module";
    super(
      `${description} Choose ${choice} under Module or connect ${selected.name} in update mode. Then click Connect again.`,
    );
  }
}

export class UnidentifiedFirmwareError extends ModuleMismatchError {}
export class BlankApplicationError extends UnidentifiedFirmwareError {}

function requireMatch(selected, matches, reason) {
  if (matches.length > 1)
    throw new ModuleMismatchError(selected, null, "More than one module matches this device.");
  if (!matches.length) throw new ModuleMismatchError(selected, null, reason);
  if (matches[0] !== selected) throw new ModuleMismatchError(selected, matches[0]);
}

export async function connect(device, target, registry = modules, options = {}) {
  const product = device.productName?.trim().replace(/\s+/g, " ");
  const candidates = registry.filter(
    (m) =>
      device.vendorId === m.usb.vendorId &&
      device.productId === m.usb.productId &&
      product === m.product,
  );
  const rom = candidates.length > 0 && candidates.every((m) => m.protocol === "stm32f411-rom");
  if (!rom) {
    // Custom bootloaders must have a unique product identity.
    requireMatch(target, candidates);
  } else if (candidates.some((m) => m.app !== 0x08000000 || m.appLimit !== 0x08020000)) {
    // Never use a generic USB product alone or probe an unconfigured memory range.
    throw new ModuleMismatchError(target);
  }
  let iface;
  try {
    await device.open();
    if (!device.configuration) await device.selectConfiguration(1);
    iface = device.configuration.interfaces.find(
      ({ alternate: a }) =>
        a.interfaceClass === 0xfe && a.interfaceSubclass === 1 && a.interfaceProtocol === 2,
    );
    if (iface) {
      await device.claimInterface(iface.interfaceNumber);
      if (rom && iface.alternate.alternateSetting !== 0)
        await device.selectAlternateInterface(iface.interfaceNumber, 0);
    }
  } catch (error) {
    throw new UsbAccessError("Cannot access the USB device. " + error.message, { cause: error });
  }
  if (!iface) throw new ModuleMismatchError(target, null, "The device is not in update mode.");

  const setup = (request, value = 0) => ({
    requestType: "class",
    recipient: "interface",
    index: iface.interfaceNumber,
    request,
    value,
  });
  async function send(request, block = 0, data = new Uint8Array()) {
    const result = await device.controlTransferOut(setup(request, block), data);
    if (result.status !== "ok" || result.bytesWritten !== data.length)
      throw new UsbAccessError("USB write failed.");
  }
  async function read(request, length, block = 0) {
    const result = await device.controlTransferIn(setup(request, block), length);
    if (result.status !== "ok" || result.data?.byteLength !== length)
      throw new UsbAccessError("Incomplete USB response.");
    return new Uint8Array(result.data.buffer, result.data.byteOffset, length);
  }
  async function download(block, data) {
    await send(1, block, data);
    for (let attempt = 0; attempt < 20; attempt++) {
      const [error, lo, mid, hi, state] = await read(3, 6);
      if (error) throw Error("DFU error " + error);
      if (state === 5) return;
      if (state !== 4 && state !== 3) throw Error("Unexpected DFU state " + state);
      const delay = lo + mid * 256 + hi * 65536;
      if (delay > 5000) break;
      await new Promise((resolve) => setTimeout(resolve, Math.max(1, delay)));
    }
    throw new UsbAccessError("DFU operation timed out.");
  }
  function command(code, address) {
    const data = new Uint8Array(5);
    data[0] = code;
    new DataView(data.buffer).setUint32(1, address, true);
    return download(0, data);
  }

  if (rom) await checkF411Layout(device, iface, target);
  async function idle() {
    const [state] = await read(5, 1);
    if (state === 2) return;
    if (state === 10) await send(4);
    else if (!rom || state === 5 || state === 9) await send(6);
    else throw new UsbAccessError("Bootloader busy.");
    if (rom && (await read(5, 1))[0] !== 2) throw new UsbAccessError("Bootloader not ready.");
  }
  await idle();

  // Both bootloaders execute Leave DFU on GETSTATUS after an empty DNLOAD.
  // A disconnect is expected at this point, even before the reply arrives.
  function session(installed, verifyAndProgram) {
    async function program(image, progress, { verifyOnly = false, onWriteStart } = {}) {
      const updated = await verifyAndProgram(image, progress, verifyOnly, onWriteStart);
      progress("Starting normal mode", 100, 100);
      let restartAccepted = false;
      try {
        if (target.protocol === "stm32f411-rom") await command(0x21, target.app);
        await send(1);
        const [error, , , , state] = await read(3, 6);
        restartAccepted = error === 0 && (state === 7 || state === 8);
      } catch {
        // Verification already succeeded. Offer a manual restart if unconfirmed.
      }
      return { updated, restartAccepted };
    }
    return { installed, program };
  }

  if (rom) {
    const result = await connectF411(
      target,
      candidates,
      { command, send, read, download, idle },
      device.serialNumber,
      options,
    );
    return { ...session(result.installed, result.program), resume: result.resume };
  }

  // ABORT switches transfer direction while preserving the address pointer.
  async function inspect() {
    await command(0x21, target.app);
    await send(6);
    const capacity = target.manifest - target.app;
    const bytes = await read(2, 16, 2 + capacity / target.pageSize);
    const manifest = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const length = manifest.getUint32(8, true);
    let label = "Invalid firmware record";
    if (bytes.every((b) => b === 255)) {
      label = "No firmware record";
    } else if (
      manifest.getUint32(0, true) === target.magic &&
      manifest.getUint32(4, true) === target.board &&
      length >= 8 &&
      length <= capacity
    ) {
      const app = new Uint8Array(length);
      for (let offset = 0; offset < length; offset += target.pageSize) {
        const count = Math.min(target.pageSize, length - offset);
        app.set(await read(2, count, 2 + offset / target.pageSize), offset);
      }
      const checksum = crc32(app);
      label =
        checksum === manifest.getUint32(12, true)
          ? versionName(target, app, checksum)
          : "Firmware checksum failed";
    }
    await send(6);
    return label;
  }

  async function program(image, progress, verifyOnly, onWriteStart) {
    const size = target.pageSize;
    const pages = [];
    for (let offset = 0; offset < image.app.length; offset += size) {
      pages.push({ address: target.app + offset, data: image.app.subarray(offset, offset + size) });
    }
    const manifest = { address: target.manifest, data: image.manifest };
    const block = (page) => 2 + (page.address - target.app) / size;
    const upload = (page) => read(2, page.data.length, block(page));
    const matches = (page, bytes) => page.data.every((value, i) => value === bytes[i]);

    progress("Checking installed firmware", 0, 100);
    await command(0x21, target.app);
    await send(6);
    const changed = [],
      erase = [];
    for (const [index, page] of pages.entries()) {
      const current = await read(2, size, block(page));
      if (!matches(page, current)) {
        changed.push(page);
        if (!current.every((byte) => byte === 0xff)) erase.push(page);
      }
      progress("Checking installed firmware", (10 * (index + 1)) / pages.length, 100);
    }
    const installed = !changed.length && matches(manifest, await upload(manifest));
    await send(6);
    if (installed) {
      progress("Verified", 100, 100);
      return false;
    }
    if (verifyOnly) throw Error("Verification failed. No firmware was written.");

    await onWriteStart?.();
    // Invalidate first, including on retries in the same bootloader session.
    const steps = 3 + erase.length + changed.length + pages.length;
    let done = 0;
    const step = (phase) => progress(phase, 10 + (90 * done++) / steps, 100);
    for (const page of [manifest, ...erase]) {
      step("Preparing the module");
      await command(0x41, page.address);
    }
    for (const page of changed) {
      step("Installing firmware");
      await download(block(page), page.data);
    }
    await send(6);

    async function verify(page) {
      step("Checking the installation");
      if (!matches(page, await upload(page)))
        throw Error("Verification failed at 0x" + page.address.toString(16));
    }
    for (const page of pages) await verify(page);
    await send(6);
    step("Installing firmware");
    await download(block(manifest), manifest.data);
    await send(6);
    await verify(manifest);
    await send(6);
    progress("Verified", 100, 100);
    return true;
  }

  return session(await inspect(), program);
}

export async function checkF411Layout(device, iface, target) {
  if (iface.alternate.alternateSetting !== 0) throw Error("Could not select internal flash.");
  let name = iface.alternate.interfaceName;
  if (!name?.trim()) {
    // WebUSB can omit interface names. Read iInterface from the active
    // configuration, then request the corresponding USB string directly.
    try {
      name = await readFlashName(device, iface.interfaceNumber);
    } catch (error) {
      throw new UsbAccessError("Could not read the flash layout. " + error.message);
    }
  }
  const layout = name.replace(/[\s\0]/g, "");
  if (!/^@InternalFlash\/0x08000000\/04\*016Kg,01\*064Kg,03\*128Kg$/i.test(layout))
    throw new ModuleMismatchError(target, null, "Unexpected memory layout.");
}

async function readFlashName(device, interfaceNumber) {
  async function descriptor(value, length, index = 0) {
    const { status, data } = await device.controlTransferIn(
      {
        requestType: "standard",
        recipient: "device",
        request: 6,
        value,
        index,
      },
      length,
    );
    if (status !== "ok" || !data || data.byteLength < 2 || data.getUint8(1) !== value >> 8)
      throw Error("Invalid USB descriptor.");
    return data;
  }

  // The STM32 ROM bootloader has a single configuration.
  const header = await descriptor(0x0200, 9);
  const length = header.getUint16(2, true);
  if (length < 9 || length > 4096 || header.getUint8(5) !== device.configuration.configurationValue)
    throw Error("Unexpected USB configuration.");
  const config = await descriptor(0x0200, length);
  for (let offset = 0; offset + 2 <= config.byteLength; ) {
    const size = config.getUint8(offset);
    if (size < 2 || offset + size > config.byteLength) break;
    if (
      config.getUint8(offset + 1) === 4 &&
      size >= 9 &&
      config.getUint8(offset + 2) === interfaceNumber &&
      config.getUint8(offset + 3) === 0
    ) {
      const id = config.getUint8(offset + 8);
      if (!id) break;
      const languages = await descriptor(0x0300, 255);
      const text = await descriptor(0x0300 | id, 255, languages.getUint16(2, true));
      const end = text.getUint8(0);
      if (end < 4 || end % 2 || end > text.byteLength) break;
      return new TextDecoder("utf-16le").decode(
        new DataView(text.buffer, text.byteOffset + 2, end - 2),
      );
    }
    offset += size;
  }
  throw Error("Missing internal flash descriptor.");
}

async function connectF411(
  target,
  candidates,
  { command, send, read, download, idle },
  serial,
  options,
) {
  const blockSize = 2048;
  const { app: base, appLimit } = candidates[0];
  const capacity = appLimit - base;
  const end = () => send(6);
  async function inspect(start, limit) {
    await command(0x21, base);
    await end();
    const flash = new Uint8Array(limit - start);
    for (let offset = start; offset < limit; offset += blockSize)
      flash.set(await read(2, blockSize, 2 + offset / blockSize), offset - start);
    await end();
    return flash;
  }
  async function scan(start = 0, limit = capacity) {
    const first = await inspect(start, limit);
    if (!equal(first, await inspect(start, limit)))
      throw new UsbAccessError("Firmware reads disagree. No further writes.");
    return first;
  }
  const io = {
    scan,
    end,
    idle,
    transient: (error) => error.name === "NetworkError" || error.name === "TimeoutError",
    async erase(offset) {
      await command(0x41, base + offset);
      await end();
    },
    async write(offset, bytes) {
      await command(0x21, base + offset);
      await download(2, bytes);
    },
  };

  async function identify(flash) {
    if (target.name === "DARP" && candidates.includes(target) && flash.every((b) => b === 255))
      throw new BlankApplicationError(target, null, "The application area is blank.");
    const words = new DataView(flash.buffer, flash.byteOffset, flash.byteLength);
    const reset = words.getUint32(4, true);
    const text = new TextDecoder().decode(flash);
    const matches = [];
    let version;
    for (const model of candidates) {
      if (
        words.getUint32(0, true) !== model.ramEnd ||
        !(reset & 1) ||
        reset < model.app ||
        reset >= model.appLimit
      )
        continue;

      // Fingerprint application bytes only, excluding unused flash and HEX formatting.
      let known;
      for (const release of model.releases ?? []) {
        if (release.bytes > capacity || reset >= model.app + release.bytes) continue;
        const app = flash.subarray(0, release.bytes);
        if (crc32(app) !== release.crc32) continue;
        if (release.sha256) {
          const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", app));
          const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
          if (hex !== release.sha256) continue;
        }
        known = release;
        break;
      }
      // Older builds may predate the release list. Never accept a CRC alone.
      const markers = model.firmwareMarkers;
      if (
        known?.sha256 ||
        (markers?.length &&
          markers.every((s) => typeof s === "string" && s.trim() && text.includes(s)))
      ) {
        matches.push(model);
        version = known?.version;
      }
    }
    if (!matches.length && candidates.includes(target))
      throw new UnidentifiedFirmwareError(
        target,
        null,
        "Could not identify " + target.name + " firmware.",
      );
    requireMatch(target, matches);
    return version ?? target.name + " (unknown version)";
  }

  const original = await scan();
  const isDarp = target.name === "DARP" && candidates.includes(target);
  const checkpoint = isDarp ? await checkpoints(target, serial, options.store, original) : null;
  let installed;
  try {
    installed = await identify(original);
  } catch (error) {
    if (!(error instanceof UnidentifiedFirmwareError) || !isDarp) throw error;
    if (original.every((b) => b === 0))
      throw new UsbAccessError("All-zero flash read. Check the connection.");
    if (checkpoint?.release) installed = "Interrupted installation";
    else throw error;
  }

  async function program({ app }, progress, verifyOnly, onWriteStart) {
    progress("Checking installed firmware", 0, 100);
    const flash = await scan();
    if (!equal(flash, original)) {
      if (verifyOnly) throw Error("Verification failed. No firmware was written.");
      await identify(flash);
      throw Error("Flash changed after connection. Reconnect in update mode.");
    }
    if (options.store && !checkpoint) throw Error("No board serial. Installation stopped.");
    return programSectors({
      target,
      app,
      flash,
      checkpoint,
      io,
      progress,
      onWriteStart,
      verifyOnly,
      onRetry: options.onRetry,
      log: options.log ?? (() => {}),
    });
  }
  return { installed, program, resume: checkpoint?.release };
}
