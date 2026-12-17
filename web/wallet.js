// Shared wallet state for every page. Non-custodial: the server never sees a key.
// "demo" wallets are throwaway TESTNET keys made in this browser; their secret lives in sessionStorage
// only so the wallet survives moving between pages, and it is gone when the tab closes.
const KEY = "ac.wallet";
let wallet = null; // { kind: "freighter" | "demo", address, secret? }
try { wallet = JSON.parse(sessionStorage.getItem(KEY) || "null"); } catch { wallet = null; }

const listeners = new Set();
const persist = () => {
  try { wallet ? sessionStorage.setItem(KEY, JSON.stringify(wallet)) : sessionStorage.removeItem(KEY); } catch { /* private mode */ }
  listeners.forEach((f) => f(wallet));
};
export const getWallet = () => wallet;
export const onWallet = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const short = (s) => (s ? s.slice(0, 6) + "…" + s.slice(-6) : "");

const loaded = {};
export function loadScript(src) {
  return (loaded[src] ??= new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error("Gagal memuat " + src));
    document.head.append(s);
  }));
}

export async function connectFreighter() {
  await loadScript("/vendor/freighter-api.js");
  const f = window.freighterApi;
  const c = await f.isConnected();
  if (!c?.isConnected) throw new Error("Freighter tidak terdeteksi di peramban ini. Pasang ekstensinya, atau pakai dompet uji.");
  const a = await f.requestAccess();
  if (a.error) throw new Error(a.error.message ?? String(a.error));
  wallet = { kind: "freighter", address: a.address };
  persist();
}

export async function createDemoWallet() {
  await loadScript("/vendor/stellar-sdk.js");
  const kp = window.StellarSdk.Keypair.random();
  const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error("Friendbot gagal mendanai akun uji.");
  wallet = { kind: "demo", address: kp.publicKey(), secret: kp.secret() };
  persist();
}

export function disconnect() { wallet = null; persist(); }

export async function signXdr(xdr, passphrase) {
  if (!wallet) throw new Error("Hubungkan dompet dulu.");
  if (wallet.kind === "freighter") {
    await loadScript("/vendor/freighter-api.js");
    const f = window.freighterApi;
    const n = await f.getNetwork();
    if (n?.networkPassphrase && n.networkPassphrase !== passphrase) throw new Error("Freighter masih di jaringan lain. Ganti ke Testnet lalu coba lagi.");
    const r = await f.signTransaction(xdr, { networkPassphrase: passphrase, address: wallet.address });
    if (r.error) throw new Error(r.error.message ?? String(r.error));
    return r.signedTxXdr;
  }
  await loadScript("/vendor/stellar-sdk.js");
  const sdk = window.StellarSdk;
  const tx = sdk.TransactionBuilder.fromXDR(xdr, passphrase);
  tx.sign(sdk.Keypair.fromSecret(wallet.secret));
  return tx.toXDR();
}

// ---------- navbar button ----------
const h = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k === "class" ? (n.className = v) : n.setAttribute(k, v);
  n.append(...kids);
  return n;
};

export function mountWalletButton(slot) {
  const paint = () => {
    const d = h("details", { class: "walletmenu" });
    const menu = h("div", { class: "menu" });
    const msg = h("p", { class: "msg", role: "status" });
    if (wallet) {
      d.append(h("summary", { class: wallet ? "on" : "" }, h("span", { class: "dot" }), short(wallet.address)));
      menu.append(
        h("p", { class: "who" }, wallet.kind === "demo" ? "Dompet uji sekali pakai (testnet)" : "Freighter"),
        h("code", {}, wallet.address),
      );
      const out = h("button", { type: "button" }, "Putuskan dompet");
      out.addEventListener("click", disconnect);
      menu.append(out);
    } else {
      d.append(h("summary", {}, "Hubungkan dompet"));
      const go = (fn) => async () => {
        msg.textContent = "Menghubungkan… (dompet uji didanai friendbot, bisa 10–20 detik)";
        try { await fn(); } catch (e) { msg.textContent = e.message; }
      };
      const b1 = h("button", { type: "button" }, h("strong", {}, "Freighter"), h("span", {}, "Ekstensi peramban. Bisa untuk mainnet (baca saja) dan testnet."));
      const b2 = h("button", { type: "button" }, h("strong", {}, "Dompet uji sekali pakai"), h("span", {}, "Dibuat di peramban ini, hanya testnet, hilang saat tab ditutup."));
      b1.addEventListener("click", go(connectFreighter));
      b2.addEventListener("click", go(createDemoWallet));
      menu.append(b1, b2, msg);
    }
    d.append(menu);
    slot.replaceChildren(d);
  };
  document.addEventListener("click", (e) => { const d = slot.querySelector("details"); if (d?.open && !d.contains(e.target)) d.open = false; });
  onWallet(paint);
  paint();
}
