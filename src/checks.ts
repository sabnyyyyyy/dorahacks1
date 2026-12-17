import { getAsset, getIssuersOfCode, getOrderBook, getJson, assetParam, type AssetRecord } from "./horizon.ts";
import { quoteAsset, registryFor, type RegistryAsset } from "./registry.ts";
import type { Network } from "./network.ts";

export interface Controls {
  auth_required: boolean; // issuer must approve each holder first
  freezable: boolean; // issuer can freeze a holder (AUTH_REVOCABLE)
  clawback: boolean; // issuer can take tokens back
  pending_approval: number; // trustlines opened but not approved
  holders: number;
}

export function controlsOf(a: AssetRecord): Controls {
  return {
    auth_required: a.flags.auth_required,
    freezable: a.flags.auth_revocable,
    clawback: a.flags.auth_clawback_enabled,
    pending_approval: a.accounts.unauthorized,
    holders: a.accounts.authorized,
  };
}

export interface Twins {
  other_issuers: number;
  other_trustlines: number;
  capped: boolean; // true if we stopped paging (the real number can be higher)
}

export async function twinsOf(net: Network, code: string, issuer: string): Promise<Twins> {
  const all = await getIssuersOfCode(net, code);
  const others = all.filter((r) => r.asset_issuer !== issuer);
  return {
    other_issuers: others.length,
    other_trustlines: others.reduce((s, r) => s + r.accounts.authorized + r.accounts.unauthorized, 0),
    capped: all.length >= 8 * 200,
  };
}

/** XLM price in USD: fixed on testnet (stated in the UI), else the XLM/quote book on the SDEX. */
export async function xlmUsd(net: Network): Promise<number | null> {
  if (net.fixedXlmUsd) return net.fixedXlmUsd;
  const q = quoteAsset(net);
  try {
    const ob: any = await getJson(`${net.horizon}/order_book?selling_asset_type=native&${assetParam("buying", q.code, q.issuer)}&limit=1`);
    const bid = Number(ob.bids?.[0]?.price), ask = Number(ob.asks?.[0]?.price);
    return bid && ask ? (bid + ask) / 2 : bid || ask || null;
  } catch {
    return null;
  }
}

export interface Depth {
  within2pct_usd: number;
  within5pct_usd: number;
  sources: string[];
  price_assumed_usd: number; // we value at 1.0 for stablecoins and NAV-style funds; see README
}

/** SDEX bid depth: how many dollars of this asset can be sold within 2% / 5% of the best bid. */
export async function exitDepth(net: Network, entry: RegistryAsset): Promise<Depth> {
  const q = quoteAsset(net);
  const xlm = await xlmUsd(net);
  let d2 = 0, d5 = 0;
  const sources: string[] = [];
  const books: [string, "native" | { code: string; issuer: string }, number | null][] = [
    [q.code, q, 1],
    ["XLM", "native", xlm],
  ];
  const altCode = registryFor(net).quote_alt;
  const alt = altCode ? registryFor(net).assets.find((a) => a.code === altCode) : undefined;
  if (alt) books.push([alt.code, alt, 1]);
  for (const [name, counter, cp] of books) {
    if (name === entry.code) continue;
    if (!cp) continue;
    try {
      const ob: any = await getOrderBook(net, entry.code, entry.issuer, counter);
      const bids: [number, number][] = (ob.bids ?? []).map((b: any) => [Number(b.price), Number(b.amount)]);
      if (!bids.length) continue;
      const best = Math.max(...bids.map((b) => b[0]));
      // ignore a book whose price is wildly off $1 (stale or manipulated offers)
      if (Math.abs((best * cp) / 1 - 1) > 0.25) continue;
      for (const [p, a] of bids) {
        if (p >= best * 0.98) d2 += a * p * cp;
        if (p >= best * 0.95) d5 += a * p * cp;
      }
      sources.push(`SDEX ${entry.code}/${name}`);
    } catch {
      /* empty book */
    }
  }
  return { within2pct_usd: Math.round(d2), within5pct_usd: Math.round(d5), sources, price_assumed_usd: 1 };
}

export { getAsset };
