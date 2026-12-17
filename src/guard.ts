// Talks to the AssetGuard contract on Soroban. Reads are free simulations; writes are signed by the reporter key.
import { Account, Address, Asset, BASE_FEE, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { Network } from "./network.ts";

export const sacId = (net: Network, code: string, issuer: string) => new Asset(code, issuer).contractId(net.passphrase);

const server = (net: Network) => new rpc.Server(net.soroban);

export interface OnChainAttestation {
  contract: string;
  asset_contract: string;
  light: "green" | "yellow" | "red";
  depth_usd: number;
  controls: { auth_required: boolean; freezable: boolean; clawback: boolean };
  price_known: boolean;
  price_age_secs: number;
  attested_at: string; // ISO time
  age_secs: number;
  fresh: boolean;
  max_age_secs: number;
}

const LIGHTS = ["green", "yellow", "red"] as const;

async function simulate(net: Network, contract: string, fn: string, args: xdr.ScVal[] = []) {
  const source = new Account(Keypair.random().publicKey(), "0");
  const tx = new TransactionBuilder(source, { fee: "100000", networkPassphrase: net.passphrase })
    .addOperation(new Contract(contract).call(fn, ...args))
    .setTimeout(30)
    .build();
  const sim: any = await server(net).simulateTransaction(tx);
  if (sim.error) throw new Error(String(sim.error).slice(0, 200));
  return sim.result?.retval ? scValToNative(sim.result.retval) : undefined;
}

/** The attestation stored for a classic asset, or null if none. */
export async function readAttestation(net: Network, guard: string, code: string, issuer: string): Promise<OnChainAttestation | null> {
  const asset = sacId(net, code, issuer);
  const key = new Address(asset).toScVal();
  const [a, maxAge] = await Promise.all([simulate(net, guard, "status", [key]), simulate(net, guard, "max_age")]);
  if (!a) return null;
  const at = Number(a.attested_at);
  const age = Math.max(0, Math.floor(Date.now() / 1000) - at);
  const bits = Number(a.controls);
  return {
    contract: guard,
    asset_contract: asset,
    light: LIGHTS[Number(a.light)] ?? "red",
    depth_usd: Number(a.depth_usd),
    controls: { auth_required: !!(bits & 1), freezable: !!(bits & 2), clawback: !!(bits & 4) },
    price_known: !!a.price_known,
    price_age_secs: Number(a.price_age_secs),
    attested_at: new Date(at * 1000).toISOString(),
    age_secs: age,
    fresh: age <= Number(maxAge),
    max_age_secs: Number(maxAge),
  };
}

export interface AttestInput {
  light: 0 | 1 | 2;
  depth_usd: number;
  controls: number;
  price_known: boolean;
  price_age_secs: number;
}

/** Sign and send one `attest` call as the reporter. Returns the transaction hash. */
export async function attest(net: Network, guard: string, reporter: Keypair, code: string, issuer: string, v: AttestInput): Promise<string> {
  const s = server(net);
  const args = [
    new Address(sacId(net, code, issuer)).toScVal(),
    nativeToScVal(v.light, { type: "u32" }),
    nativeToScVal(BigInt(Math.max(0, Math.round(v.depth_usd))), { type: "i128" }),
    nativeToScVal(v.controls, { type: "u32" }),
    nativeToScVal(v.price_known, { type: "bool" }),
    nativeToScVal(BigInt(Math.max(0, Math.round(v.price_age_secs))), { type: "u64" }),
  ];
  const acct = await s.getAccount(reporter.publicKey());
  let tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: net.passphrase })
    .addOperation(new Contract(guard).call("attest", ...args))
    .setTimeout(60)
    .build();
  tx = await s.prepareTransaction(tx);
  tx.sign(reporter);
  const sent = await s.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("send failed: " + JSON.stringify(sent.errorResult ?? sent));
  for (let i = 0; i < 40; i++) {
    const r = await s.getTransaction(sent.hash);
    if (r.status === "SUCCESS") return sent.hash;
    if (r.status === "FAILED") throw new Error("transaction failed: " + sent.hash);
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  throw new Error("timed out waiting for " + sent.hash);
}
