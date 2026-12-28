// Run with node --test tests/webusb.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { modules } from "../js/modules.mjs";
import { parseUpdate, versionName } from "../js/image.mjs";
import {
  connect,
  BlankApplicationError,
  ModuleMismatchError,
  UnidentifiedFirmwareError,
} from "../js/dfu.mjs";

const target = modules.find((m) => m.name === "Resolve");
const hex = new URL("../" + target.releases[0].file, import.meta.url);
const image = parseUpdate(readFileSync(hex, "utf8"), target);
const meta = target.manifest - target.app;
const size = target.pageSize;

async function simulate(fill, damage = [], corruptReadback = false) {
  const flash = Buffer.alloc(meta + size, fill);
  if (fill === undefined) {
    flash.set(image.app);
    flash.set(image.manifest, meta);
  }
  for (const offset of damage) flash[offset] ^= 1;
  const { device, erased, written, restarts } = mockDevice(target, flash, size, corruptReadback);
  const { installed, program } = await connect(device, target);
  assert.deepEqual(erased, []);
  assert.deepEqual(written, []);
  if (fill === 255) assert.equal(installed, "No firmware record");
  else if (damage.includes(meta)) assert.equal(installed, "Invalid firmware record");
  else if (damage.length) assert.equal(installed, "Firmware checksum failed");
  else if (fill === undefined) assert.equal(installed, target.releases[0].version);
  assert.deepEqual(restarts, []);
  const result = program(image, () => {});
  if (corruptReadback) {
    await assert.rejects(result, /Verification failed/);
    assert.ok(flash.subarray(meta).every((b) => b === 255));
  } else {
    assert.deepEqual(await result, { updated: written.length > 0, restartAccepted: true });
    assert.deepEqual(flash.subarray(0, image.app.length), Buffer.from(image.app));
    assert.deepEqual(flash.subarray(meta, meta + 16), Buffer.from(image.manifest));
  }
  assert.deepEqual(restarts, corruptReadback ? [] : [0]);
  return { erased, written };
}

test("Resolve recognizes the previous release and the upgraded firmware on reconnect", async () => {
  const previous = target.releases[1];
  const old = parseUpdate(
    readFileSync(new URL("../" + previous.file, import.meta.url), "utf8"),
    target,
  );
  const flash = Buffer.alloc(meta + size, 255);
  flash.set(old.app);
  flash.set(old.manifest, meta);
  const session = await connect(mockDevice(target, flash, size).device, target);
  assert.equal(session.installed, previous.version);
  await session.program(image, () => {});
  const reconnected = await connect(mockDevice(target, flash, size).device, target);
  assert.equal(reconnected.installed, target.releases[0].version);
});

test("identical firmware leaves flash untouched", async () => {
  assert.deepEqual(await simulate(), { erased: [], written: [] });
});
test("only changed pages and manifest are rewritten", async () => {
  const offsets = [size, Math.floor((image.app.length - 1) / size) * size];
  assert.deepEqual(await simulate(undefined, offsets), {
    erased: [meta, ...offsets],
    written: [...offsets, meta],
  });
});
test("blank application pages need no erase", async () => {
  assert.deepEqual((await simulate(255)).erased, [meta]);
});
test("invalid manifest alone can be repaired", async () => {
  assert.deepEqual(await simulate(undefined, [meta]), { erased: [meta], written: [meta] });
});
test("failed readback leaves the manifest erased", async () => {
  await simulate(undefined, [size], true);
});
test("full replacement erases nonblank pages and commits last", async () => {
  const { erased, written } = await simulate(0x55);
  assert.equal(erased[0], meta);
  assert.equal(written.at(-1), meta);
  assert.deepEqual(erased.slice(1), written.slice(0, -1));
});

test("unlisted firmware is not labelled as the selected release", () => {
  assert.match(versionName({ ...target, releases: [] }, image.app), /Unknown version/);
});

