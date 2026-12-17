import { readFileSync } from "node:fs";
import type { Network } from "./network.ts";

export interface RegistryAsset {
  code: string;
  issuer: string;
  group: "stablecoin" | "rwa";
  contract: string | null;
  home_domain: string | null;
  toml_reachable: boolean;
  toml_org: string | null;
  toml_lists_asset: boolean | null;
}
export interface Registry {
  quote: string; // the stablecoin we measure exit depth against (USDC on mainnet)
  quote_alt: string | null; // a second stablecoin to measure against (testnet demo only)
  fee_address: string | null; // where the service fee goes (testnet only; mainnet never builds a buy)
  guard_contract: string | null; // AssetGuard contract id (testnet)
  assets: RegistryAsset[];
}

const cache = new Map<string, Registry>();
export function registryFor(net: Network): Registry {
  let r = cache.get(net.name);
  if (!r) {
    const raw = JSON.parse(readFileSync(new URL(`../${net.registryFile}`, import.meta.url), "utf8"));
    r = { quote: raw.quote ?? "USDC", quote_alt: raw.quote_alt ?? null, fee_address: raw.fee_address ?? null, guard_contract: raw.guard_contract ?? null, assets: raw.assets };
    cache.set(net.name, r);
  }
  return r;
}

export const byCode = (net: Network, code: string) => registryFor(net).assets.filter((a) => a.code.toLowerCase() === code.toLowerCase());
export const find = (net: Network, code: string, issuer: string) => registryFor(net).assets.find((a) => a.code === code && a.issuer === issuer);
export const quoteAsset = (net: Network) => registryFor(net).assets.find((a) => a.code === registryFor(net).quote)!;

export type Identity = "canonical" | "twin" | "unlisted";

/** Parse "BENJI" or "BENJI:G...". A bare code resolves to the canonical issuer when we list exactly one. */
export function resolve(net: Network, input: string): { code: string; issuer: string | null; identity: Identity; entry?: RegistryAsset } {
  const [code, issuer] = input.trim().split(":");
  const known = byCode(net, code);
  if (!issuer) {
    if (known.length === 1) return { code: known[0].code, issuer: known[0].issuer, identity: "canonical", entry: known[0] };
    return { code, issuer: null, identity: "unlisted" };
  }
  const hit = find(net, known[0]?.code ?? code, issuer);
  if (hit) return { code: hit.code, issuer, identity: "canonical", entry: hit };
  return { code: known[0]?.code ?? code, issuer, identity: known.length ? "twin" : "unlisted" };
}
