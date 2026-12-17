// Creates the reporter key (the only address allowed to write attestations) and funds it on testnet.
// The secret goes into .testnet-keys.json, which is git-ignored. Run: node scripts/make-reporter.ts
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";

const FILE = ".testnet-keys.json";
const keys = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};
if (keys.reporter) {
  console.log("reporter already exists:", keys.reporter.public);
  process.exit(0);
}
const kp = Keypair.random();
const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
if (!r.ok) throw new Error("friendbot failed: " + r.status);
keys.reporter = { public: kp.publicKey(), secret: kp.secret() };
writeFileSync(FILE, JSON.stringify(keys, null, 2));
console.log("reporter funded:", kp.publicKey());
