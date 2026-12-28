# Trilling Firmware Updater

**[Open the updater](https://dirkdebruin1.github.io/firmware-updater/)** in Chrome or Edge on a computer to check or update the firmware on supported STM32-based Trilling modules. The browser loads the firmware for you.

## Resolve manual

[Latest published manual (PDF)](https://dirkdebruin1.github.io/firmware-updater/manuals/resolve/latest.pdf) · [v0.1.1 archive (PDF)](https://dirkdebruin1.github.io/firmware-updater/manuals/resolve/Resolve-v0.1.1.pdf)

The v0.1.1 edition predates the Rhythm Editor and other v0.2.0 features.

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
2. Compare **Installed** with **Latest available**. Choose a firmware version and expand **What’s new?** to see its release notes.
3. Click **Install firmware**, or **Verify and restart** if the selected version is already installed. Keep USB connected until verification finishes.

The updater skips writing if the firmware already matches. After verification, it asks the module to restart. Unplug USB and keep the rack switched off while reconnecting the power cable and reinstalling the module.

## Troubleshooting

- **No device listed?** Close the picker and expand **USB connection help**. Try another data cable and close other apps using the module.
- **Unknown version?** Older builds may still work even if the updater doesn’t recognize them.
- **Update interrupted?** Reconnect in update mode and retry. If a DARP update fails during writing or verification, or the updater cannot identify its firmware, expand **Recover DARP** under Install firmware for manual recovery.

[© 2026 Trilling](COPYRIGHT.md)
