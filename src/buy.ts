// Builds an UNSIGNED Stellar transaction. We never hold keys and never submit: the user's wallet signs.
// Rules (also shown on screen): same fee for every asset, no buy for red assets, testnet only.
import { Account, Asset, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { getAccount, getJson } from "./horizon.ts";
import { check as runCheck, type Verdict } from "./verdict.ts";
import { registryFor, resolve } from "./registry.ts";
import { xlmUsd } from "./checks.ts";
import type { Network } from "./network.ts";

export const FEE_BPS = 20; // 0.20%, identical for every asset
export const SLIPPAGE_BPS = 100; // we refuse to fill worse than 1% below the quote

const STROOP = 10_000_000n;
const toStroops = (x: string | number) => BigInt(Math.round(Number(x) * 1e7));
const fmt = (s: bigint) => (Number(s) / 1e7).toFixed(7);

export class BuyError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface BuyPlan {
  kind: "buy" | "apply";
  network: string;
  passphrase: string;
  xdr: string; // unsigned
  summary: {
    spend_xlm: string; // total the wallet pays, fee included
    fee_xlm: string;
    fee_pct: number;
    fee_to: string | null;
    receive_estimate: string;
    receive_min: string;
    asset: string;
    path: string[];
    adds_trustline: boolean;
    xlm_usd_assumed: number;
    expires_in_s: number;
  };
}

const assetOf = (code: string, issuer: string) => new Asset(code, issuer);

export async function planBuy(net: Network, input: string, account: string, usd: number, check: (input: string) => Promise<Verdict> = (i) => runCheck(i, net)): Promise<BuyPlan> {
  if (!net.canBuy) throw new BuyError("read_only", "Jaringan ini hanya-baca. Pembelian hanya tersedia di testnet.");
  if (!/^G[A-Z2-7]{55}$/.test(account)) throw new BuyError("bad_account", "Alamat dompet tidak valid.");
  if (!(usd > 0 && usd <= 1000)) throw new BuyError("bad_amount", "Jumlah harus antara $0 dan $1.000 (testnet).");

  const verdict = await check(input);
  const r = resolve(net, input);
  if (verdict.identity !== "canonical" || !r.entry) throw new BuyError("not_canonical", "Kami tidak membuat transaksi untuk aset yang bukan penerbit kanonik.");
  const entry = r.entry;
  const dest = assetOf(entry.code, entry.issuer);

  let acct: any;
  try {
    acct = await getAccount(net, account);
  } catch (e) {
    if ((e as Error).message === "not_found") throw new BuyError("no_account", "Akun ini belum ada di testnet. Danai dulu lewat friendbot.");
    throw e;
  }
  const hasLine = (acct.balances as any[]).some((b) => b.asset_code === entry.code && b.asset_issuer === entry.issuer);
  const build = (...ops: any[]) => {
    const b = new TransactionBuilder(new Account(account, acct.sequence), { fee: "1000", networkPassphrase: net.passphrase }).setTimeout(300);
    ops.forEach((o) => b.addOperation(o));
    return b.build();
  };
  const base = { network: net.name, passphrase: net.passphrase };

  // Issuer must approve holders first: the only thing we can build is the request (a trustline).
  if (verdict.can_apply) {
    const tx = build(Operation.changeTrust({ asset: dest }));
    return { ...base, kind: "apply", xdr: tx.toXDR(), summary: { spend_xlm: "0", fee_xlm: "0", fee_pct: 0, fee_to: null, receive_estimate: "0", receive_min: "0", asset: entry.code, path: [], adds_trustline: !hasLine, xlm_usd_assumed: net.fixedXlmUsd ?? 0, expires_in_s: 300 } };
  }
  if (!verdict.can_buy || verdict.light === "red") throw new BuyError("not_buyable", "Aset ini merah: kami tidak menyediakan tombol beli.");

  const feeTo = registryFor(net).fee_address;
  if (!feeTo) throw new BuyError("no_fee_address", "Alamat biaya layanan belum diatur.");
  const price = (await xlmUsd(net)) ?? 0;
  if (!price) throw new BuyError("no_price", "Harga XLM tidak tersedia.");

  const spend = toStroops(usd / price); // everything the wallet pays, fee included
  const fee = (spend * BigInt(FEE_BPS)) / 10_000n;
  const send = spend - fee;

  const q: any = await getJson(`${net.horizon}/paths/strict-send?source_asset_type=native&source_amount=${fmt(send)}&destination_assets=${entry.code}:${entry.issuer}`);
  const best = (q._embedded?.records ?? []).sort((a: any, b: any) => Number(b.destination_amount) - Number(a.destination_amount))[0];
  if (!best) throw new BuyError("no_route", "Tidak ada rute di pasar publik untuk jumlah ini.");

  const estimate = toStroops(best.destination_amount);
  const min = (estimate * BigInt(10_000 - SLIPPAGE_BPS)) / 10_000n;
  const path = (best.path as any[]).map((p) => (p.asset_type === "native" ? Asset.native() : assetOf(p.asset_code, p.asset_issuer)));

  const ops: any[] = [];
  if (!hasLine) ops.push(Operation.changeTrust({ asset: dest }));
  ops.push(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: fmt(send), destination: account, destAsset: dest, destMin: fmt(min), path }));
  ops.push(Operation.payment({ destination: feeTo, asset: Asset.native(), amount: fmt(fee) }));
  const tx = build(...ops);

  return {
    ...base,
    kind: "buy",
    xdr: tx.toXDR(),
    summary: {
      spend_xlm: fmt(spend),
      fee_xlm: fmt(fee),
      fee_pct: FEE_BPS / 100,
      fee_to: feeTo,
      receive_estimate: fmt(estimate),
      receive_min: fmt(min),
      asset: entry.code,
      path: path.map((p) => (p.isNative() ? "XLM" : p.getCode())),
      adds_trustline: !hasLine,
      xlm_usd_assumed: price,
      expires_in_s: 300,
    },
  };
}
