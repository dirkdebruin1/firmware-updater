import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { modules, compareFirmware } from "../js/modules.mjs";
import { parseUpdate, versionName } from "../js/image.mjs";

test("every bundled release has notes and matches its firmware file", () => {
  for (const target of modules) {
    for (const release of target.releases ?? []) {
      assert.ok(release.notes?.length && release.notes.every(note => note.trim()), release.file);
      const hex = readFileSync(new URL("../" + release.file, import.meta.url), "utf8");
      const { app } = parseUpdate(hex, target);
      assert.equal(versionName(target, app), release.version);
      if (release.sha256) {
        assert.equal(createHash("sha256").update(app).digest("hex"), release.sha256);
      }
    }
  }
});

const releases = [{ version: "v1.1" }, { version: "Build abc" }];
test("comparison respects release order, including nonnumeric build labels", () => {
  assert.equal(compareFirmware(releases, "v1.1", "v1.1"), "Already up to date");
  assert.equal(compareFirmware(releases, "Build abc", "v1.1"), "Update available");
  assert.equal(compareFirmware(releases, "v1.1", "Build abc"), "Older version selected");
  assert.equal(compareFirmware(releases, "Build abc", "Build abc"), "Selected version already installed");
});

test("unknown builds and local files make no assumptions about version order", () => {
  assert.match(compareFirmware(releases, "Unknown", "v1.1"), /unrecognized/);
  assert.match(compareFirmware(releases, "v1.1", "Unknown"), /Local file/);
  assert.match(compareFirmware([], "Unknown", "Unknown"), /Local file/);
});
