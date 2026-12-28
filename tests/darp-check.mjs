import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { diagnose } from "../darp-check/check.mjs";
import { modules } from "../js/modules.mjs";
import { parseUpdate } from "../js/image.mjs";

const darp = modules.find((m) => m.name === "DARP");
const blank = () => new Uint8Array(131072).fill(255);
function mock(first, second = first, state = 2) {
  const alternate = {
    alternateSetting: 0,
    interfaceClass: 254,
    interfaceSubclass: 1,
    interfaceProtocol: 2,
    interfaceName: "@Internal Flash  /0x08000000/04*016Kg,01*064Kg,03*128Kg",
  };
  let pass = 0,
    uploads = 0,
    aborts = 0;
  return {
    ...darp.usb,
    productName: "STM32  BOOTLOADER",
    configuration: { interfaces: [{ interfaceNumber: 0, alternate }] },
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async claimInterface(n) {
      assert.equal(n, 0);
    },
    controlTransferOut({ request, value }, data) {
      // Allow only status cleanup and the exact read pointer.
      assert.equal(value, 0);
      if (request === 4) {
        assert.equal(state, 10);
        assert.equal(data.length, 0);
        state = 2;
      } else if (request === 6) {
        state = 2;
        assert.equal(data.length, 0);
        aborts++;
      } else {
        assert.equal(request, 1);
        assert.deepEqual([...data], [0x21, 0, 0, 0, 8]);
        pass++;
      }
      return { status: "ok", bytesWritten: data.length };
    },
    controlTransferIn({ request, value }, length) {
      let bytes = new Uint8Array(length);
      if (request === 5) bytes[0] = state;
      else if (request === 3) bytes[4] = 5;
      else {
        assert.equal(request, 2);
        assert.equal(value, 2 + (uploads % 64));
        assert.equal(length, 2048);
        const start = (value - 2) * length;
        bytes = (pass === 1 ? first : second).slice(start, start + length);
        uploads++;
      }
      return { status: "ok", data: new DataView(bytes.buffer) };
    },
    stats() {
      return [pass, uploads, aborts, this.opened];
    },
  };
}

for (const release of darp.releases) {
  test(
    "read-only check recognizes " + release.version + " with unused trailing flash",
    async () => {
      const bytes = blank();
      bytes.set(
        parseUpdate(readFileSync(new URL("../" + release.file, import.meta.url), "utf8"), darp).app,
      );
      bytes[bytes.length - 1] = 37;
      const device = mock(bytes);
      const result = await diagnose(device);
      assert.ok(result.includes("Exact application match: " + release.version));
      assert.deepEqual(device.stats(), [2, 128, 4, false]);
      bytes[0] ^= 1;
      assert.match(await diagnose(mock(bytes)), /Startup values differ/);
    },
  );
}

test("erased, zeroed and inconsistent reads are distinguished", async () => {
  const zero = blank().fill(0);
  assert.match(await diagnose(mock(blank())), /all FF/);
  assert.match(await diagnose(mock(zero)), /all zeros/);
  const mismatch = await diagnose(mock(blank(), zero));
  assert.match(mismatch, /Reads disagree/);
  assert.doesNotMatch(mismatch, /erased|Exact application match/);
});

test("wrong product, unexpected layout and truncated reads stop safely", async () => {
  const wrong = mock(blank());
  wrong.productName = "Other device";
  await assert.rejects(diagnose(wrong), /Select the STM32/);
  assert.equal(wrong.opened, undefined);
  const layout = mock(blank());
  layout.configuration.interfaces[0].alternate.interfaceName = "Other layout";
  await assert.rejects(diagnose(layout), /Unexpected memory/);
  assert.deepEqual(layout.stats(), [0, 0, 0, false]);
  const short = mock(blank().subarray(0, 65536));
  await assert.rejects(diagnose(short), /Incomplete USB/);
  assert.equal(short.opened, false);
});

test("recover DFU error and idle transfer states before reading", async () => {
  for (const state of [10, 5, 9]) {
    const device = mock(blank(), undefined, state);
    const result = await diagnose(device);
    assert.ok(result.includes("Initial DFU state: " + state));
    assert.deepEqual(device.stats(), [2, 128, state === 10 ? 4 : 5, false]);
  }
});

test("persistent error or an active operation stops before the read pointer", async () => {
  for (const state of [0, 1, 3, 4, 6, 7, 8, 10, 255]) {
    const device = mock(blank(), undefined, state);
    const commands = [];
    device.controlTransferOut = ({ request }) => {
      commands.push(request);
      return { status: "ok", bytesWritten: 0 };
    };
    await assert.rejects(diagnose(device), /not idle/);
    assert.deepEqual(commands, state === 10 ? [4] : []);
    assert.deepEqual(device.stats(), [0, 0, 0, false]);
  }
});