function mockDevice(target, flash, size, corruptReadback) {
  const erased = [],
    written = [];
  let base,
    state = 2;
  const restarts = [];
  const device = {
    ...target.usb,
    productName: target.product,
    open() {},
    claimInterface() {},
    configuration: {
      interfaces: [
        {
          interfaceNumber: 0,
          alternate: {
            alternateSetting: 0,
            interfaceName: "@Internal Flash  /0x08000000/04*016Kg,01*064Kg,03*128Kg",
            interfaceClass: 254,
            interfaceSubclass: 1,
            interfaceProtocol: 2,
          },
        },
      ],
    },
    controlTransferOut({ request, value }, data) {
      if (request === 6) {
        assert.ok([5, 9].includes(state));
        state = 2;
      } else {
        assert.equal(request, 1);
        assert.ok([2, 5].includes(state));
        if (data.length === 0) {
          assert.equal(value, 0);
          assert.equal(base, 0);
          if (target.protocol === "stm32f411-rom") assert.equal(state, 5);
          state = 6;
          return { status: "ok", bytesWritten: 0 };
        }
        state = 3;
        if (value === 0) {
          const offset = Buffer.from(data).readUInt32LE(1) - target.app;
          if (data[0] === 0x21) base = offset;
          else {
            assert.equal(data[0], 0x41);
            erased.push(offset);
            const eraseSize = target.appLimit ? (offset < 65536 ? 16384 : 65536) : size;
            assert.equal(offset % eraseSize, 0);
            flash.fill(255, offset, offset + eraseSize);
          }
        } else {
          const offset = base + (value - 2) * size;
          assert.ok(flash.subarray(offset, offset + data.length).every((b) => b === 255));
          written.push(offset);
          flash.set(data, offset);
        }
      }
      return { status: "ok", bytesWritten: data.length };
    },
    controlTransferIn({ request, value }, length) {
      const data = new Uint8Array(length);
      if (request === 5) data[0] = state;
      else if (request === 3) {
        if (state === 6) restarts.push(base);
        data[4] = ++state;
      } else {
        assert.equal(request, 2);
        assert.ok([2, 9].includes(state));
        state = 9;
        const offset = base + (value - 2) * size;
        data.set(flash.subarray(offset, offset + length));
        if (corruptReadback && written.length) data[0] ^= 1;
      }
      return { status: "ok", data: new DataView(data.buffer) };
    },
  };
  return { device, erased, written, restarts };
}

const darp = modules.find((m) => m.name === "DARP");
const darpHex = readFileSync(new URL("../" + darp.releases[0].file, import.meta.url), "utf8");
const update = parseUpdate(darpHex, darp);
function darpDevice(corrupt = false) {
  const flash = Buffer.alloc(512 * 1024, 255);
  flash.set(update.app);
  flash.fill(42, 128 * 1024);
  return { flash, ...mockDevice(darp, flash, 2048, corrupt) };
}

test("DARP verifies the listed build and skips identical firmware", async () => {
  const { device, erased, written } = darpDevice();
  const session = await connect(device, darp);
  assert.equal(session.installed, darp.releases[0].version);
  assert.deepEqual(await session.program(update, () => {}), {
    updated: false,
    restartAccepted: true,
  });
  assert.deepEqual([erased, written], [[], []]);
});

test("DARP recognizes manual v0.2.0 builds only with the full set of shared markers", async () => {
  const { device, flash, written, erased } = darpDevice();
  // Keep the vectors, remove the old release fingerprint and its Step Wrap label.
  flash.fill(255, 8);
  flash.write("DARP\0V0.2.0\0ARP1 Steps\0ARP1 Gate Chance\0", 128);
  const markers = ["ARP1 Micro Offset", "ARP2 Micro Offset", "=== ARPEGGIO SEQUENCER READY ==="];
  markers.forEach((s, i) => flash.write(s, 512 + 64 * i));
  assert.equal((await connect(device, darp)).installed, "DARP (unknown version)");
  for (const [i, marker] of markers.entries()) {
    const offset = 512 + 64 * i;
    flash[offset] = 0;
    await assert.rejects(connect(device, darp), UnidentifiedFirmwareError);
    flash.write(marker, offset);
  }
  assert.deepEqual([written, erased], [[], []]);
});

test("DARP replaces changed sectors, writes vectors last and preserves higher flash", async () => {
  const { device, flash, erased, written } = darpDevice();
  for (const i of [500, 22000, 38000, 51000, 98000]) flash[i] ^= 1;
  const session = await connect(device, darp);
  assert.match(session.installed, /unknown version/);
  assert.deepEqual(await session.program(update, () => {}), {
    updated: true,
    restartAccepted: true,
  });
  assert.deepEqual(erased, [0, 16384, 32768, 49152, 65536]);
  assert.equal(written.at(-1), 0);
  assert.ok(flash.subarray(0, update.app.length).equals(update.app));
  assert.ok(flash.subarray(131072).every((b) => b === 42));
});

test("DARP rejects unrelated hardware and checks identity again before erase", async () => {
  const { device, flash, erased } = darpDevice();
  const session = await connect(device, darp);
  flash.fill(0, 8);
  await assert.rejects(
    session.program(update, () => {}),
    /identify DARP/,
  );
  await assert.rejects(connect(device, darp), /identify DARP/);
  device.configuration.interfaces[0].alternate.interfaceName =
    "@Internal Flash /0x08000000/128*001Kg";
  await assert.rejects(connect(device, darp), /memory layout/);
  assert.deepEqual(erased, []);
});

