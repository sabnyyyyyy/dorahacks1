// Minimal Horizon client: read-only, retries, no dependencies.
import type { Network } from "./network.ts";

export async function getJson<T = any>(url: string, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": "stellar-asset-check" }, signal: AbortSignal.timeout(25_000) });
      if (res.status === 404) throw new Error("not_found");
      if (!res.ok) throw new Error(`http_${res.status}`);
      return (await res.json()) as T;
    } catch (e) {
      last = e;
      if (e instanceof Error && e.message === "not_found") throw e;
      await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

export const assetParam = (prefix: string, code: string, issuer: string) =>
  `${prefix}_asset_type=${code.length <= 4 ? "credit_alphanum4" : "credit_alphanum12"}&${prefix}_asset_code=${code}&${prefix}_asset_issuer=${issuer}`;

export interface AssetRecord {
  asset_code: string;
  asset_issuer: string;
  flags: { auth_required: boolean; auth_revocable: boolean; auth_immutable: boolean; auth_clawback_enabled: boolean };
  accounts: { authorized: number; unauthorized: number; authorized_to_maintain_liabilities: number };
  balances: { authorized: string };
}

export async function getAsset(net: Network, code: string, issuer: string): Promise<AssetRecord | null> {
  const r = await getJson(`${net.horizon}/assets?asset_code=${code}&asset_issuer=${issuer}`);
  return r._embedded?.records?.[0] ?? null;
}

export const getAccount = (net: Network, id: string) => getJson(`${net.horizon}/accounts/${id}`);

/** Every issuer that publishes this asset code, with its trustline counts (paged, capped). */
export async function getIssuersOfCode(net: Network, code: string, maxPages = 8): Promise<AssetRecord[]> {
  const out: AssetRecord[] = [];
  let url = `${net.horizon}/assets?asset_code=${code}&limit=200`;
  for (let i = 0; i < maxPages && url; i++) {
    const p = await getJson(url);
    const recs: AssetRecord[] = p._embedded?.records ?? [];
    if (!recs.length) break;
    out.push(...recs);
    url = p._links?.next?.href ?? "";
  }
  return out;
}

export type Counter = "native" | { code: string; issuer: string };

export async function getOrderBook(net: Network, code: string, issuer: string, counter: Counter) {
  const sell = assetParam("selling", code, issuer);
  const buy = counter === "native" ? "buying_asset_type=native" : assetParam("buying", counter.code, counter.issuer);
  return getJson(`${net.horizon}/order_book?${sell}&${buy}&limit=200`);
}
