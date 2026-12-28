import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { modules, compareFirmware, releaseLabel } from "../js/modules.mjs";
import { parseUpdate, versionName } from "../js/image.mjs";

test("every bundled release has notes and matches its firmware file", () => {
  for (const target of modules) {
    for (const release of target.releases ?? []) {
      assert.equal(new Date(release.date).toISOString().slice(0, 10), release.date, release.file);
      assert.ok(release.notes?.length && release.notes.every((note) => note.trim()), release.file);
      const hex = readFileSync(new URL("../" + release.file, import.meta.url), "utf8");
      const { app } = parseUpdate(hex, target);
      assert.equal(versionName(target, app), release.version);
      if (release.sha256) {
        assert.equal(createHash("sha256").update(app).digest("hex"), release.sha256);
      }
    }
  }
});

test("dropdown labels include the calendar date without changing version identifiers", () => {
  const release = { version: "Build abc", date: "2026-12-15" };
  assert.equal(releaseLabel("DARP", release), "DARP Build abc · 15 Dec 2026");
  assert.equal(
    releaseLabel("Resolve", { ...release, version: "v0.1.1" }),
    "Resolve v0.1.1 · 15 Dec 2026",
  );
  assert.equal(release.version, "Build abc");
});

const releases = [{ version: "v1.1" }, { version: "Build abc" }];
test("comparison respects release order, including nonnumeric build labels", () => {
  assert.equal(compareFirmware(releases, "v1.1", "v1.1").message, "Already up to date");
  assert.equal(compareFirmware(releases, "Build abc", "v1.1").message, "Update available");
  assert.equal(compareFirmware(releases, "v1.1", "Build abc").message, "Older version selected");
  assert.equal(
    compareFirmware(releases, "Build abc", "Build abc").message,
    "Selected version already installed",
  );
});

test("unknown builds and local files make no assumptions about version order", () => {
  assert.match(compareFirmware(releases, "Unknown", "v1.1").message, /unrecognized/);
  assert.match(compareFirmware(releases, "v1.1", "Unknown").message, /Local file/);
  assert.match(compareFirmware([], "Unknown", "Unknown").message, /Local file/);
});

test("only a known downgrade warns, even when both choices are older than the latest", () => {
  const versions = [{ version: "v2" }, ...releases];
  for (const [installed, selected, expected] of [
    ["v2", "Build abc", true],
    ["v1.1", "Build abc", true],
    ["v1.1", "v1.1", false],
    ["Build abc", "v2", false],
    ["Unknown", "Build abc", false],
    ["v2", "Unknown", false],
  ]) {
    assert.equal(compareFirmware(versions, installed, selected).downgrade, expected);
  }
});
