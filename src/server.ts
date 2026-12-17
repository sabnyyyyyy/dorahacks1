// node src/server.ts  ->  http://localhost:4873
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { check } from "./verdict.ts";
import { registryFor, byCode } from "./registry.ts";
import { getIssuersOfCode } from "./horizon.ts";
import { netOf, NETWORKS } from "./network.ts";
import { planBuy, BuyError, FEE_BPS, SLIPPAGE_BPS } from "./buy.ts";
import { scanWallet, overview } from "./dashboard.ts";
import { readAttestation } from "./guard.ts";

const PORT = Number(process.env.PORT ?? 4873);
const fsPath = (u: URL) => decodeURIComponent(u.pathname).replace(/^\/([A-Za-z]:)/, "$1");
const WEB = fsPath(new URL("../web/", import.meta.url));
// Browser bundles of the two libraries the page needs: wallet (Freighter) and signing for the throwaway demo wallet.
const VENDOR: Record<string, string> = {
  "/vendor/freighter-api.js": fsPath(new URL("../node_modules/@stellar/freighter-api/build/index.min.js", import.meta.url)),
  "/vendor/stellar-sdk.js": fsPath(new URL("../node_modules/@stellar/stellar-sdk/dist/stellar-sdk.min.js", import.meta.url)),
};
const INPUT = /^[A-Za-z0-9]{1,12}(:G[A-Z2-7]{55})?$/;
const TTL_MS = 60_000;

const cache = new Map<string, { at: number; body: unknown }>();
async function cached<T>(key: string, make: () => Promise<T>, ttl = TTL_MS): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.body as T;
  const body = await make();
  cache.set(key, { at: Date.now(), body });
  return body;
}

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml" };
const json = (res: any, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" });
  res.end(JSON.stringify(body));
};
const readBody = async (req: any) => {
  let s = "";
  for await (const c of req) {
    s += c;
    if (s.length > 10_000) throw new BuyError("too_large", "Body terlalu besar.");
  }
  return s ? JSON.parse(s) : {};
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
  const net = netOf(url.searchParams.get("net"));
  try {
    if (url.pathname === "/api/config") {
      return json(res, 200, {
        networks: Object.values(NETWORKS).map((n) => ({ name: n.name, can_buy: n.canBuy, horizon: n.horizon, passphrase: n.passphrase })),
        fee_pct: FEE_BPS / 100,
        slippage_pct: SLIPPAGE_BPS / 100,
      });
    }
    if (url.pathname === "/api/registry") {
      return json(res, 200, registryFor(net).assets.map((a) => ({ code: a.code, issuer: a.issuer, group: a.group, org: a.toml_org, domain: a.home_domain })));
    }
    if (url.pathname === "/api/check") {
      const asset = url.searchParams.get("asset") ?? "";
      if (!INPUT.test(asset)) return json(res, 400, { error: "asset must look like CODE or CODE:ISSUER" });
      return json(res, 200, await cached(`check:${net.name}:${asset}`, () => check(asset, net)));
    }
    if (url.pathname === "/api/guard") {
      const asset = url.searchParams.get("asset") ?? "";
      const m = /^([A-Za-z0-9]{1,12}):(G[A-Z2-7]{55})$/.exec(asset);
      if (!m) return json(res, 400, { error: "asset must look like CODE:ISSUER" });
      const contract = registryFor(net).guard_contract;
      if (!contract) return json(res, 200, { contract: null, attestation: null });
      const attestation = await cached(`guard:${net.name}:${asset}`, () => readAttestation(net, contract, m[1], m[2]), 20_000);
      return json(res, 200, { contract, attestation });
    }
    if (url.pathname === "/api/overview") {
      const cachedCheck = (input: string) => cached(`check:${net.name}:${input}`, () => check(input, net));
      return json(res, 200, { network: net.name, rows: await cached(`overview:${net.name}`, () => overview(net, cachedCheck), 300_000) });
    }
    if (url.pathname === "/api/wallet" && req.method === "POST") {
      const b = await readBody(req);
      const cachedCheck = (input: string) => cached(`check:${net.name}:${input}`, () => check(input, net));
      try {
        return json(res, 200, await scanWallet(net, String(b.account ?? ""), cachedCheck));
      } catch (e) {
        if (e instanceof BuyError) return json(res, 422, { error: e.message, code: e.code });
        throw e;
      }
    }
    if (url.pathname === "/api/quote" && req.method === "POST") {
      const b = await readBody(req);
      if (typeof b.asset !== "string" || !INPUT.test(b.asset)) return json(res, 400, { error: "asset must look like CODE or CODE:ISSUER" });
      try {
        return json(res, 200, await planBuy(net, b.asset, String(b.account ?? ""), Number(b.usd), (i) => cached(`check:${net.name}:${i}`, () => check(i, net))));
      } catch (e) {
        if (e instanceof BuyError) return json(res, 422, { error: e.message, code: e.code });
        throw e;
      }
    }
    if (url.pathname === "/api/twins") {
      const code = url.searchParams.get("code") ?? "";
      const known = byCode(net, code)[0];
      if (!/^[A-Za-z0-9]{1,12}$/.test(code) || !known) return json(res, 400, { error: "unknown code" });
      const rows = await cached(`twins:${net.name}:${code}`, async () => {
        const all = await getIssuersOfCode(net, known.code);
        return all
          .filter((r) => r.asset_issuer !== known.issuer)
          .map((r) => ({ issuer: r.asset_issuer, trustlines: r.accounts.authorized + r.accounts.unauthorized }))
          .sort((a, b) => b.trustlines - a.trustlines)
          .slice(0, 5);
      });
      return json(res, 200, { code: known.code, canonical_issuer: known.issuer, top_other_issuers: rows });
    }
    // static files
    const file = VENDOR[url.pathname] ?? join(WEB, normalize(url.pathname === "/" ? "index.html" : url.pathname === "/check" ? "check.html" : url.pathname.slice(1)).replace(/^(\.\.[/\\])+/, ""));
    if (!VENDOR[url.pathname] && !file.startsWith(normalize(WEB))) return json(res, 403, { error: "forbidden" });
    const data = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(data);
  } catch (e) {
    if ((e as any).code === "ENOENT") return json(res, 404, { error: "not found" });
    json(res, 502, { error: (e as Error).message });
  }
}).listen(PORT, () => {
  console.log(`Asset Check on http://localhost:${PORT}`);
  // Warm the overview cache so the first visitor does not wait ~20s, and keep it warm (TTL is 300s).
  const warm = () => {
    for (const n of Object.values(NETWORKS)) {
      cached(`overview:${n.name}`, () => overview(n, (i) => cached(`check:${n.name}:${i}`, () => check(i, n))), 300_000).catch(() => {});
    }
  };
  warm();
  setInterval(warm, 310_000).unref();
});
