// Wrap only the selected device. Record DFU metadata, never firmware or USB identifiers.
export function traced(device, log, blockSize = 2048) {
  let base = 0;
  const hex = (n) => "0x" + n.toString(16).padStart(8, "0");
  return new Proxy(device, {
    get(target, key) {
      const fn = target[key];
      if (typeof fn !== "function") return fn;
      return async (...args) => {
        let label = key;
        const [setup, payload] = args;
        const transfer = key === "controlTransferIn" || key === "controlTransferOut";
        const dfu = transfer && setup.requestType === "class";
        if (dfu) {
          const { request, value } = setup;
          label =
            ["DETACH", "DOWNLOAD", "READ", "STATUS", "CLEAR", "STATE", "ABORT"][request] ??
            "unknown";
          if (request === 1 && value === 0) {
            if (!payload.length) label = "LEAVE DFU";
            else {
              const address = new DataView(payload.buffer, payload.byteOffset).getUint32(1, true);
              if (payload[0] === 0x21) base = address;
              label = (payload[0] === 0x41 ? "ERASE " : "POINTER ") + hex(address);
            }
          } else if (request === 1 || request === 2) {
            label +=
              " " +
              hex(base + (value - 2) * blockSize) +
              " bytes=" +
              (payload.byteLength ?? payload);
          }
        }
        log("> " + label);
        let result;
        try {
          result = await fn.apply(target, args);
        } catch (error) {
          log("Failed " + label + " " + error.name + " " + error.message);
          throw error;
        }
        if (transfer) {
          const { data, status, bytesWritten } = result;
          let info = status + " bytes=" + (data?.byteLength ?? bytesWritten);
          if (dfu && setup.request === 3 && data?.byteLength === 6)
            info +=
              " status=" +
              data.getUint8(0) +
              " state=" +
              data.getUint8(4) +
              " pollMs=" +
              (data.getUint32(0, true) >>> 8);
          if (dfu && setup.request === 5 && data?.byteLength === 1)
            info += " state=" + data.getUint8(0);
          log("< " + info);
        } else log("< OK");
        return result;
      };
    },
  });
}