test("DARP recovery distinguishes blank firmware from a wrong device or layout", async () => {
  const { device, flash } = darpDevice();
  flash.fill(255);
  await assert.rejects(connect(device, darp), BlankApplicationError);
  flash[131071] = 0;
  await assert.rejects(
    connect(device, darp),
    (error) =>
      error instanceof UnidentifiedFirmwareError && !(error instanceof BlankApplicationError),
  );
  flash.fill(255);
  const mismatch = (error) =>
    error instanceof ModuleMismatchError && !(error instanceof UnidentifiedFirmwareError);
  await assert.rejects(connect({ ...device, productName: target.product }, darp), mismatch);
  device.configuration.interfaces[0].alternate.interfaceName = "Unexpected flash";
  await assert.rejects(connect(device, darp), mismatch);
});

test("DARP signals possible interruption only once an erase is about to start", async () => {
  const { device, flash } = darpDevice();
  flash[17000] ^= 1;
  const session = await connect(device, darp);
  let started = false;
  const onWriteStart = () => {
    started = true;
  };
  await assert.rejects(
    session.program(update, () => {}, { verifyOnly: true, onWriteStart }),
    /No firmware was written/,
  );
  assert.equal(started, false);
  const transfer = device.controlTransferOut;
  device.controlTransferOut = (setup, data) => {
    if (data?.[0] === 0x41) throw Error("USB disconnected");
    return transfer(setup, data);
  };
  await assert.rejects(
    session.program(update, () => {}, { onWriteStart }),
    /USB disconnected/,
  );
  assert.equal(started, true);
});

test("DARP stops at failed startup sector verification before touching other sectors", async () => {
  const { device, flash, erased, restarts } = darpDevice(true);
  flash[17000] ^= 1;
  const session = await connect(device, darp);
  await assert.rejects(
    session.program(update, () => {}),
    /verification failed/,
  );
  assert.deepEqual(erased, [0]);
  assert.deepEqual(restarts, []);
});

test("DARP and Resolve files cannot be interchanged and DARP requires a listed checksum", () => {
  assert.throws(() => parseUpdate(darpHex, target));
  assert.throws(() => parseUpdate(readFileSync(hex, "utf8"), darp));
  assert.throws(() => parseUpdate(darpHex, { ...darp, releases: [] }), /bundled DARP/);
});

test("DARP reads the internal flash descriptor when WebUSB omits interface names", async () => {
  const { device, erased, written } = darpDevice();
  const iface = device.configuration.interfaces[0];
  device.configuration.configurationValue = 1;
  const name = iface.alternate.interfaceName;
  iface.alternate.interfaceName = null;
  iface.alternate.alternateSetting = 1;
  device.selectAlternateInterface = (number, alt) => {
    assert.equal(number, 0);
    assert.equal(alt, 0);
    iface.alternate.alternateSetting = alt;
  };
  const config = [
    9, 2, 27, 0, 1, 1, 0, 128, 50, 9, 4, 0, 1, 0, 254, 1, 2, 7, 9, 4, 0, 0, 0, 254, 1, 2, 6,
  ];
  const descriptors = new Map([
    [0x0200, config],
    [0x0300, [4, 3, 9, 4]],
    [0x0306, [2 + name.length * 2, 3, ...Buffer.from(name, "utf16le")]],
  ]);
  const read = device.controlTransferIn;
  device.controlTransferIn = (setup, length) => {
    if (setup.requestType !== "standard") return read(setup, length);
    assert.equal(setup.request, 6);
    assert.equal(setup.recipient, "device");
    assert.equal(setup.index, setup.value === 0x0306 ? 0x0409 : 0);
    const bytes = Uint8Array.from(descriptors.get(setup.value).slice(0, length));
    return { status: "ok", data: new DataView(bytes.buffer) };
  };
  assert.equal((await connect(device, darp)).installed, darp.releases[0].version);
  descriptors.set(0x0306, [6, 3, 65, 0, 66, 0]);
  await assert.rejects(connect(device, darp), /Unexpected memory layout/);
  descriptors.set(0x0306, [6, 3]);
  await assert.rejects(connect(device, darp), /Could not read/);
  assert.deepEqual([erased, written], [[], []]);
});

