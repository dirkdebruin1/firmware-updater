// Shared by Node and the isolated Chrome test origin. No physical USB access.
function check(ok) {
  if (!ok) throw Error("Unexpected simulated DFU state or write to non-erased flash");
}
function equal(actual, expected) {
  if (actual !== expected) throw Error(`Expected ${expected}, got ${actual}`);
}

export function mockDevice(target, flash, size, corruptReadback) {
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
        check([5, 9].includes(state));
        state = 2;
      } else {
        equal(request, 1);
        check([2, 5].includes(state));
        if (data.length === 0) {
          equal(value, 0);
          equal(base, 0);
          if (target.protocol === "stm32f411-rom") equal(state, 5);
          state = 6;
          return { status: "ok", bytesWritten: 0 };
        }
        state = 3;
        if (value === 0) {
          const offset =
            new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(1, true) -
            target.app;
          if (data[0] === 0x21) base = offset;
          else {
            equal(data[0], 0x41);
            erased.push(offset);
            const eraseSize = target.appLimit ? (offset < 65536 ? 16384 : 65536) : size;
            equal(offset % eraseSize, 0);
            flash.fill(255, offset, offset + eraseSize);
          }
        } else {
          const offset = base + (value - 2) * size;
          check(flash.subarray(offset, offset + data.length).every((b) => b === 255));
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
        equal(request, 2);
        check([2, 9].includes(state));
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
