# How the updater works

[Back to the user guide](../README.md)

The [updater page](../updater/index.html) loads native JavaScript modules. The browser handles the USB connection, firmware checks and programming. The static site serves the application, release files and manuals.

```mermaid
flowchart TD
    UI[Updater] --> USB[WebUSB device check]
    Catalog[Module and release catalog] --> HEX[Validate Intel HEX file]
    USB --> Match{Compatible module and image?}
    HEX --> Match
    Match -->|No or uncertain| Stop[Stop before writing]
    Match -->|Resolve| Pages[Write changed pages]
    Match -->|DARP| Sectors[Checkpoint and write one sector at a time]
    Pages --> Manifest[Verify application, then commit manifest]
    Sectors --> Vectors[Verify body, then write startup block]
    Manifest --> Check[Verify and request restart]
    Vectors --> Check
```

## Two bootloaders

[Device handling](../js/dfu.mjs) implements USB Device Firmware Upgrade (DFU) transfers. [Image validation](../js/image.mjs) checks the Intel HEX records and memory bounds before programming.

**Resolve** identifies itself through its dedicated bootloader. The updater checks the image’s board ID, length and checksum. It invalidates the old manifest before changing application pages. Only after reading the application back does it write and verify the new manifest. A missing application still leaves the bootloader available for recovery.

**DARP** exposes a generic STM32 bootloader. Its USB name alone cannot identify the panel. The updater checks the flash layout, reads the application twice and checks its startup vectors and release fingerprint. Older builds can match model-specific strings. These identify software and cannot prove which physical board is attached.

The [DARP writer](../js/sectors.mjs) operates within the first 128 KiB. When an update is needed, it leaves the startup block blank while programming the body, checks each changed sector and writes the startup block last. A final readback checks the result before the restart request. A successful readback cannot confirm that the display or controls started correctly.

## Interrupted updates

Before each sector operation, the updater saves a local checkpoint using a hash of the model and USB serial, the target release digest, the active sector and a digest of the remaining application area. The active sector may be only partly written. On reconnect, the other sectors must still match. If the image already matches, the updater can verify it without another erase.

Changing browsers or clearing site data can remove access to the checkpoint. A blank DARP without a matching checkpoint needs explicit model confirmation. The [blank-board recovery tool](../darp-recovery/recover.mjs) checks for an erased application twice, repeats the check after confirmation and never issues an erase. Its [approved release](../js/recovery-release.mjs) stays pinned when new firmware is added to the menu.

The [transfer log](../js/trace.mjs) records operations, addresses and status codes. The [journal](../js/journal.mjs) keeps diagnostic history in the browser. Sharing a log is optional.

## Run locally

Use Node.js 24 and a local installation of Chrome. From a fresh checkout, run the following commands at the repository root.

```sh
node --test tests/*.mjs
node build-site.mjs
cd tests/browser
npm ci --ignore-scripts
npx playwright test --reporter=list
```

The build creates a new `_site` directory. Move the previous generated directory aside before rebuilding. To preview the site from the repository root, run `python3 -m http.server 8000 --directory _site` and open [the local updater](http://localhost:8000/updater/).

The [Chrome tests](../tests/browser/updater.spec.mjs) load the built site and bundled releases. They substitute a [simulated device](../tests/support/device.mjs) for USB hardware. They cover the embedded shop page, upgrades, downgrades, interrupted writes, reconnects and blank-board recovery. The [workflow](../.github/workflows/pages.yml) runs the tests on Linux, macOS and Windows and retains screenshots for seven days. Deployment requires all three jobs to pass on `main`.

Simulation cannot test a physical cable, host USB drivers or power loss during a flash operation. For changes to the writer, also test with a spare module that can be reprogrammed externally. Check normal startup, settings and calibration on the hardware.

## Release catalog

Keep releases newest first in [modules.mjs](../js/modules.mjs). Register the file, application length, checksums and release notes. Put each manual on the release it documents. The updater links to the closest earlier edition and shows a notice when a matching manual is unavailable.