test("disconnect during Leave DFU preserves successful verification", async () => {
  const { device, flash, restarts } = darpDevice();
  flash[17000] ^= 1;
  const read = device.controlTransferIn;
  device.controlTransferIn = (setup, length) => {
    const response = read(setup, length);
    if (restarts.length) throw Error("USB disconnected.");
    return response;
  };
  const session = await connect(device, darp);
  assert.deepEqual(restarts, []);
  assert.deepEqual(await session.program(update, () => {}), {
    updated: true,
    restartAccepted: false,
  });
  assert.deepEqual(restarts, [0]);
  assert.ok(flash.subarray(0, update.app.length).equals(update.app));
});

test("selecting the wrong module names both models and offers both fixes without writing", async () => {
  const d = darpDevice();
  d.device.productName = "STM32  BOOTLOADER";
  const r = mockDevice(target, Buffer.alloc(meta + size), size);
  for (const [mock, selected, detected] of [
    [d, target, darp],
    [r, darp, target],
  ]) {
    await assert.rejects(connect(mock.device, selected), (error) => {
      assert.ok(error instanceof ModuleMismatchError);
      assert.ok(
        error.message.includes(`You selected ${selected.name}, but ${detected.name} is connected`),
      );
      assert.ok(
        error.message.includes(`Choose ${detected.name} under Module or connect ${selected.name}`),
      );
      assert.match(error.message, /click Connect again/);
      return true;
    });
    assert.deepEqual([mock.erased, mock.written, mock.restarts], [[], [], []]);
  }
});

test("a generic STM32 bootloader without recognizable firmware is never guessed to be DARP", async () => {
  const { device, flash, erased, written } = darpDevice();
  flash.fill(255, 8);
  await assert.rejects(
    connect(device, target),
    (error) =>
      error instanceof ModuleMismatchError &&
      !error.message.includes("DARP") &&
      error.message.includes("correct module") &&
      error.message.includes("connect Resolve"),
  );
  await assert.rejects(connect({ ...device, productName: "Unknown" }, darp), ModuleMismatchError);
  assert.deepEqual([erased, written], [[], []]);
});

test("a new module sharing the ROM bootloader is identified by its own markers", async () => {
  const other = { ...darp, name: "Test module", firmwareMarkers: ["TEST-MODULE-ID"], releases: [] };
  const registry = [target, darp, other];
  const { device, flash, erased, written } = darpDevice();
  flash.write(other.firmwareMarkers[0], 120000);
  await assert.rejects(connect(device, darp, registry), /More than one module/);
  flash.fill(255, 8, 120000);
  await assert.rejects(connect(device, darp, registry), /Test module is connected/);
  assert.equal((await connect(device, other, registry)).installed, "Test module (unknown version)");
  assert.deepEqual([erased, written], [[], []]);
});

test("a future custom bootloader is recognized without opening the wrong device", async () => {
  const other = {
    ...target,
    name: "Test module",
    product: "Test USB",
    usb: { vendorId: 1, productId: 2 },
  };
  const device = { ...other.usb, productName: other.product };
  await assert.rejects(connect(device, darp, [...modules, other]), /Test module is connected/);
  await assert.rejects(
    connect(device, other, [other, { ...other, name: "Duplicate" }]),
    /More than one module/,
  );
});

test("known ROM firmware is identified without strings, but a CRC alone is insufficient", async () => {
  const { device, erased, written } = darpDevice();
  const model = { ...darp, firmwareMarkers: [] };
  assert.equal((await connect(device, model, [model])).installed, darp.releases[0].version);
  const unknown = { ...model, releases: [{ ...model.releases[0], sha256: undefined }] };
  await assert.rejects(connect(device, unknown, [unknown]), ModuleMismatchError);
  const conflicting = { ...model, name: "Another model" };
  await assert.rejects(connect(device, model, [model, conflicting]), /More than one module/);
  assert.deepEqual([erased, written], [[], []]);
});

test("Verify and restart never writes if the device changes after connection", async () => {
  const flash = Buffer.alloc(meta + size, 255);
  flash.set(image.app);
  flash.set(image.manifest, meta);
  for (const [model, data, mock] of [
    [target, image, { flash, ...mockDevice(target, flash, size) }],
    [darp, update, darpDevice()],
  ]) {
    const session = await connect(mock.device, model);
    mock.flash[17000] ^= 1;
    await assert.rejects(
      session.program(data, () => {}, { verifyOnly: true }),
      /No firmware was written/,
    );
    assert.deepEqual([mock.erased, mock.written, mock.restarts], [[], [], []]);
  }
});

