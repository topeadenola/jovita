import test from "node:test";
import assert from "node:assert";
import { freeSlug, slugify } from "../src/lib/gallerySlug.js";
test("a taken gallery link gets the next free number", () => {
  assert.equal(slugify("PAPA AND FAMILY"), "papa-and-family");
  assert.equal(freeSlug("Papa and Family", []), "papa-and-family");
  assert.equal(freeSlug("Papa and Family", ["papa-and-family"]), "papa-and-family-2");
  assert.equal(freeSlug("Papa and Family", ["papa-and-family", "papa-and-family-2"]), "papa-and-family-3");
  assert.equal(freeSlug("x".repeat(60), ["x".repeat(48)]), "x".repeat(46) + "-2");
  assert.equal(freeSlug("!!!", ["a"]), "");
});
