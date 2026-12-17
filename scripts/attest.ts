// The off-chain reporter: measures every testnet demo asset with our engine and writes the result to AssetGuard.
// Run: npm run attest        (needs .testnet-keys.json "reporter" and registry/testnet.json "guard_contract")
// Run it on a schedule (e.g. every 30 minutes) and attestations never go stale.
import { readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { check } from "../src/verdict.ts";
import { NETWORKS } from "../src/network.ts";
import { attest, readAttestation } from "../src/guard.ts";

const net = NETWORKS.testnet;
const reg = JSON.parse(readFileSync("registry/testnet.json", "utf8"));
const guard: string | undefined = reg.guard_contract;
if (!guard) throw new Error("registry/testnet.json has no guard_contract. Deploy the contract first (see contracts/asset-guard/README.md).");
const keys = JSON.parse(readFileSync(".testnet-keys.json", "utf8"));
if (!keys.reporter) throw new Error(".testnet-keys.json has no reporter key.");
const reporter = Keypair.fromSecret(keys.reporter.secret);

const LIGHT = { green: 0, yellow: 1, red: 2 } as const;
const log: { asset: string; light: string; hash: string }[] = [];

for (const a of reg.assets as { code: string; issuer: string }[]) {
  const v = await check(`${a.code}:${a.issuer}`, net);
  const c = v.facts.controls;
  const age = v.facts.oracle?.freshest_age_hours;
  const hash = await attest(net, guard, reporter, a.code, a.issuer, {
    light: LIGHT[v.light],
    depth_usd: v.facts.depth?.within2pct_usd ?? 0,
    controls: (c?.auth_required ? 1 : 0) | (c?.freezable ? 2 : 0) | (c?.clawback ? 4 : 0),
    price_known: age !== null && age !== undefined,
    price_age_secs: age ? age * 3600 : 0,
  });
  const back = await readAttestation(net, guard, a.code, a.issuer);
  console.log(`${a.code.padEnd(8)} ${v.light.padEnd(7)} tx ${hash}  on-chain: ${back?.light}, fresh=${back?.fresh}`);
  log.push({ asset: a.code, light: v.light, hash });
}

writeFileSync("registry/guard-attestations.json", JSON.stringify({ contract: guard, network: "testnet", written_at: new Date().toISOString(), attestations: log }, null, 2));
console.log("wrote registry/guard-attestations.json");
