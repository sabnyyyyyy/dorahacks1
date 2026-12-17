// Creates the demo market on Stellar TESTNET so the buy flow can be shown end to end.
// Four issuers mirror the four verdicts the app can give; a maker posts bids and asks.
//   A  freezable only         -> tUSDC, tUSDX   (deep market, green)
//   B  freeze + clawback      -> tBOND          (thin market, yellow)
//   C  approval required      -> tGATED         (cannot be bought directly)
//   D  an unrelated issuer using the SAME code "tUSDC" -> the look-alike (red)
// Secrets are testnet-only and are written to .testnet-keys.json (git-ignored).
// Run: npm run setup:testnet        (safe to re-run: it stops if keys already exist)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Asset, Horizon, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const HORIZON = "https://horizon-testnet.stellar.org";
const server = new Horizon.Server(HORIZON);
const KEYS = ".testnet-keys.json";
const XLM_PER_DOLLAR = 1 / 0.12; // must match NETWORKS.testnet.fixedXlmUsd

if (existsSync(KEYS) && !process.argv.includes("--reset")) {
  console.log(`${KEYS} exists: demo market already created. Use --reset to build a new one.`);
  process.exit(0);
}

const names = ["issuerA", "issuerB", "issuerC", "issuerD", "maker", "fees"] as const;
const kp = Object.fromEntries(names.map((n) => [n, Keypair.random()])) as Record<(typeof names)[number], Keypair>;
writeFileSync(KEYS, JSON.stringify(Object.fromEntries(names.map((n) => [n, { public: kp[n].publicKey(), secret: kp[n].secret() }])), null, 2));

for (const n of names) {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${kp[n].publicKey()}`);
  if (!r.ok) throw new Error(`friendbot failed for ${n}: ${r.status}`);
  console.log("funded", n);
}

async function send(signer: Keypair[], ...ops: any[]) {
  const acct = await server.loadAccount(signer[0].publicKey());
  const b = new TransactionBuilder(acct, { fee: "1000", networkPassphrase: Networks.TESTNET }).setTimeout(60);
  ops.forEach((o) => b.addOperation(o));
  const tx = b.build();
  signer.forEach((s) => tx.sign(s));
  return server.submitTransaction(tx);
}

const A = kp.issuerA, B = kp.issuerB, C = kp.issuerC, D = kp.issuerD, M = kp.maker;
const tUSDC = new Asset("tUSDC", A.publicKey()), tUSDX = new Asset("tUSDX", A.publicKey());
const tBOND = new Asset("tBOND", B.publicKey()), tGATED = new Asset("tGATED", C.publicKey());
const twin = new Asset("tUSDC", D.publicKey());

// issuer flags: 1 auth_required, 2 auth_revocable, 8 clawback_enabled
await send([A], Operation.setOptions({ setFlags: 2 }));
await send([B], Operation.setOptions({ setFlags: 2 | 8 }));
await send([C], Operation.setOptions({ setFlags: 1 | 2 }));
console.log("issuer flags set");

await send([M], ...[tUSDC, tUSDX, tBOND, tGATED, twin].map((a) => Operation.changeTrust({ asset: a })));
await send([C], Operation.setTrustLineFlags({ trustor: M.publicKey(), asset: tGATED, flags: { authorized: true } }));
await send([A], Operation.payment({ destination: M.publicKey(), asset: tUSDC, amount: "2000000" }), Operation.payment({ destination: M.publicKey(), asset: tUSDX, amount: "1000000" }));
await send([B], Operation.payment({ destination: M.publicKey(), asset: tBOND, amount: "200000" }));
await send([C], Operation.payment({ destination: M.publicKey(), asset: tGATED, amount: "50000" }));
await send([D], Operation.payment({ destination: M.publicKey(), asset: twin, amount: "1000" }));
console.log("maker funded with assets");

const px = XLM_PER_DOLLAR.toFixed(7);
const sell = (selling: Asset, buying: Asset, amount: string, price: string) => Operation.manageSellOffer({ selling, buying, amount, price, offerId: "0" });
await send([M],
  // asks: what a buyer pays in XLM
  sell(tUSDC, Asset.native(), "100000", px), sell(tBOND, Asset.native(), "50000", px), sell(tGATED, Asset.native(), "10000", px),
  // bids: what a seller receives (this is the "exit depth" the app measures)
  sell(tUSDX, tUSDC, "500000", "1"), sell(tUSDC, tBOND, "60000", "1"), sell(tUSDC, tGATED, "5000", "1"));
console.log("offers posted");

const entry = (a: Asset, group: string, org: string) => ({ code: a.code, issuer: a.issuer, group, contract: null, home_domain: null, toml_reachable: false, toml_org: org, toml_lists_asset: null });
writeFileSync("registry/testnet.json", JSON.stringify({
  built_at: new Date().toISOString(),
  note: "TESTNET demo market created by scripts/setup-testnet.ts. These assets are fake and have no value.",
  quote: "tUSDC", quote_alt: "tUSDX", fee_address: kp.fees.publicKey(),
  assets: [entry(tUSDC, "stablecoin", "Demo issuer A (freezable)"), entry(tUSDX, "stablecoin", "Demo issuer A (freezable)"), entry(tBOND, "rwa", "Demo issuer B (clawback)"), entry(tGATED, "rwa", "Demo issuer C (approval required)")],
}, null, 2));
console.log("wrote registry/testnet.json. Look-alike issuer for tUSDC:", D.publicKey());
