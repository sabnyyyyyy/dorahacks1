const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) k === "class" ? (n.className = v) : n.setAttribute(k, v);
  for (const k of kids) n.append(k);
  return n;
};
const QUESTION = { identity: "Penerbitnya benar?", controls: "Apa yang bisa dilakukan penerbit?", exit: "Bisa dijual lagi?", price: "Ada harga yang bisa dipercaya?" };
const MARK = { ok: "✓", warn: "!", bad: "✕", na: "?" };
const LIGHT = { green: "Hijau", yellow: "Hati-hati", red: "Merah" };
const CHIPS = { mainnet: ["USDC", "USTRY", "USDY", "BENJI", "MGUSD"], testnet: ["tUSDC", "tBOND", "tGATED"] };
const short = (s) => (s ? s.slice(0, 6) + "…" + s.slice(-6) : "");

const state = { net: "mainnet", cfg: null, wallet: null }; // wallet lives in memory only: {kind, address, kp?}

const withNet = (path) => path + (path.includes("?") ? "&" : "?") + "net=" + state.net;
async function api(path, body) {
  const r = await fetch(withNet(path), body ? { method: "POST", body: JSON.stringify(body) } : undefined);
  const data = await r.json();
  if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
  return data;
}
const loaded = {};
function loadScript(src) {
  return (loaded[src] ??= new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error("Gagal memuat " + src));
    document.head.append(s);
  }));
}
const netCfg = (name) => state.cfg.networks.find((n) => n.name === name);

// ---------- wallet ----------
async function connectFreighter() {
  await loadScript("/vendor/freighter-api.js");
  const f = window.freighterApi;
  const c = await f.isConnected();
  if (!c?.isConnected) throw new Error("Freighter tidak terdeteksi di peramban ini. Pasang ekstensinya, atau pakai dompet uji sekali pakai.");
  const a = await f.requestAccess();
  if (a.error) throw new Error(a.error.message ?? String(a.error));
  const n = await f.getNetwork();
  if (n?.networkPassphrase && n.networkPassphrase !== netCfg("testnet").passphrase) throw new Error("Freighter masih di jaringan lain. Ganti ke Testnet lalu coba lagi.");
  state.wallet = { kind: "freighter", address: a.address };
}
async function createDemoWallet() {
  await loadScript("/vendor/stellar-sdk.js");
  const kp = window.StellarSdk.Keypair.random();
  const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error("Friendbot gagal mendanai akun uji.");
  state.wallet = { kind: "demo", address: kp.publicKey(), kp };
}
async function sign(xdr, passphrase) {
  const w = state.wallet;
  if (w.kind === "freighter") {
    const r = await window.freighterApi.signTransaction(xdr, { networkPassphrase: passphrase, address: w.address });
    if (r.error) throw new Error(r.error.message ?? String(r.error));
    return r.signedTxXdr;
  }
  const tx = window.StellarSdk.TransactionBuilder.fromXDR(xdr, passphrase);
  tx.sign(w.kp);
  return tx.toXDR();
}
async function submit(signedXdr) {
  const r = await fetch(netCfg("testnet").horizon + "/transactions", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ tx: signedXdr }),
  });
  const out = await r.json();
  if (!r.ok) throw new Error("Transaksi ditolak jaringan: " + JSON.stringify(out.extras?.result_codes ?? out.title));
  return out.hash;
}

