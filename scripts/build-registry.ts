// Builds registry/assets.json: the canonical list of issuers we vouch for as "the real one".
// Source of the (code, issuer) pairs: our own mainnet study in ../research/data (V1/V2 reports).
// For each pair we ADD evidence from the chain itself: issuer home_domain and whether that
// domain's stellar.toml lists this exact asset. Run: npm run registry
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { getAccount } from "../src/horizon.ts";

const study = JSON.parse(readFileSync("../research/data/data_classic.json", "utf8"));
const sac = JSON.parse(readFileSync("../research/data/sac.json", "utf8"));

async function tomlFor(domain: string, code: string, issuer: string) {
  try {
    const res = await fetch(`https://${domain}/.well-known/stellar.toml`, { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return { reachable: false as const };
    const text = await res.text();
    const org = /ORG_NAME\s*=\s*"([^"]+)"/.exec(text)?.[1] ?? null;
    // a [[CURRENCIES]] block that names both our code and issuer
    const blocks = text.split(/\[\[CURRENCIES\]\]/).slice(1);
    const lists = blocks.some((b) => b.includes(`"${issuer}"`) && new RegExp(`code\\s*=\\s*"${code}"`).test(b));
    return { reachable: true as const, org, lists };
  } catch {
    return { reachable: false as const };
  }
}

const out: any[] = [];
for (const [key, v] of Object.entries<any>(study.assets)) {
  const code = key.slice(0, key.lastIndexOf("-"));
  const issuer = v.issuer as string;
  let home: string | null = null;
  try {
    home = (await getAccount(issuer)).home_domain ?? null;
  } catch {}
  const toml = home ? await tomlFor(home, code, issuer) : { reachable: false as const };
  out.push({
    code,
    issuer,
    group: v.group,
    contract: sac[code] ?? null,
    home_domain: home,
    toml_reachable: toml.reachable,
    toml_org: toml.reachable ? toml.org : null,
    toml_lists_asset: toml.reachable ? toml.lists : null,
  });
  console.log(code.padEnd(8), (home ?? "-").padEnd(26), toml.reachable ? `toml ok, lists=${toml.lists}` : "toml unreachable");
}
mkdirSync("registry", { recursive: true });
writeFileSync(
  "registry/assets.json",
  JSON.stringify({ built_at: new Date().toISOString(), note: "Canonical (code, issuer) pairs from the V1/V2 mainnet study; evidence fields re-read from the chain.", assets: out }, null, 2),
);
console.log(`wrote registry/assets.json (${out.length} assets)`);
