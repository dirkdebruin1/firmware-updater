# Trilling Firmware Updater

**[Open the updater](https://downloads.trillingsynths.com/updater/)** in Chrome or Edge on a computer to check or update the firmware on supported STM32-based Trilling modules. The browser loads the firmware for you.

## Manuals

[Trilling Downloads](https://downloads.trillingsynths.com/) opens each PDF in a new tab. Use the PDF viewer to save a copy.

For firmware releases, set `manual` in `js/modules.mjs` on the release the PDF covers. Keep releases newest first. If a release has no manual, the updater and Downloads page show the closest earlier edition with a notice. Adding the matching PDF path clears that notice automatically.

| Module | Current manual | Archived edition |
| --- | --- | --- |
| 4051 | [Latest PDF](https://downloads.trillingsynths.com/Trilling%204051%20Manual.pdf) | [2026-12-28](https://downloads.trillingsynths.com/manuals/4051/Trilling%204051%20Manual%202026-12-28.pdf) |
| DARP | [Latest PDF](https://downloads.trillingsynths.com/Trilling%20DARP%20Manual.pdf) | [2026-12-28](https://downloads.trillingsynths.com/manuals/darp/Trilling%20DARP%20Manual%202026-12-28.pdf) |
| MC2VQ | [Latest PDF](https://downloads.trillingsynths.com/Trilling%20MC2VQ%20Manual.pdf) | [2026-12-28](https://downloads.trillingsynths.com/manuals/mc2vq/Trilling%20MC2VQ%20Manual%202026-12-28.pdf) |
| Passaggio | [Latest PDF](https://downloads.trillingsynths.com/Trilling%20Passaggio%20Manual.pdf) | [2026-12-28](https://downloads.trillingsynths.com/manuals/passaggio/Trilling%20Passaggio%20Manual%202026-12-28.pdf) |
| Resolve | [Latest PDF](https://downloads.trillingsynths.com/Trilling%20Resolve%20Manual.pdf) | [v0.1.1](https://downloads.trillingsynths.com/manuals/resolve/Trilling%20Resolve%20Manual%20v0.1.1.pdf) |
| T3x2y | [Latest PDF](https://downloads.trillingsynths.com/Trilling%20T3x2y%20Manual.pdf) | [2026-12-28](https://downloads.trillingsynths.com/manuals/t3x2y/Trilling%20T3x2y%20Manual%202026-12-28.pdf) |

The short links such as `/resolve.pdf` remain available. Dated editions use the archive date. The Resolve v0.1.1 edition predates the Rhythm Editor and other v0.2.0 features.

## Connect your module

**Switch off the rack** and unplug all patch cables from the module. Remove the module from the rack to reach the USB port on the back. **Disconnect the rack power cable before plugging in USB** and leave it disconnected throughout the update.

Select your model in the **Module** menu. If it isn’t listed, stop here. Plug a **USB-C data cable** into your computer. Press and hold the control listed below while plugging the other end into your module. Keep holding for a few seconds, then release. The screen should stay blank.

| Module | Control to hold | Select after clicking **Connect** |
| --- | --- | --- |
| Resolve | Encoder knob on the front | `Chord-seq USB updater` |
| DARP | BOOT0 button on the back | `STM32 BOOTLOADER` |

If several devices appear as `STM32 BOOTLOADER`, disconnect the others before continuing.

## Check or update

1. Click **Connect** and choose your device. This only reads the installed firmware. If you just wanted to check the version, click **Disconnect**.
2. Compare **Installed** with **Latest available**. Choose a firmware version to see its release notes under **What’s new?**.
3. Click **Install firmware**, or **Verify and restart** if the selected version is already installed. Keep USB connected until verification finishes.

The updater skips writing if the firmware already matches. After verification, it asks the module to restart. Unplug USB and keep the rack switched off while reconnecting the power cable and reinstalling the module.

## Troubleshooting

- **No device listed?** Close the picker and expand **USB connection help**. Try another data cable and close other apps using the module.
- **Unknown version?** Older builds may still work even if the updater doesn’t recognize them.
- **Update interrupted?** Keep the same browser and updater tab open. Reconnect the same module in update mode and click **Reconnect and check**. If the saved DARP update matches, click **Resume installation**. The updater checks the board and the saved firmware selection before continuing. Leave USB connected until verification finishes.
- **Recovery failed?** Stop and send the full log to Trilling using Share or Download. If recovery worked, sharing the log is optional.
- **Blank DARP?** The STM32 bootloader alone cannot identify the model. Only confirm DARP if you have checked the panel and connected just that module.

[© 2026 Trilling](COPYRIGHT.md)