// ---------- buy panel ----------
function buyPanel(v) {
  const apply = v.can_apply;
  const box = el("div", { class: "buy" });
  const walletRow = el("div", { class: "wallet" });
  const status = el("div", { class: "note", "aria-live": "polite" });
  const summary = el("div", { class: "summary" });
  const amount = el("input", { type: "number", min: "1", max: "1000", step: "1", value: "10", class: "amt", "aria-label": "Jumlah dalam dolar" });

  const paintWallet = () => {
    walletRow.replaceChildren();
    if (state.wallet) {
      walletRow.append(el("span", {}, `Dompet ${state.wallet.kind === "demo" ? "uji sekali pakai" : "Freighter"}: `), el("code", {}, short(state.wallet.address)));
      return;
    }
    const b1 = el("button", { type: "button", class: "btn ghost" }, "Hubungkan Freighter");
    const b2 = el("button", { type: "button", class: "btn ghost" }, "Pakai dompet uji sekali pakai");
    const go = (fn) => async () => {
      status.textContent = "Menghubungkan…";
      try { await fn(); status.textContent = ""; paintWallet(); } catch (e) { status.textContent = e.message; }
    };
    b1.addEventListener("click", go(connectFreighter));
    b2.addEventListener("click", go(createDemoWallet));
    walletRow.append(b1, b2);
  };
  paintWallet();

  const quoteBtn = el("button", { type: "button", class: "btn" }, apply ? "Ajukan akses" : "Lihat ringkasan beli");
  quoteBtn.addEventListener("click", async () => {
    if (!state.wallet) { status.textContent = "Hubungkan dompet dulu."; return; }
    status.textContent = "Mencari rute terbaik…";
    summary.replaceChildren();
    try {
      const plan = await api("/api/quote", { asset: `${v.asset}:${v.issuer}`, account: state.wallet.address, usd: Number(amount.value) });
      status.textContent = "";
      summary.replaceChildren(renderPlan(plan, v));
    } catch (e) { status.textContent = e.message; }
  });

  box.append(
    el("p", {}, apply ? "Penerbit harus menyetujui Anda dulu. Kami hanya bisa membuat permintaan akses (trustline); tidak ada pembelian dan tidak ada biaya layanan." : "Aset ini bisa dibeli langsung di pasar publik."),
    walletRow,
    apply ? el("span") : el("label", { class: "amt-row" }, "Jumlah (USD): ", amount),
    quoteBtn, status, summary,
    el("p", { class: "note" }, "Non-kustodial: kunci Anda tidak pernah kami pegang, Anda menandatangani sendiri. Eksekusi hanya di testnet (aset uji tanpa nilai)."),
  );
  return box;
}

function renderPlan(plan, v) {
  const s = plan.summary;
  const out = el("div", { class: "plan" });
  const row = (k, val) => el("div", { class: "row" }, el("span", {}, k), el("strong", {}, val));
  if (plan.kind === "buy") {
    out.append(
      row("Anda bayar", `${Number(s.spend_xlm).toLocaleString("id-ID")} XLM (≈ $${(Number(s.spend_xlm) * s.xlm_usd_assumed).toFixed(2)})`),
      row("Biaya layanan", `${Number(s.fee_xlm).toLocaleString("id-ID")} XLM (${s.fee_pct}%, sama untuk semua aset)`),
      row("Perkiraan terima", `${Number(s.receive_estimate).toLocaleString("id-ID")} ${s.asset}`),
      row("Minimum terima", `${Number(s.receive_min).toLocaleString("id-ID")} ${s.asset} (transaksi batal jika lebih buruk)`),
      row("Rute", ["XLM", ...s.path, s.asset].join(" → ")),
    );
    if (s.adds_trustline) out.append(el("p", { class: "note" }, "Transaksi ini juga membuka trustline untuk aset ini (menahan 0,5 XLM sebagai cadangan akun)."));
    out.append(el("p", { class: "note" }, `Biaya layanan dikirim ke ${short(s.fee_to)}. Harga XLM diasumsikan $${s.xlm_usd_assumed} (testnet).`));
  } else {
    out.append(row("Aksi", `Membuka trustline ke ${s.asset} (permintaan akses)`), row("Biaya layanan", "tidak ada"));
  }
  const go = el("button", { type: "button", class: "btn" }, plan.kind === "buy" ? "Tanda tangan dan kirim" : "Tanda tangan permintaan");
  const result = el("div", { class: "result", "aria-live": "polite" });
  go.addEventListener("click", async () => {
    go.disabled = true;
    result.textContent = "Menunggu tanda tangan…";
    try {
      const hash = await submit(await sign(plan.xdr, plan.passphrase));
      const url = `https://stellar.expert/explorer/testnet/tx/${hash}`;
      result.replaceChildren(el("strong", {}, plan.kind === "buy" ? "Berhasil dibeli di testnet." : "Permintaan terkirim."), el("br"), "Hash: ", el("code", {}, hash), el("br"), el("a", { href: url, target: "_blank", rel: "noopener" }, "Lihat di Stellar Expert"));
    } catch (e) { result.textContent = e.message; go.disabled = false; }
  });
  out.append(go, result);
  return out;
}

// ---------- check card ----------
async function run(asset) {
  const out = $("#result");
  $("#asset").value = asset;
  out.hidden = false;
  out.replaceChildren(el("div", { class: "card" }, el("div", { class: "skeleton" }, `Memeriksa ${asset} di ${state.net}…`)));
  $("form button").disabled = true;
  try {
    const v = await api(`/api/check?asset=${encodeURIComponent(asset)}`);
    out.replaceChildren(await render(v));
    history.replaceState(null, "", `#${state.net === "testnet" ? "testnet:" : ""}${asset}`);
  } catch (e) {
    out.replaceChildren(el("div", { class: "card" }, el("div", { class: "error" }, `Gagal memeriksa: ${e.message}`)));
  } finally {
    $("form button").disabled = false;
  }
}

