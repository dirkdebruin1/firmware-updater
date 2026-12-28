import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { modules } from "../js/modules.mjs";
import { parseUpdate } from "../js/image.mjs";
import { prepare, prepareRecovery } from "../darp-recovery/recover.mjs";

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
          assert.ok(data.length > 0 && data.length <= 512);
          assert.ok(flash.subarray(base, base + data.length).every((b) => b === 255));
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
  const { restore } = await prepareRecovery(device, hex, undefined, (s) => logs.push(s));
  await assert.rejects(restore("Resolve"), /confirmation/);
  assert.deepEqual(writes, []);
  await restore("DARP");
  await assert.rejects(restore("DARP"), /confirmation/);
  assert.deepEqual(
    writes,
    Array.from({ length: 247 }, (_, i) => (246 - i) * 512),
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
  await assert.rejects(prepareRecovery(device, file("v0.1.1")), /file check/);
  await assert.rejects(prepareRecovery(mock("unstable").device, hex), /disagree/);
  const { restore } = await prepareRecovery(device, hex);
  flash[131071] = 0;
  await assert.rejects(restore("DARP"), /verification failed/);
  await assert.rejects(prepareRecovery(device, hex), /not blank/);
  device.configuration.interfaces[0].alternate.interfaceName = "Other";
  await assert.rejects(prepareRecovery(device, hex), /layout/);
  device.productName = "Resolve";
  await assert.rejects(prepareRecovery(device, hex), /STM32/);
  assert.deepEqual(writes, []);
});

for (const [fault, reason] of Object.entries({
  disconnect: /disconnected/,
  short: /not idle/,
  status: /Bootloader error 3/,
  body: /verification failed at 0x8000800/,
  final: /verification failed at 0x8000000/,
}))
  test("stop on " + fault, async () => {
    const { device, writes } = mock(fault);
    const { restore } = await prepareRecovery(device, hex);
    await assert.rejects(restore("DARP"), reason);
    assert.equal(device.opened, false);
    assert.equal(writes.includes(0), fault === "final");
  });

const { app } = parseUpdate(hex, darp);
for (const offset of [0x1e800, 0x1e000, 0x1ec00, 512]) {
  test("resume an exact suffix at " + offset, async () => {
    const { device, flash, writes } = mock();
    flash.set(app.subarray(offset), offset);
    const logs = [];
    const { restore, resumed } = await prepareRecovery(device, hex, undefined, (line) => logs.push(line));
    assert.ok(resumed);
    if (offset === 0x1e800) {
      assert.match(logs.join("\n"), /Before recovery .*initial DFU state 10/);
      assert.ok(logs.join("\n").includes("CRC32 (128 KiB): 0x3FA1BCE7"));
      assert.ok(logs.includes("Verified existing firmware bytes: 1136"));
      assert.ok(logs.includes("Next write address 0x0801e600"));
    }
    assert.deepEqual(writes, []);
    await restore("DARP");
    assert.equal(logs.filter((line) => line.startsWith("> READ ")).length, 8 * 64);
    assert.ok(logs.some((line) => line.startsWith("After recovery") &&
      line.includes("Exact application match: v0.2.0") && line.includes("0xD8250C93")));
    assert.deepEqual(writes, Array.from({ length: offset / 512 }, (_, i) => offset - 512 * (i + 1)));
    assert.deepEqual(flash.subarray(0, app.length), app);
    assert.ok(flash.subarray(131072).every((b) => b === 37));
  });
}

test("reject damaged suffix, missing block, partial block and startup data", async () => {
  for (const change of [
    (flash) => (flash[125000] ^= 1),
    (flash) => flash.fill(255, 124928, 125440),
    (flash) => flash.fill(255, 122880, 123100),
    (flash) => flash.set(app.subarray(0, 512)),
    (flash) => flash.set(app),
  ]) {
    const { device, flash, writes } = mock();
    flash.set(app.subarray(122880), 122880);
    change(flash);
    await assert.rejects(prepareRecovery(device, hex), /blocked/);
    assert.deepEqual(writes, []);
  }
});

test("reject even a valid suffix if it changes after the first check", async () => {
  const { device, flash, writes } = mock();
  flash.set(app.subarray(0x1e800), 0x1e800);
  const { restore } = await prepareRecovery(device, hex);
  flash.set(app.subarray(0x1e000), 0x1e000);
  await assert.rejects(restore("DARP"), /verification failed/);
  assert.deepEqual(writes, []);
});

test("disconnect stops immediately and a fresh session skips the first write", async () => {
  const first = mock();
  const send = first.device.controlTransferOut;
  first.device.controlTransferOut = (setup, data) => {
    if (setup.request === 1 && setup.value === 2 && first.writes.length === 1) {
      first.device.opened = false;
      throw new DOMException("A transfer error has occurred.", "NetworkError");
    }
    return send(setup, data);
  };
  const plan = await prepareRecovery(first.device, hex);
  await assert.rejects(plan.restore("DARP"), /transfer error/);
  assert.deepEqual(first.writes, [0x1ec00]);
  const next = mock();
  next.flash.set(first.flash);
  const retry = await prepareRecovery(next.device, hex);
  assert.ok(retry.resumed);
  await retry.restore("DARP");
  assert.equal(next.writes[0], 0x1ea00);
  assert.deepEqual(next.flash.subarray(0, app.length), app);
});

