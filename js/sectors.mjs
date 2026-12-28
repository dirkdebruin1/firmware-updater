// The updater writes one application sector at a time. A checkpoint binds
// a single in-flight sector to its board, release and all remaining bytes.
const bounds = [0, 16384, 32768, 49152, 65536, 131072];
const block = 2048;
const sector = (bytes, i) => bytes.subarray(bounds[i], bounds[i + 1]);
export const equal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
export async function digest(bytes) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}
async function outside(bytes, i) {
  const copy = new Uint8Array(bytes);
  sector(copy, i).fill(0);
  return digest(copy);
}

export async function checkpoints(target, serial, store, flash) {
  if (!store || !serial?.trim()) return null;
  const id = await digest(new TextEncoder().encode(target.name + "|" + serial));
  const key = "trilling.sector.1." + id;
  let token = store.getItem(key);
  const prior = token === null ? null : JSON.parse(token);
  const release = target.releases.find((r) => r.sha256 && r.sha256 === prior?.target);
  if (
    token !== null &&
    (!prior ||
      !release ||
      prior.id !== id ||
      ![0, 1, 2, 3, 4].includes(prior.active) ||
      prior.outside !== (await outside(flash, prior.active)))
  ) {
    throw Error("The flash contents do not match the saved recovery record. Contact Trilling.");
  }
  function guard() {
    if (store.getItem(key) !== token)
      throw Error("Recovery record changed. Stop other updater tabs.");
  }
  return {
    release,
    guard,
    async save(bytes, active, target) {
      const value = JSON.stringify({ id, active, target, outside: await outside(bytes, active) });
      guard();
      store.setItem(key, value);
      token = value;
      guard();
    },
    finish() {
      guard();
      store.removeItem(key);
    },
  };
}

export async function programSectors({
  target,
  app,
  flash,
  checkpoint,
  io,
  progress,
  onWriteStart,
  verifyOnly,
  onRetry,
  log,
}) {
  const hash = await digest(app);
  const release = target.releases.find((r) => r.sha256 === hash && r.bytes === app.length);
  if (
    !release ||
    app.length > bounds[5] ||
    app.length % 4 ||
    (checkpoint?.release && checkpoint.release !== release)
  )
    throw Error("Firmware does not match the expected release.");
  checkpoint?.guard();
  if (equal(app, flash.subarray(0, app.length))) {
    checkpoint?.finish();
    progress("Verified", 100, 100);
    return false;
  }
  if (verifyOnly) throw Error("Verification failed. No firmware was written.");
  const goal = new Uint8Array(flash);
  goal.set(app);
  // Discard padding only in a changed final sector, as in the original writer.
  for (let i = 0; i < 5; i++) {
    if (
      bounds[i] < app.length &&
      app.length < bounds[i + 1] &&
      !equal(sector(goal, i), sector(flash, i))
    )
      goal.fill(255, app.length, bounds[i + 1]);
  }
  const body = goal.slice();
  body.fill(255, 0, block);
  let retries = 1;
  let started = false;

  async function replace(i, vectors = false) {
    const start = bounds[i],
      end = bounds[i + 1];
    const expected = vectors ? goal : body;
    for (;;) {
      await checkpoint?.save(flash, i, hash);
      if (!started) {
        await onWriteStart?.();
        started = true;
      }
      checkpoint?.guard();
      try {
        if (!vectors || !equal(sector(flash, 0), sector(body, 0))) {
          if (!sector(flash, i).every((b) => b === 255)) {
            progress("Preparing sector " + i, 20 + i * 13, 100);
            await io.erase(start);
            if (!(await io.scan(start, end)).every((b) => b === 255))
              throw Error("Erase verification failed.");
          }
          for (let offset = end - block; offset >= Math.max(start, block); offset -= block) {
            if (offset >= app.length) continue;
            progress(
              "Installing firmware",
              20 + i * 13 + (12 * (end - offset)) / (end - start),
              100,
            );
            await io.write(offset, app.subarray(offset, offset + block));
          }
          await io.end();
        }
        if (vectors) {
          progress("Checking the installation", 87, 100);
          if (!equal(await io.scan(), body)) throw Error("Body verification failed.");
          await io.write(0, app.subarray(0, block));
          await io.end();
        }
        const data = await io.scan(start, end);
        if (!equal(data, sector(expected, i))) throw Error("Sector verification failed.");
        flash.set(data, start);
        log("Verified " + (vectors ? "startup block" : "sector " + i));
        return;
      } catch (error) {
        // Only retry a transient transport error. Never assume a write failed
        // just because its acknowledgement was lost.
        if (!retries || !io.transient(error)) throw error;
        retries--;
        onRetry?.();
        log("Checking transfer after USB error");
        await io.idle();
        const actual = await io.scan();
        if ((await outside(actual, i)) !== (await outside(flash, i)))
          throw Error("Unexpected flash change.");
        flash = actual;
        if (equal(sector(actual, i), sector(expected, i))) return;
        log("Retrying from sector boundary");
      }
    }
  }
  for (let i = 0; i < 5; i++) {
    if (!equal(sector(flash, i), sector(body, i))) await replace(i);
  }
  await replace(0, true);
  progress("Final verification", 96, 100);
  if (!equal(await io.scan(), goal)) throw Error("DARP verification failed.");
  checkpoint?.finish();
  progress("Verified", 100, 100);
  return true;
}
