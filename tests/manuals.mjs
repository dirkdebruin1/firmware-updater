import test from "node:test";
import assert from "node:assert/strict";
import { manualFor } from "../js/modules.mjs";

test("the closest earlier manual is used until a matching edition is registered", () => {
  const latest = { version: "v3" };
  const earlier = { version: "v1", manual: "first.pdf" };
  const product = { releases: [latest, { version: "v2" }, earlier, { version: "Build abc" }] };
  assert.deepEqual(manualFor(product, latest), {
    pdf: "first.pdf",
    version: "v1",
    notice: "This manual does not yet cover the changes in firmware v3.",
  });
  assert.equal(manualFor(product, earlier).notice, "");
  latest.manual = "third.pdf";
  assert.deepEqual(manualFor(product, latest), { pdf: "third.pdf", version: "v3", notice: "" });
  assert.equal(manualFor(product, product.releases[1]).pdf, "first.pdf");
  assert.equal(manualFor(product, product.releases[3]).pdf, undefined);
  assert.equal(manualFor(product, undefined).notice, "");
});

test("products without firmware show their PDF without a version warning", () => {
  assert.deepEqual(manualFor({ manual: "hardware.pdf" }), {
    pdf: "hardware.pdf",
    version: undefined,
    notice: "",
  });
});
