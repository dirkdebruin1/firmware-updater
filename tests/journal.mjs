import test from "node:test";
import assert from "node:assert/strict";
import { journal, previousLog } from "../js/journal.mjs";
import { traced } from "../js/trace.mjs";

test("device history, pending records, failure and verification", async (t) => {
  const values = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      setItem: (k, v) => values.set(k, v),
      getItem: (k) => values.get(k),
      removeItem: (k) => values.delete(k),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  const a = journal("DARP", "test");
  assert.throws(() => a.begin("v1", "v2"), /serial/);
  await a.lookup("test-private-serial");
  a.identified("v1");
  a.begin("v1", "v2");
  a.log("ERASE");
  assert.match(previousLog(), /ERASE/);
  a.failure(Error("disconnect"));
  assert.match(previousLog(), /STOP Error disconnect/);
  assert.doesNotMatch(JSON.stringify([...values]), /test-private-serial/);
  const b = journal("DARP", "test");
  await b.lookup("different");
  assert.equal(b.history(), "");
  await b.lookup("test-private-serial");
  assert.match(b.history(), /no confirmation/);
  b.identified("v1");
  b.begin("v1", "v2");
  b.complete("v2");
  const c = journal("DARP", "test");
  await c.lookup("test-private-serial");
  assert.doesNotMatch(c.history(), /no confirmation/);
  assert.match(c.history(), /previously/);
  localStorage.getItem = () => null;
  assert.throws(() => c.begin("v2", "v1"), /No firmware was erased/);
});

test("DFU trace separates erase, pointer, data and restart for both block sizes", async () => {
  for (const size of [1024, 2048]) {
    const lines = [];
    const usb = traced(
      {
        controlTransferOut(setup, data) {
          return { status: "ok", bytesWritten: data.length };
        },
      },
      (line) => lines.push(line),
      size,
    );
    const send = (value, ...data) =>
      usb.controlTransferOut({ requestType: "class", request: 1, value }, Uint8Array.of(...data));
    await send(0, 0x21, 0, 0, 0, 8);
    await send(0, 0x41, 0, 0x40, 0, 8);
    await send(3, 1, 2, 3);
    await send(0);
    assert.deepEqual(
      lines.filter((s) => s.startsWith(">")),
      [
        "> POINTER 0x08000000",
        "> ERASE 0x08004000",
        "> DOWNLOAD 0x" + (0x08000000 + size).toString(16).padStart(8, "0") + " bytes=3",
        "> LEAVE DFU",
      ],
    );
  }
});

test("sharing is optional, uses the entire log and retains download on rejection", async (t) => {
  const { offerLog } = await import("../js/share.mjs");
  const link = {},
    share = {},
    hint = {};
  const container = {
    querySelector: (s) => (s === "button" ? share : s === "output" ? hint : link),
  };
  const full = "trace\n".repeat(30000);
  offerLog(container, full, "report.txt");
  assert.equal(share.hidden, true);
  assert.equal(await (await fetch(link.href)).text(), full);
  const old = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let sent;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      canShare: () => true,
      share: ({ files }) => {
        sent = files[0];
        throw Error("blocked");
      },
    },
  });
  t.after(() => {
    Object.defineProperty(globalThis, "navigator", old);
    URL.revokeObjectURL(link.href);
  });
  offerLog(container, full, "report.txt");
  assert.equal(share.hidden, false);
  assert.equal(sent, undefined);
  await share.onclick();
  assert.equal(await sent.text(), full);
  assert.match(hint.textContent, /Download/);
  assert.equal(await (await fetch(link.href)).text(), full);
});

test("reload joins interrupted and recovered logs only for the matching device", async (t) => {
  const values = new Map();
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      setItem: (k, v) => values.set(k, v),
      getItem: (k) => values.get(k),
      removeItem: (k) => values.delete(k),
    },
  });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else delete globalThis.localStorage;
  });
  const a = journal("DARP", "test");
  await a.lookup("first-serial");
  a.begin("v1", "v2");
  a.failure(Error("original failure"));
  const b = journal("DARP", "test");
  await b.lookup("different-serial");
  assert.doesNotMatch(b.text(), /original failure/);
  const c = journal("DARP", "test");
  await c.lookup("first-serial");
  c.begin("blank", "v2");
  c.complete("v2");
  c.saveLog();
  assert.match(previousLog(), /original failure[\s\S]*Verified v2/);
  assert.doesNotMatch(previousLog(), /first-serial/);
});
