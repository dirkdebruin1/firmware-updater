# Trilling Firmware Updater

**[Open the firmware updater](https://dirkdebruin1.github.io/firmware-updater/)** in Google Chrome or Microsoft Edge on a computer.

Check the installed firmware and update **Resolve** or **DARP** over USB. The updater runs in your browser and loads the selected firmware automatically. You don’t need to download this repository or install an app.

## Before you connect

- Use a USB **data** cable. A charge-only cable can power the module without letting your computer detect it.
- Close other apps and browser tabs that might be using the module.
- **Switch off the rack and disconnect all cables from the module, including rack power.** Leave rack power disconnected throughout the update.

## Enter update mode

Select your module in the updater, then follow the matching instructions.

| Module | While connecting USB | Device to select |
| --- | --- | --- |
| **Resolve** | Hold down the front encoder while connecting USB, then release it. The screen stays blank in update mode. | `Chord-seq USB updater` |
| **DARP** | Hold **BOOT0** on the back while connecting USB-C. Release it once the computer detects the module. | `STM32 BOOTLOADER` |

Other devices can also appear as `STM32 BOOTLOADER`. If you see several, disconnect the others before continuing.

## Check or install firmware

1. Click **Connect** and choose the device listed above. This reads the installed firmware without changing it. If you only want to check the version, click **Disconnect** when you’re done.
2. Review **Installed firmware** and **Firmware to install**. For Resolve, you can also choose a trusted local update file. The file stays on your computer.
3. Click **Install firmware**. **Keep USB connected until verification finishes.** The updater compares the selected firmware with the module and skips writing if they already match.
4. After verification, the updater asks the module to restart in normal mode. If it doesn’t start, unplug USB and power it on normally.

## Troubleshooting

**The updater says USB is unavailable.** Use desktop Chrome or Edge. Safari, Firefox, iPhone and iPad are unsupported. If the embedded updater reports that USB access is blocked, [open the updater directly](https://dirkdebruin1.github.io/firmware-updater/).

**The device list is empty.** Close the device picker and expand **USB connection help** for guidance specific to your computer. Try another data cable and repeat the update-mode steps. Resolve requires the Trilling USB bootloader to be installed.

**The installed version is unknown.** The updater recognizes builds in its [firmware list](modules.mjs). An older or unlisted build can appear as unknown even when it works normally.

**The update was interrupted.** Reconnect in update mode and retry. If the updater can’t identify DARP, select **DARP** and expand **DARP manual update and recovery** for the firmware download and STM32CubeProgrammer instructions.

## Repository

This repository contains the browser updater and [bundled firmware files](firmware/). See the [maintenance guide](MAINTENANCE.md) for local setup, tests, release packaging and Shopify embedding.

Copyright © 2026 Trilling. All rights reserved. See the [copyright and usage notice](COPYRIGHT.md).
