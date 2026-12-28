import test from "node:test";
import assert from "node:assert/strict";
import { compatibilityMessage, usbBlockedByPolicy } from "../js/help.mjs";

test("supported browsers including Android can continue", () => {
  assert.equal(compatibilityMessage({ usb: {}, userAgent: "Android" }, true, true), "");
  assert.equal(compatibilityMessage({ usb: {} }, true, false), "");
});

test("iPhone and desktop-mode iPad get computer instructions", () => {
  for (const browser of [{ userAgent: "iPhone" }, { platform: "MacIntel", maxTouchPoints: 5 }]) {
    assert.match(compatibilityMessage(browser, true, true), /iPhone and iPad.*computer/);
  }
});

test("blocked embed is detected even if the USB API exists", () => {
  const policy = { features: () => ["usb"], allowsFeature: (feature) => feature !== "usb" };
  assert.match(compatibilityMessage({ usb: {} }, true, true, policy), /blocked.*new tab/);
  assert.equal(usbBlockedByPolicy({}, policy), true);
  assert.match(compatibilityMessage({}, true, true, policy), /blocked.*new tab/);
  assert.match(compatibilityMessage({}, true, false, policy), /contact support/);
});

test("missing USB and insecure pages have distinct guidance", () => {
  assert.match(compatibilityMessage({}, true, false), /Chrome.*Edge/);
  assert.match(compatibilityMessage({}, true, true), /Chrome.*Edge/);
  assert.match(compatibilityMessage({}, false, false), /HTTPS/);
});

test("embedded Safari gets browser guidance without a new-tab link", () => {
  const safari = { platform: "MacIntel", userAgent: "Version/18.0 Safari/605.1.15" };
  for (const policy of [undefined, { allowsFeature: () => false, features: () => ["camera"] }]) {
    const message = compatibilityMessage(safari, true, true, policy);
    assert.match(message, /Chrome.*Edge/);
    assert.doesNotMatch(message, /new tab/);
    assert.equal(usbBlockedByPolicy(safari, policy), false);
  }
});
