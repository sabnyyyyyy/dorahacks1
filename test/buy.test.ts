import { test } from "node:test";
import assert from "node:assert/strict";
import { planBuy, BuyError, FEE_BPS } from "../src/buy.ts";
import { NETWORKS } from "../src/network.ts";

const ACCOUNT = "G" + "A".repeat(55);
const FAKE_ISSUER = "G" + "B".repeat(55);

async function refusal(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof BuyError, String(e));
    return e.code;
  }
  assert.fail("expected the buy to be refused");
}

test("mainnet never builds a transaction", async () => {
  assert.equal(await refusal(planBuy(NETWORKS.mainnet, "USDC", ACCOUNT, 10)), "read_only");
});

test("a malformed wallet address or silly amount is refused before any network call", async () => {
  assert.equal(await refusal(planBuy(NETWORKS.testnet, "tUSDC", "nope", 10)), "bad_account");
  assert.equal(await refusal(planBuy(NETWORKS.testnet, "tUSDC", ACCOUNT, 0)), "bad_amount");
  assert.equal(await refusal(planBuy(NETWORKS.testnet, "tUSDC", ACCOUNT, 1_000_000)), "bad_amount");
});

test("a same-code look-alike is refused: no buy button for red assets", async () => {
  assert.equal(await refusal(planBuy(NETWORKS.testnet, `tUSDC:${FAKE_ISSUER}`, ACCOUNT, 10)), "not_canonical");
});

test("the service fee is one flat rate, stated in code", () => {
  assert.equal(FEE_BPS, 20);
});
