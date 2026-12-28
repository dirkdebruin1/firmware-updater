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

async function open(page, name, scenario = "normal", embedded = true) {
  // Use two HTTPS origins with the built site, without contacting the live shop.
  await page.context().route(origin + "/**", route => {
    const { pathname } = new URL(route.request().url());
    const file = pathname.endsWith("/") ? pathname + "index.html" : pathname;
    if (!/^\/(updater|js|images|firmware|darp-recovery|darp-check)\//.test(file)) return route.abort();
    return route.fulfill({ path: fileURLToPath(new URL("../../_site" + file, import.meta.url)),
      ...(file.endsWith(".mjs") ? { contentType: "text/javascript" } : {}) });
  });
  await page.context().route(origin + "/device.mjs", route => route.fulfill({
    contentType: "text/javascript", body: readFileSync(fixture, "utf8")
  }));
  await page.route(store, route => route.fulfill({
    contentType: "text/html", body: '<style>iframe{margin:auto}</style>' + embed
  }));
  await page.goto(embedded ? store : origin + "/updater/");
  const ui = embedded ? page.frameLocator("iframe") : page;
  await expect(ui.locator("#module")).toBeVisible();
  await ui.locator("#module").selectOption(name);
  await expect(ui.locator("#connect")).toBeEnabled();
  // Keep the browser's real WebUSB availability and permissions-policy checks.
  // Substitute only the chooser and USB device. Use the actual packaged HEX.
  await ui.locator("body").evaluate(async (_, { name, scenario }) => {
    const { modules } = await import("/js/modules.mjs");
    const { parseUpdate } = await import("/js/image.mjs");
    const { mockDevice } = await import("/device.mjs");
    const target = modules.find(m => m.name === name);
    const old = target.releases.at(-1);
    const image = parseUpdate(await (await fetch("/" + old.file)).text(), target);
    const flash = new Uint8Array(target.appLimit ? 512 * 1024 : target.manifest - target.app + target.pageSize).fill(255);
    flash.set(image.app);
    if (image.manifest) flash.set(image.manifest, target.manifest - target.app);
    if (scenario === "blank") flash.fill(255);
    navigator.usb.requestDevice = async ({ filters }) => {
      // A fresh bootloader session after reset retains the programmed flash.
      const sim = window.sim = mockDevice(target, flash, target.pageSize || 2048);
      const device = sim.device;
      device.serialNumber = "SIMULATED-ONLY";
      if (scenario === "interrupted") {
        const send = device.controlTransferOut;
        device.controlTransferOut = (setup, data) => {
          if (setup.request === 1 && setup.value === 2)
            throw new DOMException("Device disconnected", "NetworkError");
          return send(setup, data);
        };
      }
      if (name === "DARP") device.productName = "STM32  BOOTLOADER";
      if (scenario === "denied") device.open = () => { throw new DOMException("Access denied", "SecurityError"); };
      if (!filters.some(f => f.vendorId === device.vendorId && f.productId === device.productId))
        throw Error("Missing device filter");
      if (scenario === "empty") throw new DOMException("No device selected", "NotFoundError");
      return device;
    };
  }, { name, scenario });
  return ui;
}

async function shot(page, info, label) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: info.outputPath(label + ".png"), fullPage: true });
}

for (const model of modules.filter(m => ["DARP", "Resolve"].includes(m.name))) {
  test(model.name + " embedded upgrade, verification and downgrade", async ({ page }, info) => {
    const ui = await open(page, model.name);
    const [latest] = model.releases, old = model.releases.at(-1);
    const connect = ui.locator("#connect"), install = ui.locator("#program");
    const warning = ui.locator("#downgrade");
    await connect.click();
    await expect(ui.locator("#current-version")).toHaveText(old.version);
    await expect(warning).toBeHidden();
    await shot(page, info, "01-connected");
    await install.click();
    await expect(ui.locator("#verified")).toContainText(latest.version + " — Installed and verified.");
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
    await shot(page, info, scenario);
    if (scenario === "blank") {
      await expect(ui.locator("#blank-recovery")).toBeVisible();
      await expect(ui.locator("#connect-status")).toContainText("Two checks");
      const popup = page.waitForEvent("popup");
      await ui.locator("#blank-recovery").click();
      const recovery = await popup;
      await expect(recovery.locator("#run")).toBeEnabled();
      await recovery.evaluate(async () => {
        const { mockDevice } = await import("/device.mjs");
        const { modules } = await import("/js/modules.mjs");
        const target = modules.find(m => m.name === "DARP");
        navigator.usb.requestDevice = async () => {
          const sim = window.sim = mockDevice(target, new Uint8Array(524288).fill(255), 2048);
          return sim.device;
        };
      });
      await recovery.locator("#run").click();
      await expect(recovery.locator("#confirm")).toBeVisible();
      await expect(recovery.locator("#restore")).toBeDisabled();
      await shot(recovery, info, "recovery-confirm");
      await recovery.locator("#name").fill("DARP");
      await recovery.locator("#restore").click();
      await expect(recovery.locator("#status")).toContainText("v0.2.0 verified", { timeout: 15000 });
      expect(await recovery.evaluate(() => sim.erased.length)).toBe(0);
      await shot(recovery, info, "recovery-verified");
    } else {
      await expect(ui.locator("#help")).toBeVisible();
      await expect(ui.locator("#help")).toContainText({ win32: "WinUSB.sys", linux: "lsusb", darwin: "System Information" }[process.platform]);
    }
  });
}

for (const name of ["DARP", "Resolve"]) {
  test(name + " interrupted write offers a complete log after reload", async ({ page }, info) => {
    const ui = await open(page, name, "interrupted");
    await ui.locator("#connect").click();
    await ui.locator("#program").click();
    await expect(ui.locator("#report")).toBeVisible();
    await expect(ui.locator("#connect-status")).toContainText("Device disconnected");
    await expect(ui.locator("#program")).toBeDisabled();
    await shot(page, info, "interrupted");
    async function download(selector) {
      const file = page.waitForEvent("download");
      await ui.locator(selector).click();
      return readFileSync(await (await file).path(), "utf8");
    }
    const log = await download("#report a");
    expect(log).toMatch(/Recovery record verified[\s\S]*ERASE[\s\S]*Failed DOWNLOAD[\s\S]*STOP/);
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
