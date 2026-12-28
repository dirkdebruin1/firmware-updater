import { defineConfig } from "@playwright/test";

export default defineConfig({
  expect: { timeout: 15000 },
  workers: 1,
  use: {
    channel: "chrome",
    viewport: { width: 900, height: 1100 },
    screenshot: "only-on-failure",
  },
});