test("DARP never offers blank recovery when the second read changes", async () => {
  const { device, flash, written, erased } = darpDevice();
  flash.fill(255);
  let reads = 0;
  const read = device.controlTransferIn;
  device.controlTransferIn = (setup, length) => {
    if (setup.request === 2 && ++reads === 65) flash[131071] = 0;
    return read(setup, length);
  };
  await assert.rejects(connect(device, darp), /reads disagree/);
  assert.equal(reads, 128);
  assert.deepEqual(written, []);
  assert.deepEqual(erased, []);
});

test("both installers await a verified recovery record before the first erase", async () => {
  for (const [model, firmware, sim] of [
    [darp, update, darpDevice()],
    [target, image, mockDevice(target, Buffer.alloc(meta + size, 255), size)],
  ]) {
    if (model === darp) sim.flash[17000] ^= 1;
    const session = await connect(sim.device, model);
    await assert.rejects(
      session.program(firmware, () => {}, {
        async onWriteStart() {
          await Promise.resolve();
          throw Error("Storage blocked");
        },
      }),
      /Storage blocked/,
    );
    assert.deepEqual(sim.erased, []);
    assert.deepEqual(sim.written, []);
  }
});

function recoveryBoard() {
  const { flash } = darpDevice();
  const data = new Map();
  const store = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  };
  function board(serial = "test") {
    const sim = mockDevice(darp, flash, 2048);
    sim.device.serialNumber = serial;
    return { ...sim, open: () => connect(sim.device, darp, modules, { store }) };
  }
  return { flash, store, data, board };
}
const older = parseUpdate(
  readFileSync(new URL("../" + darp.releases[1].file, import.meta.url), "utf8"),
  darp,
);

for (const stage of ["erase", "verification"]) {
  test(
    "DARP interrupted downgrade during " + stage + " resumes only its pinned release",
    async () => {
      const { board, flash, data } = recoveryBoard();
      const first = board();
      const session = await first.open();
      const send = first.device.controlTransferOut;
      first.device.controlTransferOut = (setup, bytes) => {
        const result = send(setup, bytes);
        if (stage === "erase" && first.erased.includes(65536)) throw Error("unplugged");
        return result;
      };
      await assert.rejects(
        session.program(older, (phase) => {
          if (stage === "verification" && phase === "Final verification") throw Error("unplugged");
        }),
        /unplugged/,
      );
      assert.equal(first.restarts.length, 0);
      assert.equal(data.size, 1);
      if (stage === "erase") {
        assert.equal(flash.readUInt32LE(0), 0xffffffff);
        await assert.rejects(board("different").open(), UnidentifiedFirmwareError);
        flash[30000] ^= 1;
        await assert.rejects(board().open(), /saved recovery record/);
        flash[30000] ^= 1;
      }
      const next = board();
      const resumed = await next.open();
      assert.equal(resumed.resume, darp.releases[1]);
      await assert.rejects(
        resumed.program(update, () => {}),
        /expected release/,
      );
      assert.equal(next.erased.length + next.written.length, 0);
      await resumed.program(older, () => {});
      assert.equal(data.size, 0);
      assert.equal(flash.subarray(0, older.app.length).equals(older.app), true);
      assert.equal(
        flash.subarray(131072).every((b) => b === 42),
        true,
      );
      assert.deepEqual(next.erased, []);
      if (stage === "verification") assert.deepEqual(next.written, []);
      else assert.equal(next.written.at(-1), 0);
    },
  );
}

test("DARP refuses changed flash and unavailable checkpoint storage before erasing", async () => {
  const { board, flash, store } = recoveryBoard();
  const sim = board();
  const session = await sim.open();
  flash[17000] ^= 1;
  await assert.rejects(
    session.program(older, () => {}),
    /Flash changed/,
  );
  flash[17000] ^= 1;
  store.setItem = () => {
    throw Error("storage full");
  };
  await assert.rejects(
    session.program(older, () => {}),
    /storage full/,
  );
  assert.deepEqual(sim.erased, []);
});

test("DARP rechecks a single transient write failure and writes vectors last", async () => {
  const { board } = recoveryBoard();
  const sim = board();
  const session = await sim.open();
  const send = sim.device.controlTransferOut;
  let failed = false;
  sim.device.controlTransferOut = (setup, bytes) => {
    if (!failed && setup.request === 1 && setup.value === 2) {
      failed = true;
      throw new DOMException("lost transfer", "NetworkError");
    }
    return send(setup, bytes);
  };
  await session.program(older, () => {});
  assert.equal(failed, true);
  assert.equal(sim.written.at(-1), 0);
  assert.equal(sim.restarts.length, 1);
});
