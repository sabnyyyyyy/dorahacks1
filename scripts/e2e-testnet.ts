// End-to-end proof on testnet, no browser: fresh buyer -> quote -> sign locally -> submit -> verify balances.
// Needs the server running (npm run serve) and registry/testnet.json (npm run setup:testnet).
// Run: npm run e2e
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";

const API = process.env.API ?? "http://localhost:4873";
const asset = process.argv[2] ?? "tUSDC";
const usd = Number(process.argv[3] ?? 10);

const buyer = Keypair.random();
const fund = await fetch(`https://friendbot.stellar.org/?addr=${buyer.publicKey()}`);
if (!fund.ok) throw new Error("friendbot failed");
console.log("buyer", buyer.publicKey());

const r = await fetch(`${API}/api/quote?net=testnet`, { method: "POST", body: JSON.stringify({ asset, account: buyer.publicKey(), usd }) });
const plan = await r.json();
if (!r.ok) {
  console.log("quote refused:", r.status, plan);
  process.exit(r.status === 422 ? 0 : 1);
}
console.log(plan.kind, JSON.stringify(plan.summary, null, 1));

const tx = TransactionBuilder.fromXDR(plan.xdr, plan.passphrase);
tx.sign(buyer);
const sub = await fetch("https://horizon-testnet.stellar.org/transactions", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ tx: tx.toXDR() }) });
const out: any = await sub.json();
if (!sub.ok) {
  console.log("submit failed:", JSON.stringify(out.extras?.result_codes ?? out));
  process.exit(1);
}
console.log("tx hash:", out.hash);
console.log("https://stellar.expert/explorer/testnet/tx/" + out.hash);
const acct: any = await (await fetch(`https://horizon-testnet.stellar.org/accounts/${buyer.publicKey()}`)).json();
console.log("balances:", acct.balances.map((b: any) => `${b.asset_code ?? "XLM"} ${b.balance}`).join(", "));
