const usbSetup = {
  cable: "USB-C data cable",
  release: "Keep holding for a few seconds, then release. The screen should stay blank.",
};

export const modules = [
  {
    name: "Resolve",
    releases: [
      {
        version: "v0.2.0",
        date: "2026-12-28",
        manual: "manuals/resolve/Trilling Resolve Manual v0.2.0.pdf",
        bytes: 105780,
        crc32: 0x22fafed6,
        file: "firmware/resolve-v0.2.0.hex",
        notes: [
          "Control your sequence with MIDI clock or Resolve’s new internal clock (20–300 BPM).",
          "Create complex rhythms by combining two clock divisions in the new Rhythm Editor, with independent offsets and live previews.",
          "Synchronize sequence resets to MIDI, CV or a configurable step count.",
          "Name your saved sets and selectively load chords, root and scale, tiles or rhythm.",
        ],
      },
      {
        version: "v0.1.1",
        date: "2026-12-15",
        manual: "manuals/resolve/Trilling Resolve Manual v0.1.1.pdf",
        bytes: 114648,
        crc32: 0xc3f3568b,
        file: "firmware/resolve-v0.1.1.hex",
        notes: [
          "Hold Shift + Grid and turn the encoder to set the grid length from 1 to 32 tiles. Shortening the grid keeps hidden notes.",
          "Hold Shift + Sets and scroll past slot 16 to clear the current chromatic bank, scale bank or both. This clears hidden tiles too. Saved sets stay intact.",
        ],
      },
    ],
    instructions: { ...usbSetup, hold: "the encoder knob on the front" },
    usb: { vendorId: 0x0483, productId: 0xdf11 },
    product: "Chord-seq USB updater",
    board: 0x01030001,
    magic: 0x43535131,
    app: 0x08003000,
    manifest: 0x0801fc00,
    pageSize: 1024,
    ramEnd: 0x20005000,
  },
  {
    name: "DARP",
    protocol: "stm32f411-rom",
    // Both generations include these labels. Step Wrap changed in v0.2.0.
    firmwareMarkers: ["ARP1 Micro Offset", "ARP2 Micro Offset", "=== ARPEGGIO SEQUENCER READY ==="],
    manualRecovery: true,
    releases: [
      {
        version: "v0.2.0",
        date: "2026-12-28",
        bytes: 126064,
        crc32: 0x8981263a,
        manual: "manuals/darp/Trilling DARP Manual v0.2.0.pdf",
        file: "firmware/darp-v0.2.0.hex",
        notes: [
          "DARP v0.2.0 brings a redesigned interface, a powerful new modulation router, a ten-octave keyboard view and improved timing accuracy.",
        ],
        sha256: "9eaa3763f81499ac1b5d925a7b148fdd6abf8b5521af5034b1bdd8c67a63ee70",
      },
      {
        version: "v0.1.1",
        date: "2026-09-02",
        manual: "manuals/darp/Trilling DARP Manual 2026-12-28.pdf",
        bytes: 98328,
        crc32: 0xe27eb7ac,
        file: "firmware/darp-69fefc7.hex",
        notes: [
          "Adds latch mode and prevents duplicate MIDI Note On messages when the same scale note is latched in more than one octave.",
        ],
        sha256: "10edc7c0a6c1a60bc707de8aa5c69452fdaf72512113b5b58cc347ec3a4acc8d",
      },
    ],
    instructions: { ...usbSetup, hold: "the BOOT0 button on the back" },
    usb: { vendorId: 0x0483, productId: 0xdf11 },
    product: "STM32 BOOTLOADER",
    app: 0x08000000,
    // DARP application area is limited here to sectors 0–4.
    appLimit: 0x08020000,
    ramEnd: 0x20020000,
  },
];

// Include each supported USB ID once so a wrong selection can be explained.
export const usbFilters = modules
  .map((m) => m.usb)
  .filter(
    (usb, index, all) =>
      all.findIndex(
        (other) => other.vendorId === usb.vendorId && other.productId === usb.productId,
      ) === index,
  );

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function releaseLabel(moduleName, { version, date }) {
  return `${moduleName} ${version} · ${dateFormat.format(new Date(date))}`;
}

// Releases are ordered newest first, including builds without version numbers.
export function compareFirmware(releases, installed, selected) {
  const current = releases.findIndex((r) => r.version === installed);
  const choice = releases.findIndex((r) => r.version === selected);
  let message;
  if (choice < 0) message = "Local file · Version unknown";
  else if (current < 0)
    message = "Installed version unrecognized. Check the selected firmware before installing.";
  else if (choice === current)
    message = current === 0 ? "Already up to date" : "Selected version already installed";
  else message = choice < current ? "Update available" : "Older version selected";
  return { message, downgrade: current >= 0 && choice > current };
}

// Releases are newest first. Never point older firmware at a newer manual.
export function manualFor({ releases = [], manual }, release) {
  const index = releases.indexOf(release);
  const edition = index < 0 ? undefined : releases.slice(index).find((r) => r.manual);
  const pdf = edition?.manual ?? manual;
  const notice =
    pdf && index >= 0 && edition !== release
      ? `This manual does not yet cover the changes in firmware ${release.version}.`
      : "";
  return { pdf, version: edition?.version, notice };
}
