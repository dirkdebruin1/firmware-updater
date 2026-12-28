// Device history is local and advisory. Never use it to authorize an install.
const prefix = "trilling.updater.1.";
const last = prefix + "failure";
const active = prefix + "active";
const interrupted = prefix + "interrupted";

export function previousLog() {
  try {
    const saved = localStorage.getItem(active) || localStorage.getItem(interrupted);
    if (!saved) return localStorage.getItem(last);
    try {
      return JSON.parse(saved).text;
    } catch {
      return saved;
    }
  } catch {
    return null;
  }
}

export function journal(model, browser) {
  let text = "",
    key,
    prior,
    started = false,
    verified = false,
    hadFailure = false;
  function log(message) {
    text += new Date().toISOString() + " " + message + "\n";
    // A storage error after erasing must never interrupt programming.
    if (started && !verified) {
      try {
        localStorage.setItem(active, JSON.stringify({ key, text }));
      } catch {}
    }
  }
  log("Trilling updater 1 · " + model + " · " + browser);
  function save(record) {
    const value = JSON.stringify({ model, ...record, time: Date.now() });
    localStorage.setItem(key, value);
    if (localStorage.getItem(key) !== value) throw Error("Storage verification failed");
  }
  return {
    log,
    text: () => text,
    pending: () => prior?.state === "pending",
    async lookup(serial) {
      key = prior = undefined;
      if (!serial?.trim()) return log("No USB serial supplied");
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(prefix + serial));
      key =
        prefix +
        "device." +
        Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
      try {
        const record = JSON.parse(localStorage.getItem(key));
        if (record?.model === model) prior = record;
      } catch {}
      if (prior?.state === "pending" && !hadFailure) {
        try {
          const saved = JSON.parse(
            localStorage.getItem(active) || localStorage.getItem(interrupted),
          );
          if (saved?.key === key && typeof saved.text === "string") {
            text = saved.text + text;
            hadFailure = true;
          }
        } catch {}
      }
      log(prior ? "Local serial match, previous state " + prior.state : "No local match");
    },
    history() {
      if (!prior) return "";
      return (
        "This browser previously saw the same USB serial on " +
        model +
        (prior.state === "pending" ? " and has no confirmation that the update finished. " : ". ")
      );
    },
    identified(installed) {
      log("Identified " + model + " · " + installed);
      if (key && prior?.state !== "pending") {
        try {
          save({ state: "identified", installed });
        } catch {
          log("History unavailable");
        }
      }
    },
    begin(installed, requested) {
      if (!key) throw Error("No USB serial available. No firmware was erased or written.");
      log("Before erase · " + installed + " → " + requested);
      try {
        localStorage.setItem(active, JSON.stringify({ key, text }));
        if (localStorage.getItem(active) !== JSON.stringify({ key, text }))
          throw Error("Log verification failed");
        save({ state: "pending", installed, requested });
      } catch {
        throw Error(
          "Could not save the recovery record. No firmware was erased or written. Allow site storage and open the updater in a new tab.",
        );
      }
      started = true;
      log("Recovery record verified");
    },
    complete(installed) {
      verified = true;
      log("Verified " + installed);
      try {
        if (key) save({ state: "verified", installed });
        if (started) localStorage.removeItem(active);
        if (prior?.state === "pending") localStorage.removeItem(interrupted);
      } catch {
        log("Could not update local history after verification");
      }
    },
    saveLog() {
      try {
        localStorage.setItem(last, text);
      } catch {}
    },
    failure(error) {
      hadFailure = true;
      log("STOP " + error.name + " " + error.message);
      try {
        if (started || prior?.state === "pending")
          localStorage.setItem(interrupted, JSON.stringify({ key, text }));
        else localStorage.setItem(last, text);
        if (started) localStorage.removeItem(active);
      } catch {}
      started = false;
    },
  };
}
