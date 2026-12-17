// Data for the dashboard: what a wallet holds (with a light per asset) and an overview of every listed asset.
// Read-only: only public account data is read; nothing is signed or submitted here.
import { getAccount } from "./horizon.ts";
import { registryFor } from "./registry.ts";
import { BuyError } from "./buy.ts";
import type { Network } from "./network.ts";
import type { Verdict } from "./verdict.ts";

export type CheckFn = (input: string) => Promise<Verdict>;
const MAX_LINES = 40;

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const worstText = (v: Verdict) => (v.findings.find((f) => f.level === "bad") ?? v.findings.find((f) => f.level === "warn"))?.text ?? "Tidak ada peringatan.";
const SEVERITY: Record<string, number> = { red: 0, yellow: 1, green: 2 };

export async function scanWallet(net: Network, account: string, check: CheckFn) {
  if (!/^G[A-Z2-7]{55}$/.test(account)) throw new BuyError("bad_account", "Alamat dompet tidak valid.");
  let acct: any;
  try {
    acct = await getAccount(net, account);
  } catch (e) {
    if ((e as Error).message === "not_found") throw new BuyError("no_account", `Akun ini belum ada di ${net.name}.`);
    throw e;
  }
  const all = (acct.balances as any[]).filter((b) => b.asset_type !== "native" && b.asset_code);
  const rows = await pool(all.slice(0, MAX_LINES), 4, async (b) => {
    const base = { code: b.asset_code as string, issuer: b.asset_issuer as string, balance: b.balance as string };
    try {
      const v = await check(`${base.code}:${base.issuer}`);
      return { ...base, identity: v.identity, light: v.light, can_buy: v.can_buy, reason: worstText(v) };
    } catch {
      return { ...base, identity: "error", light: null, can_buy: false, reason: "Gagal memeriksa aset ini." };
    }
  });
  rows.sort((a, b) => (SEVERITY[a.light ?? ""] ?? -1) - (SEVERITY[b.light ?? ""] ?? -1) || a.code.localeCompare(b.code));
  const native = (acct.balances as any[]).find((b) => b.asset_type === "native");
  return { account, network: net.name, native_balance: native?.balance ?? "0", rows, truncated: all.length > MAX_LINES };
}

export async function overview(net: Network, check: CheckFn) {
  const assets = registryFor(net).assets;
  return pool(assets, 3, async (a) => {
    const base = { code: a.code, issuer: a.issuer, org: a.toml_org, group: a.group };
    try {
      const v = await check(`${a.code}:${a.issuer}`);
      return {
        ...base,
        light: v.light,
        can_buy: v.can_buy,
        can_apply: v.can_apply,
        depth_usd: v.facts.depth?.within2pct_usd ?? null,
        price_age_hours: v.facts.oracle?.freshest_age_hours ?? null,
        reason: worstText(v),
      };
    } catch {
      return { ...base, light: null, can_buy: false, can_apply: false, depth_usd: null, price_age_hours: null, reason: "Gagal memeriksa aset ini." };
    }
  });
}
