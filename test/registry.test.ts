import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "../src/registry.ts";
import { check } from "../src/verdict.ts";
import { NETWORKS } from "../src/network.ts";

const main = NETWORKS.mainnet;

const FAKE_ISSUER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

test("a bare listed code resolves to its canonical issuer", () => {
  const r = resolve(main, "BENJI");
  assert.equal(r.identity, "canonical");
  assert.equal(r.issuer, "GBHNGLLIE3KWGKCHIKMHJ5HVZHYIK7WTBE4QF5PLAKL4CJGSEU7HZIW5");
});

test("same code with a different issuer is a twin, not canonical", () => {
  assert.equal(resolve(main, `BENJI:${FAKE_ISSUER}`).identity, "twin");
});

test("a code we do not list is 'unlisted', never 'canonical'", () => {
  assert.equal(resolve(main, "NOPE").identity, "unlisted");
});

test("twin and unlisted assets are red and not buyable (no network needed)", async () => {
  for (const input of [`BENJI:${FAKE_ISSUER}`, "NOPE"]) {
    const v = await check(input);
    assert.equal(v.light, "red");
    assert.equal(v.can_buy, false);
  }
});
