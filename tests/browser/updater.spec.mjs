import { test, expect } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { modules } from "../../js/modules.mjs";

const origin = "https://downloads.trilling.test";
const store = "https://www.trilling.test/";
const embed = `<iframe src="${origin}/updater/?embed=1" allow="usb ${origin}"
  style="display:block;width:540px;height:640px;border:0"></iframe>
  <script>
    onmessage = ({origin, data}) => {
      if (origin === "${origin}" && data?.type === "trilling-updater-height")
        document.querySelector("iframe").style.height = data.height + "px";
    };
  </script>`;
const fixture = new URL("../support/device.mjs", import.meta.url);

async function serveFixtures(page) {
  // Use two HTTPS origins with the built site, without contacting the live shop.
  await page.context().route(origin + "/**", (route) => {
    const { pathname } = new URL(route.request().url());
    const file = pathname.endsWith("/") ? pathname + "index.html" : pathname;
    if (!/^\/(updater|js|images|firmware|darp-recovery|darp-check)\//.test(file))
      return route.abort();
    return route.fulfill({
      path: fileURLToPath(new URL("../../_site" + file, import.meta.url)),
      ...(file.endsWith(".mjs") ? { contentType: "text/javascript" } : {}),
    });
  });
  await page.context().route(origin + "/device.mjs", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: readFileSync(fixture, "utf8"),
    }),
  );
  await page.route(store, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<style>iframe{margin:auto}</style>" + embed,
    }),
  );
}

async function open(page, name, scenario = "normal", embedded = true) {
  await serveFixtures(page);
  await page.goto(embedded ? store : origin + "/updater/");
  const ui = embedded ? page.frameLocator("iframe") : page;
  await expect(ui.locator("#module")).toBeVisible();
  await ui.locator("#module").selectOption(name);
  await expect(ui.locator("#connect")).toBeEnabled();
  // Keep the browser's real WebUSB availability and permissions-policy checks.
  // Substitute only the chooser and USB device. Use the actual packaged HEX.
  await ui.locator("body").evaluate(
    async (_, { name, scenario }) => {
      const { modules } = await import("/js/modules.mjs");
      const { parseUpdate } = await import("/js/image.mjs");
      const { mockDevice } = await import("/device.mjs");
      const target = modules.find((m) => m.name === name);
      const old = target.releases.at(-1);
      const image = parseUpdate(await (await fetch("/" + old.file)).text(), target);
      const flash = new Uint8Array(
        target.appLimit ? 512 * 1024 : target.manifest - target.app + target.pageSize,
      ).fill(255);
      flash.set(image.app);
      if (image.manifest) flash.set(image.manifest, target.manifest - target.app);
      if (scenario === "blank") flash.fill(255);
      let attempt = 0;
      navigator.usb.requestDevice = async ({ filters }) => {
        attempt++;
        // A fresh bootloader session after reset retains the programmed flash.
        const sim = (window.sim = mockDevice(target, flash, target.pageSize || 2048));
        const device = sim.device;
        device.serialNumber =
          scenario === "swapped" && attempt > 1 ? "DIFFERENT" : "SIMULATED-ONLY";
        if (scenario === "transient") {
          const send = device.controlTransferOut;
          device.controlTransferOut = (setup, data) => {
            if (setup.request === 1 && setup.value === 2) {
              device.controlTransferOut = send;
              throw new DOMException("Temporary error", "NetworkError");
            }
            return send(setup, data);
          };
        }
        if (
          scenario === "interrupted" ||
          (["retry", "swapped"].includes(scenario) && attempt === 1)
        ) {
          const send = device.controlTransferOut;
          device.controlTransferOut = (setup, data) => {
            if (setup.request === 1 && setup.value === 2)
              throw new DOMException("Device disconnected", "NetworkError");
            return send(setup, data);
          };
        }
        if (name === "DARP") device.productName = "STM32  BOOTLOADER";
        if (scenario === "denied")
          device.open = () => {
            throw new DOMException("Access denied", "SecurityError");
          };
        if (
          !filters.some((f) => f.vendorId === device.vendorId && f.productId === device.productId)
        )
          throw Error("Missing device filter");
        if (scenario === "empty") throw new DOMException("No device selected", "NotFoundError");
        return device;
      };
    },
    { name, scenario },
  );
  return ui;
}

async function shot(page, info, label) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: info.outputPath(label + ".png"), fullPage: true });
}

