function isAppleMobile(browser) {
  return (
    /iPhone|iPad|iPod/.test(browser.userAgent) ||
    (browser.platform === "MacIntel" && browser.maxTouchPoints > 1)
  );
}

// A policy can also return false for features the browser doesn't recognize.
export function usbBlockedByPolicy(browser, policy) {
  return Boolean(
    (browser.usb || policy?.features?.().includes("usb")) &&
      policy?.allowsFeature?.("usb") === false,
  );
}

export function compatibilityMessage(browser, secure, embedded, policy) {
  const desktop = "Open this page in Google Chrome or Microsoft Edge on a computer.";
  if (!browser.usb && isAppleMobile(browser)) {
    return "Firmware updates are unavailable on iPhone and iPad. " + desktop;
  }
  if (!secure)
    return "USB access requires a secure connection. Open the HTTPS version of this page.";
  if (usbBlockedByPolicy(browser, policy)) {
    return embedded
      ? "This embedded updater is blocked from accessing USB. Open it in a new tab to connect."
      : "This page blocks USB access. Please contact support.";
  }
  if (browser.usb) return "";
  return "This browser doesn’t provide USB access. " + desktop;
}

// Browser platform hints choose guidance only. WebUSB cannot inspect OS settings.
export function usbHelp(target, browser = navigator) {
  const platform = browser.userAgentData?.platform || browser.platform || "";
  const hex = (id) => id.toString(16).padStart(4, "0");
  const vendor = hex(target.usb.vendorId),
    product = hex(target.usb.productId);
  const common =
    "Close other apps and tabs that may be using the module. Reconnect in update mode with a USB data cable directly to your computer. Look for “" +
    target.product +
    "” (" +
    vendor +
    ":" +
    product +
    ").";
  if (/^win/i.test(platform)) {
    return (
      common +
      "\n\nWindows — In Device Manager, unplug and reconnect the module to identify its entry. Under Properties → Driver → Driver Details, look for WinUSB.sys. If missing, ask your administrator or module supplier for a compatible WinUSB driver. Other devices can share this USB ID."
    );
  }
  if (/^linux/i.test(platform)) {
    return (
      common +
      "\n\nLinux — Check detection in a terminal with lsusb -d " +
      vendor +
      ":" +
      product +
      ". If listed, check USB permissions. On systems using plugdev, ask your administrator to confirm your group membership and add this rule in /etc/udev/rules.d/70-module.rules if needed:\n\n" +
      'SUBSYSTEM=="usb", ATTR{idVendor}=="' +
      vendor +
      '", ATTR{idProduct}=="' +
      product +
      '", GROUP="plugdev", MODE="0660"' +
      "\n\nThis applies to all devices with this USB ID. Reload udev rules and reconnect. Sign out and back in if group membership changed."
    );
  }
  if (/^mac/i.test(platform)) {
    return (
      common +
      "\n\nmacOS — Unlock your Mac and allow the USB accessory if prompted. Check System Information → USB. If the module is missing, try another cable or port."
    );
  }
  return common;
}
