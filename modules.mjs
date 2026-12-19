export const modules = [{
  name: "Resolve",
  releases: [
    { version: "v0.1.1", bytes: 114648, crc32: 0xc3f3568b, file: "firmware/resolve-v0.1.1.hex" },
  ],
  instructions: "Switch off the rack and disconnect all cables, including rack power. Hold the front encoder while connecting USB, then release it. The screen stays blank.",
  usb: { vendorId: 0x0483, productId: 0xdf11 },
  product: "Chord-seq USB updater",
  board: 0x01030001,
  magic: 0x43535131,
  app: 0x08003000,
  manifest: 0x0801fc00,
  pageSize: 1024,
  ramEnd: 0x20005000,
}, {
  name: "DARP",
  protocol: "stm32f411-rom",
  releases: [
    { version: "Build 69fefc7", bytes: 98328, crc32: 0xe27eb7ac, file: "firmware/darp-69fefc7.hex" },
  ],
  instructions: "Switch off the rack and disconnect all cables, including rack power. Hold BOOT0 on the back of DARP while connecting a USB-C data cable. Release BOOT0 once your computer detects the module. Click Connect and select STM32 BOOTLOADER.",
  usb: { vendorId: 0x0483, productId: 0xdf11 },
  product: "STM32 BOOTLOADER",
  app: 0x08000000,
  // DARP application area is limited here to sectors 0–4.
  appLimit: 0x08020000,
  ramEnd: 0x20020000,
}];