for (const model of modules.filter((m) => ["DARP", "Resolve"].includes(m.name))) {
  test(model.name + " embedded upgrade, verification and downgrade", async ({ page }, info) => {
    const ui = await open(page, model.name);
    const [latest] = model.releases,
      old = model.releases.at(-1);
    const connect = ui.locator("#connect"),
      install = ui.locator("#program");
    const warning = ui.locator("#downgrade");
    await connect.click();
    await expect(ui.locator("#current-version")).toHaveText(old.version);
    await expect(warning).toBeHidden();
    await shot(page, info, "01-connected");
    await install.click();
    await expect(ui.locator("#verified")).toContainText(
      latest.version + " — Installed and verified.",
    );
    await shot(page, info, "02-installed");
    await ui.locator("#again").click();
    await ui.locator("#module").selectOption(model.name);
    await connect.click();
    await expect(install).toHaveText("Verify and restart");
    await ui.locator("#firmware").selectOption(old.file);
    await expect(warning).toBeVisible();
    await expect(install).toHaveText("Install firmware");
    await ui.locator("#program").scrollIntoViewIfNeeded();
    await expect(ui.locator("#program")).toBeInViewport();
    await shot(page, info, "03-downgrade");
    await ui.locator("#firmware").selectOption(latest.file);
    await expect(warning).toBeHidden();
    await expect(install).toHaveText("Verify and restart");
    await ui.locator("#firmware").selectOption(old.file);
    await expect(warning).toBeVisible();
    await install.click();
    await expect(ui.locator("#verified")).toContainText(old.version + " — Installed and verified.");
  });
}

for (const scenario of ["empty", "denied", "blank"]) {
  test("DARP " + scenario + " shows actionable help without writes", async ({ page }, info) => {
    const ui = await open(page, "DARP", scenario, false);
    await ui.locator("#connect").click();
    await expect(ui.locator("#connect")).toBeEnabled();
    await expect(ui.locator("#program")).toBeDisabled();
    expect(await page.evaluate(() => sim.erased.length + sim.written.length)).toBe(0);
    if (scenario === "empty") await ui.locator("#usb-help summary").click();
    await expect(ui.locator("#report")).toBeHidden();
    await shot(page, info, scenario);
    if (scenario === "blank") {
      await expect(ui.locator("#blank-recovery")).toBeVisible();
      await expect(ui.locator("#connect")).toBeHidden();
      await expect(ui.locator("#instructions")).toBeHidden();
      await expect(ui.locator("#connect-status")).toContainText("Two checks");
      await expect(ui.locator("#restore")).toBeDisabled();
      await ui.locator("#confirm-model").fill("DARP");
      await ui.locator("#restore").click();
      await expect(ui.locator("#verified")).toContainText("Installed and verified", {
        timeout: 15000,
      });
      expect(await page.evaluate(() => sim.erased.length)).toBe(0);
      await expect(ui.locator("#report")).toContainText("Recovery worked");
      await shot(page, info, "recovery-verified");
    } else {
      await expect(ui.locator("#help")).toBeVisible();
      await expect(ui.locator("#help")).toContainText(
        { win32: "WinUSB.sys", linux: "lsusb", darwin: "System Information" }[process.platform],
      );
    }
  });
}

for (const name of ["DARP", "Resolve"]) {
  test(name + " interrupted write offers a complete log after reload", async ({ page }, info) => {
    const ui = await open(page, name, "interrupted");
    await ui.locator("#connect").click();
    await ui.locator("#program").click();
    await expect(ui.locator("#connect")).toHaveText("Reconnect and check");
    await expect(ui.locator("#report")).toBeHidden();
    await shot(page, info, "retry");
    await ui.locator("#connect").click();
    await expect(ui.locator("#restore, #program").filter({ visible: true })).toHaveCount(1);
    if (name === "DARP") {
      await expect(ui.locator("#program")).toHaveText("Resume installation");
      await expect(ui.locator("#firmware")).toBeDisabled();
    }
    await ui.locator("#program").click();
    await expect(ui.locator("#report")).toBeVisible();
    await expect(ui.locator("#connect")).toBeHidden();
    await expect(ui.locator("#install-step")).toBeHidden();
    await expect(ui.locator("#setup")).toBeHidden();
    await expect(ui.locator("#report")).toContainText("send the full log");
    expect(await ui.locator("main").innerText()).not.toMatch(
      /retry|try again|reconnect|recover DARP/i,
    );
    await expect(ui.locator("#program")).toBeDisabled();
    await shot(page, info, "interrupted");
    async function download(selector) {
      const file = page.waitForEvent("download");
      await ui.locator(selector).click();
      return readFileSync(await (await file).path(), "utf8");
    }
    const log = await download("#report a");
    expect(log).toMatch(/Recovery record verified[\s\S]*ERASE[\s\S]*Failed DOWNLOAD[\s\S]*STOP/);
    expect(log).toContain("Recovery reconnect");
    expect(log).not.toContain("SIMULATED-ONLY");
    await page.reload();
    await ui.locator("#previous summary").click();
    expect(await download("#previous a")).toBe(log);
    await shot(page, info, "previous-log");
  });
}

