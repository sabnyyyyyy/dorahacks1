import { getAsset, controlsOf, twinsOf, exitDepth, type Controls, type Twins, type Depth } from "./checks.ts";
import { resolve, type Identity } from "./registry.ts";
import { NETWORKS, type Network } from "./network.ts";
import { oracleFor, type OracleReading } from "./oracle.ts";

export type Level = "ok" | "warn" | "bad" | "na"; // "na" = not checked yet; never changes the light
export interface Finding {
  key: "identity" | "controls" | "exit" | "price";
  level: Level;
  code: string; // stable machine-readable reason
  text: string; // plain language (Indonesian)
}
export interface Verdict {
  network: string;
  asset: string;
  issuer: string | null;
  identity: Identity;
  light: "green" | "yellow" | "red";
  can_buy: boolean; // false when the issuer must approve you first, or the asset is not the canonical one
  can_apply: boolean; // canonical asset whose issuer must approve each holder: we can only build a trustline request
  findings: Finding[];
  facts: { controls?: Controls; twins?: Twins; depth?: Depth; oracle?: OracleReading };
  checked_at: string;
  sources: string[];
}

const usd = (n: number) => "$" + n.toLocaleString("en-US");

// Thresholds are our own, documented in README ("How the light is decided"). They are not industry standards.
export const DEPTH_BAD_USD = 10_000;
export const DEPTH_WARN_USD = 250_000;
export const PRICE_FRESH_HOURS = 1; // newer than this: ok
export const PRICE_STALE_HOURS = 24; // older than this: bad

export async function check(input: string, net: Network = NETWORKS.mainnet): Promise<Verdict> {
  const r = resolve(net, input);
  const findings: Finding[] = [];
  const sources = ["Horizon /assets", "Horizon /order_book", ...(net.oracles ? ["Soroban RPC SEP-40 (RedStone, Reflector)"] : []), net.registryFile];
  const base = { network: net.name, asset: r.code, issuer: r.issuer, identity: r.identity, checked_at: new Date().toISOString(), sources };

  // 1. Is this the asset we think it is?
  if (r.identity !== "canonical" || !r.issuer || !r.entry) {
    findings.push({
      key: "identity",
      level: "bad",
      code: r.identity === "twin" ? "same_code_other_issuer" : "unlisted",
      text:
        r.identity === "twin"
          ? `Kode ${r.code} ini bukan dari penerbit yang kami rujuk. Ada aset berkode sama dari penerbit lain.`
          : `Aset ini tidak ada di daftar kanonik kami. Bukan berarti palsu, tapi kami tidak bisa menjaminnya.`,
    });
    return { ...base, light: "red", can_buy: false, can_apply: false, findings, facts: {} };
  }

  const entry = r.entry;
  const [rec, twins] = await Promise.all([getAsset(net, entry.code, entry.issuer), twinsOf(net, entry.code, entry.issuer)]);
  if (!rec) throw new Error(`Horizon has no record of ${entry.code}:${entry.issuer}`);
  const controls = controlsOf(rec);
  const [depth, oracle] = await Promise.all([exitDepth(net, entry), net.oracles ? oracleFor(entry.contract) : Promise.resolve({ listed_in: [], feeds: [], freshest_age_hours: null, errors: [] } as OracleReading)]);

  findings.push({
    key: "identity",
    level: "ok",
    code: "canonical",
    text:
      `Penerbit cocok dengan daftar kanonik` +
      (entry.toml_org ? ` (${entry.toml_org}).` : ".") +
      (twins.other_issuers > 0 ? ` Ada ${twins.other_issuers}${twins.capped ? "+" : ""} aset lain berkode ${entry.code} dari penerbit berbeda; pastikan penerbit di atas.` : ""),
  });

  // 2. What can the issuer do to your tokens?
  const cl = controls.clawback ? "menarik token Anda (clawback)" : null;
  const fz = controls.freezable ? "membekukan token Anda" : null;
  const can = [fz, cl].filter(Boolean).join(" dan ");
  findings.push({
    key: "controls",
    level: controls.clawback || controls.auth_required ? "warn" : "ok",
    code: controls.auth_required ? "needs_approval" : controls.clawback ? "clawback" : controls.freezable ? "freezable" : "no_controls",
    text:
      (controls.auth_required
        ? `Penerbit harus menyetujui Anda dulu sebelum bisa memegang aset ini (${controls.pending_approval.toLocaleString("en-US")} akun masih menunggu). `
        : "") +
      (can ? `Penerbit bisa ${can}.` : "Penerbit tidak punya kontrol bekukan atau tarik atas token ini."),
  });

  // 3. Could you sell it again?
  const d = depth.within2pct_usd;
  findings.push({
    key: "exit",
    level: d < DEPTH_BAD_USD ? "bad" : d < DEPTH_WARN_USD ? "warn" : "ok",
    code: d < DEPTH_BAD_USD ? "no_exit" : d < DEPTH_WARN_USD ? "thin_exit" : "ok_exit",
    text:
      d < DEPTH_BAD_USD
        ? `Hampir tidak ada pembeli di pasar publik Stellar (sekitar ${usd(d)} dalam selisih harga 2%).`
        : `Sekitar ${usd(d)} bisa dijual dalam selisih harga 2% di pasar publik (SDEX).`,
  });

  // 4. Is there a price feed that is recent enough to trust? (SEP-40 oracles via Soroban RPC)
  const age = oracle.freshest_age_hours;
  const hrs = (h: number) => (h < 1 ? `${Math.round(h * 60)} menit` : `${h.toFixed(1)} jam`);
  findings.push(
    !net.oracles
      ? { key: "price", level: "na", code: "no_oracle_on_testnet", text: `Testnet tidak punya feed harga. Demo ini mengasumsikan XLM = $${net.fixedXlmUsd} dan token uji = $1.` }
      : age === null
      ? { key: "price", level: "warn", code: "no_price_feed", text: "Tidak ada feed harga di oracle yang kami periksa (RedStone, Reflector). Aplikasi pinjaman tidak bisa menilai aset ini dengan aman." }
      : age <= PRICE_FRESH_HOURS
        ? { key: "price", level: "ok", code: "fresh_price", text: `Harga acuan segar (diperbarui ${hrs(age)} lalu, ${oracle.feeds[0].oracle}).` }
        : { key: "price", level: age > PRICE_STALE_HOURS ? "bad" : "warn", code: age > PRICE_STALE_HOURS ? "stale_price" : "aging_price", text: `Harga acuan terakhir diperbarui ${hrs(age)} lalu (${oracle.feeds[0].oracle}).` },
  );

  const worst: Level = findings.some((f) => f.level === "bad") ? "bad" : findings.some((f) => f.level === "warn") ? "warn" : "ok";
  return {
    ...base,
    light: worst === "bad" ? "red" : worst === "warn" ? "yellow" : "green",
    can_buy: !controls.auth_required && d >= DEPTH_BAD_USD,
    can_apply: controls.auth_required,
    findings,
    facts: { controls, twins, depth, oracle },
  };
}