async function render(v) {
  const card = el("div", { class: "card" });
  card.append(
    el("div", { class: "verdict" },
      el("span", { class: `light ${v.light}` }, LIGHT[v.light]),
      el("div", {}, el("h2", {}, v.asset), el("small", {}, v.issuer ? `Penerbit ${short(v.issuer)} · ${v.network}` : "Penerbit tidak ditentukan")),
    ),
  );
  const list = el("ul", { class: "findings" });
  for (const f of v.findings) {
    list.append(el("li", {}, el("span", { class: `mark ${f.level}`, "aria-label": f.level }, MARK[f.level]),
      el("div", {}, el("span", { class: "q" }, QUESTION[f.key]), f.text)));
  }
  card.append(list);

  const act = el("div", { class: "action" });
  const canExecute = netCfg(state.net).can_buy;
  if (v.can_buy || v.can_apply) {
    if (canExecute) act.append(buyPanel(v));
    else act.append(el("p", {}, v.can_apply ? "Aset ini butuh persetujuan penerbit." : "Aset ini bisa dibeli langsung di pasar publik."), el("button", { class: "btn", disabled: "" }, "Mainnet hanya-baca"), el("p", { class: "note" }, "Di mainnet kami hanya menampilkan data. Beralih ke Testnet di atas untuk mencoba alur beli dengan aset uji."));
  } else if (v.identity !== "canonical") {
    act.append(el("p", {}, "Kami tidak menyediakan pembelian untuk aset yang bukan penerbit kanonik."));
  } else {
    act.append(el("p", {}, "Tidak ada tombol beli: pasar publiknya hampir kosong, jadi Anda sulit menjualnya lagi."));
  }
  card.append(act);

  const twins = v.facts?.twins;
  if (v.identity === "canonical" && twins?.other_issuers > 0) {
    const d = el("details", { class: "twins" }, el("summary", {}, `Lihat ${twins.other_issuers}${twins.capped ? "+" : ""} aset berkode sama dari penerbit lain`));
    d.addEventListener("toggle", async () => {
      if (!d.open || d.dataset.loaded) return;
      d.dataset.loaded = "1";
      try {
        const t = await api(`/api/twins?code=${encodeURIComponent(v.asset)}`);
        for (const row of t.top_other_issuers) {
          const b = el("button", { type: "button" }, "Cek");
          b.addEventListener("click", () => run(`${v.asset}:${row.issuer}`));
          d.append(el("div", { class: "twin" }, el("div", {}, el("code", {}, short(row.issuer)), ` · ${row.trustlines.toLocaleString("id-ID")} akun`), b));
        }
        d.append(el("p", { class: "note" }, "Kode sama bukan berarti penipuan. Beberapa adalah aset sah milik pihak lain. Kami hanya membedakan penerbit yang kami rujuk."));
      } catch (e) { d.append(el("p", { class: "error" }, e.message)); }
    });
    card.append(d);
  }

  const when = new Date(v.checked_at).toLocaleString("id-ID");
  card.append(el("div", { class: "meta" }, `Diukur ${when}. Sumber: ${v.sources.join(", ")}.`));
  return card;
}

// ---------- page ----------
async function setNet(name, { rerun } = {}) {
  state.net = name;
  document.querySelectorAll(".seg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.net === name)));
  $("#netnote").textContent = name === "testnet" ? "Testnet: aset uji tanpa nilai, tombol beli aktif. Harga XLM diasumsikan $0,12." : "Mainnet: data nyata, hanya-baca. Tidak ada transaksi yang dibuat.";
  const reg = await api("/api/registry");
  $("#known").replaceChildren(...reg.map((a) => el("option", { value: a.code })));
  const chips = $("#chips");
  chips.replaceChildren();
  for (const code of CHIPS[name]) {
    const b = el("button", { type: "button", class: "chip" }, code);
    b.addEventListener("click", () => run(code));
    chips.append(b);
  }
  $("#asset").placeholder = `mis. ${CHIPS[name][0]}, atau KODE:PENERBIT`;
  if (!rerun) { $("#result").hidden = true; }
}

async function init() {
  state.cfg = await api("/api/config");
  document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => setNet(b.dataset.net)));
  $("#form").addEventListener("submit", (e) => { e.preventDefault(); const v = $("#asset").value.trim(); if (v) run(v); });
  let hash = decodeURIComponent(location.hash.slice(1));
  const isTest = hash.startsWith("testnet:");
  if (isTest) hash = hash.slice(8);
  await setNet(isTest ? "testnet" : "mainnet", { rerun: true });
  if (hash) run(hash);
}
init();
