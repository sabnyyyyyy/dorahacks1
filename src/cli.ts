// Usage: node src/cli.ts BENJI   |   node src/cli.ts BENJI:G...   |   node src/cli.ts --json USDC
import { check } from "./verdict.ts";

const args = process.argv.slice(2);
const json = args.includes("--json");
const input = args.find((a) => !a.startsWith("--"));
if (!input) {
  console.error("usage: node src/cli.ts [--json] CODE[:ISSUER]");
  process.exit(2);
}
const v = await check(input);
if (json) {
  console.log(JSON.stringify(v, null, 2));
} else {
  const icon = { green: "HIJAU ", yellow: "KUNING", red: "MERAH " }[v.light];
  const mark = { ok: "[ok]  ", warn: "[!]   ", bad: "[x]   ", na: "[ ?]  " };
  console.log(`\n${icon} ${v.asset}${v.issuer ? ":" + v.issuer.slice(0, 8) + "..." : ""}   dapat dibeli langsung: ${v.can_buy ? "ya" : "tidak"}`);
  for (const f of v.findings) console.log(`  ${mark[f.level]}${f.text}`);
  console.log(`  diukur ${v.checked_at}\n`);
}
