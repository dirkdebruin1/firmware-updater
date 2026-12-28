import { defineConfig } from "@playwright/test";

export default defineConfig({
  workers: 1,
  use: {
    channel: "chrome",
    viewport: { width: 900, height: 1100 },
    video: { mode: "on", size: { width: 900, height: 1100 } },
    screenshot: "only-on-failure",
    launchOptions: { slowMo: 100 },
  },
});