test("log both CRCs on unstable reads without writing or retrying", async () => {
  const { device, writes } = mock("unstable");
  const logs = [];
  await assert.rejects(prepareRecovery(device, hex, undefined, (line) => logs.push(line)), /disagree/);
  assert.match(logs.join("\n"), /Different bytes: 1\nFirst CRC32: .*\nSecond CRC32:/);
  assert.equal(logs.filter((line) => line.startsWith("> READ ")).length, 128);
  assert.deepEqual(writes, []);
});

// Inject faults at the USB boundary. Each scenario starts near the end of
// recovery so we can inspect every attempted address and verification pass.
function interrupted(offset, failures) {
  const { device, flash, writes } = mock();
  flash.set(app.subarray(offset), offset);
  const logs = [], attempts = [];
  let base, fault, scans = 0;
  const send = device.controlTransferOut;
  const read = device.controlTransferIn;
  device.controlTransferOut = (setup, data) => {
    if (setup.request === 1 && setup.value === 0)
      base = new DataView(data.buffer).getUint32(1, true) - darp.app;
    if (setup.request === 1 && setup.value === 2) {
      attempts.push([base, data.length, scans]);
      fault = failures.shift();
      if (fault === "busy") {
        send(setup, data);
        throw new DOMException("Pending download", "NetworkError");
      }
      if (fault === "stall") return { status: "stall", bytesWritten: 0 };
      if (fault === "partial") flash.set(data.subarray(0, 64), base);
      if (fault === "other") flash[8192] ^= 1;
      if (fault === "committed") {
        send(setup, data);
        read({ request: 3 }, 6);
        read({ request: 3 }, 6);
      }
      if (fault) throw new DOMException("A transfer error has occurred.", "NetworkError");
    }
    return send(setup, data);
  };
  device.controlTransferIn = (setup, length) => {
    if (fault === "unresponsive" && setup.request === 5)
      throw new DOMException("No response", "NetworkError");
    const result = read(setup, length);
    if (setup.request === 2 && setup.value === 2) {
      scans++;
      if (fault === "unstable" && scans === 6) result.data.setUint8(0, 0);
    }
    return result;
  };
  async function run() {
    const plan = await prepareRecovery(device, hex, undefined, (line) => logs.push(line));
    await plan.restore("DARP");
  }
  return { run, flash, attempts, writes, logs };
}

test("step down twice after matching readbacks and verify before vectors", async () => {
  const t = interrupted(1024, ["network", "stall"]);
  await t.run();
  assert.deepEqual(t.attempts.slice(0, 3), [[512, 512, 4], [768, 256, 6], [896, 128, 8]]);
  assert.deepEqual(t.writes, [896, 768, 640, 512, 384, 256, 128, 0]);
  assert.deepEqual(t.attempts.at(-1), [0, 128, 10]);
  assert.deepEqual(t.flash.subarray(0, app.length), app);
  assert.deepEqual(t.logs.filter((s) => s.startsWith("Resuming")), [
    "Resuming with 256-byte writes at 0x08000300",
    "Resuming with 128-byte writes at 0x08000380",
  ]);
});

test("do not rewrite a committed block after a lost response", async () => {
  const t = interrupted(1024, ["committed"]);
  await t.run();
  assert.deepEqual(t.writes, [512, 256, 0]);
  assert.deepEqual(t.flash.subarray(0, app.length), app);
});

test("subdivide failed startup write, then verify the extended body again", async () => {
  const t = interrupted(512, ["network"]);
  await t.run();
  assert.deepEqual(t.attempts, [[0, 512, 6], [256, 256, 8], [0, 256, 10]]);
  assert.deepEqual(t.flash.subarray(0, app.length), app);
});

test("lost response on committed startup block triggers verification only", async () => {
  const t = interrupted(512, ["committed"]);
  await t.run();
  assert.deepEqual(t.writes, [0]);
  assert.ok(t.logs.some((s) => s.startsWith("After recovery")));
});

test("bounded retries stop on the third failed write", async () => {
  const t = interrupted(1024, ["network", "network", "network"]);
  await assert.rejects(t.run(), /smallest write/);
  assert.deepEqual(t.attempts.map((a) => a[1]), [512, 256, 128]);
  assert.deepEqual(t.writes, []);
});

for (const [fault, reason] of Object.entries({
  partial: /Unexpected flash change/,
  other: /Unexpected flash change/,
  unstable: /disagree/,
  busy: /not idle/,
  unresponsive: /No response/,
})) {
  test("no further downloads after " + fault + " fallback check", async () => {
    const t = interrupted(1024, [fault]);
    await assert.rejects(t.run(), reason);
    assert.equal(t.attempts.length, 1);
    assert.ok(!t.writes.includes(0));
  });
}

test("resume a previous 128-byte session with no overlap", async () => {
  const t = interrupted(896, []);
  await t.run();
  assert.deepEqual(t.attempts, [[512, 384, 4], [0, 512, 6]]);
  assert.deepEqual(t.flash.subarray(0, app.length), app);
});

test("main updater gets a callable for blank boards only", async () => {
  const { device, flash, writes } = mock();
  const run = await prepare(device, hex);
  assert.equal(typeof run, "function");
  flash.set(app.subarray(0x1e800), 0x1e800);
  await assert.rejects(prepare(device, hex), /not blank/);
  assert.deepEqual(writes, []);
});
