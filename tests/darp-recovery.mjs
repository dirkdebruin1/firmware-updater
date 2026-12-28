import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { modules } from "../js/modules.mjs";
import { parseUpdate } from "../js/image.mjs";
import { prepare } from "../darp-recovery/recover.mjs";

const darp = modules.find((m) => m.name === "DARP");
const file = (version) =>
  readFileSync(
    new URL("../" + darp.releases.find((r) => r.version === version).file, import.meta.url),
    "utf8",
  );
const hex = file("v0.2.0");

function mock(fault = "") {
  const flash = new Uint8Array(524288).fill(255);
  flash.fill(37, 131072);
  const writes = [];
  let base,
    state = 10,
    reads = 0;
  const device = {
    ...darp.usb,
    productName: "STM32  BOOTLOADER",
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
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async claimInterface() {},
    controlTransferOut({ request, value }, data) {
      if (request === 4) {
        assert.equal(state, 10);
        state = 2;
      } else if (request === 6) {
        assert.ok([5, 9].includes(state));
        state = 2;
      } else {
        assert.equal(request, 1);
        assert.ok([2, 5].includes(state));
        state = 3;
        if (value === 0) {
          assert.equal(data[0], 0x21);
          base = new DataView(data.buffer).getUint32(1, true) - darp.app;
        } else {
          assert.equal(value, 2);
          assert.ok(base >= 0 && base + data.length <= 126064);
          assert.ok(data.length > 0 && data.length <= 2048);
          writes.push(base);
          if (fault === "disconnect") throw Error("USB disconnected");
          flash.set(data, base);
          if (fault === "short") return { status: "ok", bytesWritten: 0 };
        }
      }
      return { status: "ok", bytesWritten: data.length };
    },
    controlTransferIn({ request, value }, length) {
      const bytes = new Uint8Array(length);
      if (request === 5) bytes[0] = state;
      else if (request === 3) {
        bytes[4] = ++state;
        if (fault === "status" && writes.length) bytes[0] = 3;
      } else {
        assert.equal(request, 2);
        assert.equal(base, 0);
        state = 9;
        const start = (value - 2) * length;
        bytes.set(flash.subarray(start, start + length));
        if (fault === "unstable" && reads === 64) bytes[0] ^= 1;
        if (fault === "body" && writes.length && start === 2048) bytes[0] ^= 1;
        if (fault === "final" && writes.includes(0) && !start) bytes[0] ^= 1;
        reads++;
      }
      return { status: "ok", data: new DataView(bytes.buffer) };
    },
  };
  return { device, flash, writes };
}

test("blank state 10, pinned image, confirmation, startup last, preserves upper flash", async () => {
  const { device, flash, writes } = mock();
  const logs = [];
  const restore = await prepare(device, hex, undefined, (s) => logs.push(s));
  await assert.rejects(restore("Resolve"), /confirmation/);
  assert.deepEqual(writes, []);
  await restore("DARP");
  await assert.rejects(restore("DARP"), /confirmation/);
  assert.deepEqual(
    writes,
    Array.from({ length: 62 }, (_, i) => (61 - i) * 2048),
  );
  const expected = new Uint8Array(524288).fill(255);
  expected.fill(37, 131072);
  expected.set(parseUpdate(hex, darp).app);
  assert.deepEqual(flash, expected);
  assert.equal(device.opened, false);
  assert.ok(logs.some((s) => s.includes("state=10")));
  assert.ok(logs.some((s) => s.includes("DOWNLOAD 0x08000000")));
});

test("reject nonblank, unstable, wrong release, changed device and layout", async () => {
  const { device, flash, writes } = mock();
  await assert.rejects(prepare(device, file("v0.1.1")), /file check/);
  await assert.rejects(prepare(mock("unstable").device, hex), /disagree/);
  const restore = await prepare(device, hex);
  flash[131071] = 0;
  await assert.rejects(restore("DARP"), /not blank/);
  await assert.rejects(prepare(device, hex), /not blank/);
  device.configuration.interfaces[0].alternate.interfaceName = "Other";
  await assert.rejects(prepare(device, hex), /layout/);
  device.productName = "Resolve";
  await assert.rejects(prepare(device, hex), /STM32/);
  assert.deepEqual(writes, []);
});

for (const [fault, reason] of Object.entries({
  disconnect: /disconnected/,
  short: /Incomplete/,
  status: /Bootloader error 3/,
  body: /verification failed at 0x8000800/,
  final: /verification failed at 0x8000000/,
}))
  test("stop on " + fault, async () => {
    const { device, writes } = mock(fault);
    const restore = await prepare(device, hex);
    await assert.rejects(restore("DARP"), reason);
    assert.equal(device.opened, false);
    assert.equal(writes.includes(0), fault === "final");
  });