test("Resolve with blank application offers reinstall", async ({ page }, info) => {
  const ui = await open(page, "Resolve", "blank");
  await ui.locator("#connect").click();
  await expect(ui.locator("#connect-status")).toContainText("needs recovery");
  await expect(ui.locator("#program")).toBeEnabled();
  await shot(page, info, "resolve-recovery");
  await ui.locator("#program").click();
  await expect(ui.locator("#verified")).toContainText("Installed and verified");
});

for (const name of ["DARP", "Resolve"]) {
  test(name + " successful recovery offers the combined log", async ({ page }, info) => {
    const ui = await open(page, name, "retry");
    await ui.locator("#connect").click();
    await ui.locator("#program").click();
    await expect(ui.locator("#connect")).toHaveText("Reconnect and check");
    await ui.locator("#connect").click();
    if (name === "DARP") {
      await expect(ui.locator("#program")).toHaveText("Resume installation");
      await expect(ui.locator("#firmware")).toBeDisabled();
    }
    await ui.locator("#program").click();
    await expect(ui.locator("#finished #report")).toContainText("Recovery worked", {
      timeout: 15000,
    });
    const file = page.waitForEvent("download");
    await ui.locator("#report a").click();
    const text = readFileSync(await (await file).path(), "utf8");
    expect(text).toMatch(/Failed DOWNLOAD[\s\S]*Recovery reconnect[\s\S]*Recovery successful/);
    await shot(page, info, "recovered");
  });
}

test("reconnect refuses a different serial without touching flash", async ({ page }) => {
  const ui = await open(page, "DARP", "swapped", false);
  await ui.locator("#connect").click();
  await ui.locator("#program").click();
  await expect(ui.locator("#connect")).toHaveText("Reconnect and check");
  await ui.locator("#connect").click();
  await expect(ui.locator("#report")).toBeVisible();
  expect(await page.evaluate(() => sim.erased.length + sim.written.length)).toBe(0);
});

test("DARP offers the log after an automatic retry", async ({ page }) => {
  const ui = await open(page, "DARP", "transient");
  await ui.locator("#connect").click();
  await ui.locator("#program").click();
  await expect(ui.locator("#finished #report")).toContainText("Recovery worked");
  await expect(ui.locator("#verified")).toContainText("Installed and verified");
});

for (const scenario of ["blank", "partial", "fallback"])
  test("standalone DARP recovery without erasing, " + scenario, async ({ page }) => {
    await serveFixtures(page);
    await page.goto(origin + "/darp-recovery/");
    await expect(page.locator("#setup")).toContainText("even if recovery succeeds");
    await expect(page.locator("#run")).toBeEnabled();
    await page.evaluate(async (scenario) => {
      const { darp, loadRecoveryImage } = await import("/js/recovery-release.mjs");
      const { mockDevice } = await import("/device.mjs");
      const flash = new Uint8Array(512 * 1024).fill(255);
      window.sim = mockDevice(darp, flash, 2048);
      if (scenario !== "blank") {
        const { parseUpdate } = await import("/js/image.mjs");
        const { app } = parseUpdate(await loadRecoveryImage(), darp);
        const offset = scenario === "fallback" ? 1024 : 0x1e800;
        flash.set(app.subarray(offset), offset);
        if (scenario === "fallback") {
          const { device } = window.sim;
          device.open = () => { device.opened = true; };
          device.close = () => { device.opened = false; };
          const send = device.controlTransferOut;
          device.controlTransferOut = (setup, bytes) => {
            if (setup.request === 1 && setup.value === 2 && bytes.length > 128)
              throw new DOMException("Test transfer failure", "NetworkError");
            return send(setup, bytes);
          };
        }
      }
      navigator.usb.requestDevice = async () => window.sim.device;
    }, scenario);
    await page.locator("#run").click();
    await expect(page.locator("#status")).toContainText(scenario === "blank" ? "blank" : "interrupted");
    await expect(page.locator("#confirm")).toBeVisible();
    await expect(page.locator("#restore")).toBeDisabled();
    await page.locator("#name").fill("DARP");
    await page.locator("#restore").click();
    await expect(page.locator("#status")).toContainText("DARP v0.2.0 verified");
    await expect(page.locator("#status")).toContainText("send the file to Trilling");
    await expect(page.locator("#save")).toBeVisible();
    await expect(page.locator("#save")).toHaveText("Download log");
    if (scenario === "fallback") {
      const log = await page.evaluate(() => localStorage.getItem("trilling.darp.recovery.1"));
      expect(log).toContain("Resuming with 256-byte writes");
      expect(log).toContain("Resuming with 128-byte writes");
      expect(log).toContain("Complete installation verified twice");
      expect(await page.evaluate(() => window.sim.written)).toEqual([896,768,640,512,384,256,128,0]);
    }
    expect(await page.evaluate(() => window.sim.erased)).toEqual([]);
  });
