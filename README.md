# WebUSB Firmware Updater

From the updater folder run

```sh
python3 -m http.server 8792 --bind 127.0.0.1
```

Open http://127.0.0.1:8792 in desktop Chrome or Edge. For hosting, serve this folder over HTTPS with JavaScript MIME types for .mjs files. No build or backend is needed. The browser downloads the bundled update automatically. Local files are never uploaded.

Choose a module, then pick a version under **Firmware to install**. For Resolve, to use a local file, select **Upload a different file (.hex)…** and choose a trusted release HEX or the generated `chord-seq-usb-update.hex`. Close other apps that use the module. Click **Connect** and choose the device to read the installed firmware without changing anything. Review the installed version and selected update, then click **Install firmware**. Disconnect before switching modules. Keep USB connected until verification finishes. After Install verifies the firmware, even for an exact match, the updater asks the module to start in normal mode. Release BOOT0 or the encoder before installation. If the module does not start, unplug USB and power it on normally. If interrupted, reconnect in update mode and retry. Resolve requires its bootloader to be installed via SWD. DARP uses the built-in STM32 bootloader.

## DARP

Disconnect rack power and all other cables. Hold the rear BOOT0 button while plugging in a USB-C data cable. Release BOOT0 once detected and select STM32 BOOTLOADER.

The generic STM32 bootloader does not identify the board. The updater checks the internal flash descriptor, application vectors and three strings found in existing DARP builds before erasing. This is a heuristic. Blank, damaged or incompatible builds may require the manual STM32CubeProgrammer recovery instructions available under DARP. Test on hardware before publishing.

The bundled build uses the last firmware source change 69fefc7 in DARP/firmware/display-test (checkout bfd6039). Build with `make DEBUG=0 USB_DEBUG=0 BUILD_DIR=build/release all`. Export a contiguous HEX with `arm-none-eabi-objcopy -O ihex --gap-fill 0 build/release/display-test.elf darp-69fefc7.hex`. Use a new filename and build label for each update. Register the binary length and CRC32 in modules.mjs. Only listed DARP images are accepted. The updater compares the application, rewrites changed sectors within the first 128 KiB and reads back the application to verify it.

## Bundling a Resolve release

Copy the published update HEX into `firmware/` alongside this README using a new versioned filename. Add a `{ version, file, bytes, crc32 }` entry to the module’s `releases` array in `modules.mjs`. Use the application byte count and numeric CRC32 from the release manifest (for example `bytes: 114648, crc32: 0xc3f3568b`). The bootloader stores no version string. Connect reads the application, checks its CRC and matches its length and CRC against these entries. Unlisted builds display an unknown version. Put the default version first. Use `releases: []` for local files only.

## Adding a module

Copy the Resolve entry in `modules.mjs` and set the instructions, USB IDs, exact USB product string, board ID, manifest magic, application and manifest addresses, page size and RAM limit. The module appears in the dropdown automatically. Give each module a unique USB product string and board ID so the updater can distinguish hardware and firmware.

This assumes the same DfuSe commands and block numbering as Resolve, one transfer per uniform flash page, page-aligned application and manifest, and the Intel HEX format from the Resolve repository’s `firmware/tools/package_usb_update.py`. Other image formats or USB protocols require changes to `image.mjs` or `dfu.mjs`.

## USB connection help

If the device list is empty, close the picker and expand **USB connection help**. The same guidance opens automatically if the browser cannot open or claim the device. It uses the browser platform and the selected module’s USB IDs. The page cannot inspect installed drivers or permissions and never changes system settings.

See [Chrome’s WebUSB platform guidance](https://developer.chrome.com/docs/capabilities/build-for-webusb) and [Microsoft’s WinUSB documentation](https://learn.microsoft.com/en-us/windows-hardware/drivers/usbcon/automatic-installation-of-winusb).

## Resolve update speed

The updater compares the installed application and manifest with the selected file. An exact match finishes without changing anything. During an update it skips unchanged application pages and avoids erasing blank pages. It reads back the full application before writing and verifying the manifest. The bootloader must support page reads and preserve the address pointer across ABORT and page erases.

Run the simulation from the updater folder with `node --test tests/*.mjs`.

## Copyright

Copyright © 2026 Trilling. All rights reserved. See the [copyright and usage notice](COPYRIGHT.md).

## Shopify embed

Paste the entire [embed snippet](shopify-embed.txt) into a Custom Liquid block. The `?embed=1` option removes the standalone page margins inside the iframe. The updater reports the card height whenever it changes. The parent script accepts messages only from that iframe and its configured origin.
