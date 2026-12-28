export function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

export function imageCapacity(target) {
  return target.appLimit ? target.appLimit - target.app : target.manifest - target.app + 16;
}
export function parseUpdate(text, target) {
  const bytes = new Uint8Array(imageCapacity(target));
  let entry;
  const seen = new Uint8Array(bytes.length);
  let base = 0,
    eof = false;
  for (const line of text.trim().split(/\r?\n/)) {
    if (eof || !/^:(?:[\da-f]{2}){5,260}$/i.test(line)) throw Error("Invalid Intel HEX file.");
    const record = Uint8Array.from(line.slice(1).match(/../g), (hex) => parseInt(hex, 16));
    const [size, hi, lo, type] = record;
    if (size + 5 !== record.length || record.reduce((a, b) => a + b) & 255)
      throw Error("Damaged HEX record. Download the file again.");
    const address = hi * 256 + lo;
    if (type === 4 && !address && size === 2) {
      base = (record[4] * 256 + record[5]) * 65536;
    } else if (
      target.protocol === "stm32f411-rom" &&
      type === 5 &&
      size === 4 &&
      !address &&
      entry === undefined
    ) {
      entry = new DataView(record.buffer).getUint32(4);
    } else if (type === 1 && !address && !size) {
      eof = true;
    } else if (type === 0 && size) {
      const start = base + address - target.app;
      if (start < 0 || start + size > bytes.length || address + size > 65536)
        throw Error("Outside the update area. Choose an application update HEX file.");
      if (seen.subarray(start, start + size).includes(1)) throw Error("Overlapping HEX records.");
      bytes.set(record.subarray(4, 4 + size), start);
      seen.fill(1, start, start + size);
    } else throw Error("Unsupported HEX record.");
  }

  const word = (offset) => new DataView(bytes.buffer).getUint32(offset, true);
  if (target.protocol === "stm32f411-rom") {
    const length = seen.lastIndexOf(1) + 1;
    const app = bytes.subarray(0, length);
    const reset = word(4);
    if (
      !eof ||
      seen.subarray(0, length).includes(0) ||
      word(0) !== target.ramEnd ||
      entry !== reset ||
      !(reset & 1) ||
      reset < target.app ||
      reset >= target.app + length ||
      !target.releases.some((r) => r.bytes === length && r.crc32 === crc32(app))
    )
      throw Error("This file does not match a bundled " + target.name + " release.");
    return { app };
  }
  const capacity = target.manifest - target.app;
  if (!eof || seen.subarray(capacity).includes(0))
    throw Error("Missing update manifest or end record.");
  if (word(capacity) !== target.magic || word(capacity + 4) !== target.board)
    throw Error("This firmware does not match " + target.name + ".");
  const length = word(capacity + 8);
  if (
    length < 8 ||
    length > capacity ||
    seen.subarray(0, length).includes(0) ||
    seen.subarray(length, capacity).includes(1)
  )
    throw Error("Incorrect application length.");
  const sp = word(0),
    reset = word(4);
  if (
    sp <= 0x20000000 ||
    sp > target.ramEnd ||
    sp % 8 ||
    !(reset & 1) ||
    reset - 1 < target.app ||
    reset - 1 >= target.app + length
  )
    throw Error("Invalid application vectors.");
  const app = bytes.subarray(0, length);
  if (crc32(app) !== word(capacity + 12)) throw Error("Firmware CRC check failed.");
  return { app, manifest: bytes.subarray(capacity) };
}

export function versionName(target, app, checksum = crc32(app)) {
  const known = target.releases?.find((r) => r.bytes === app.length && r.crc32 === checksum);
  return known?.version ?? "Unknown version (CRC " + checksum.toString(16).padStart(8, "0") + ")";
}
