import { getWallet, onWallet, short, signXdr, mountWalletButton } from "/wallet.js";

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
const usd = (n) => "$" + Math.round(n).toLocaleString("id-ID");

const state = { net: "mainnet", cfg: null };

const withNet = (path) => path + (path.includes("?") ? "&" : "?") + "net=" + state.net;
async function api(path, body) {
  const r = await fetch(withNet(path), body ? { method: "POST", body: JSON.stringify(body) } : undefined);
  const data = await r.json();
  if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
  return data;
}
const netCfg = (name) => state.cfg.networks.find((n) => n.name === name);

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

// A verdict pill. An asset that is not in our list is "tidak dikenal", never "aman".
function pill(light, identity) {
  if (identity === "unlisted") return el("span", { class: "light na" }, "Tidak dikenal");
  if (identity === "twin") return el("span", { class: "light red" }, "Kembaran");
  if (!light) return el("span", { class: "light na" }, "—");
  return el("span", { class: `light ${light}` }, LIGHT[light]);
}
const openWalletMenu = () => {
  const d = $(".walletmenu");
  if (d) d.open = true;
};

// ---------- buy panel ----------
function buyPanel(v) {
  const apply = v.can_apply;
  const box = el("div", { class: "buy" });
  const walletRow = el("div", { class: "wallet" });
  const status = el("div", { class: "note", "aria-live": "polite" });
  const summary = el("div", { class: "summary" });
  const amount = el("input", { type: "number", min: "1", max: "1000", step: "1", value: "10", class: "amt", "aria-label": "Jumlah dalam dolar" });

  const paintRow = () => {
    walletRow.replaceChildren();
    const w = getWallet();
    if (w) {
      walletRow.append(el("span", {}, `Dompet ${w.kind === "demo" ? "uji sekali pakai" : "Freighter"}: `), el("code", {}, short(w.address)));
      return;
    }
    const b = el("button", { type: "button", class: "btn ghost" }, "Hubungkan dompet");
    b.addEventListener("click", openWalletMenu);
    walletRow.append(b, el("span", { class: "note" }, "Wajib untuk menandatangani. Mengecek aset tidak butuh dompet."));
  };
  paintRow();
  const off = onWallet(() => (box.isConnected ? paintRow() : off()));

  const quoteBtn = el("button", { type: "button", class: "btn" }, apply ? "Ajukan akses" : "Lihat ringkasan beli");
  quoteBtn.addEventListener("click", async () => {
    const w = getWallet();
    if (!w) { status.textContent = "Hubungkan dompet dulu (tombol di pojok kanan atas)."; openWalletMenu(); return; }
    status.textContent = "Mencari rute terbaik…";
    summary.replaceChildren();
    try {
      const plan = await api("/api/quote", { asset: `${v.asset}:${v.issuer}`, account: w.address, usd: Number(amount.value) });
      status.textContent = "";
      summary.replaceChildren(renderPlan(plan));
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

function renderPlan(plan) {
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
      const signed = await signXdr(plan.xdr, plan.passphrase);
      result.textContent = "Mengirim ke testnet… (jaringan uji kadang lambat, bisa 10–30 detik)";
      const hash = await submit(signed);
      const url = `https://stellar.expert/explorer/testnet/tx/${hash}`;
      result.replaceChildren(el("strong", {}, plan.kind === "buy" ? "Berhasil dibeli di testnet." : "Permintaan terkirim."), el("br"), "Hash: ", el("code", {}, hash), el("br"), el("a", { href: url, target: "_blank", rel: "noopener" }, "Lihat di Stellar Expert"));
      paintMyWallet();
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
  out.scrollIntoView({ behavior: "smooth", block: "nearest" });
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
      pill(v.light, v.identity),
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
  if (state.net === "testnet" && v.identity === "canonical") card.append(guardRow(v));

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

// ---------- on-chain attestation (AssetGuard, testnet) ----------
function guardRow(v) {
  const box = el("div", { class: "guard" }, el("strong", {}, "Atestasi on-chain"), el("span", { class: "note" }, " membaca kontrak…"));
  api(`/api/guard?asset=${encodeURIComponent(`${v.asset}:${v.issuer}`)}`).then(({ contract, attestation: a }) => {
    if (!contract) { box.replaceChildren(el("strong", {}, "Atestasi on-chain"), el("span", { class: "note" }, " kontrak belum dipasang di jaringan ini.")); return; }
    const link = el("a", { href: `https://stellar.expert/explorer/testnet/contract/${contract}`, target: "_blank", rel: "noopener" }, short(contract));
    if (!a) { box.replaceChildren(el("strong", {}, "Atestasi on-chain"), el("span", { class: "note" }, " belum ada untuk aset ini. Kontrak: "), link); return; }
    const mins = Math.round(a.age_secs / 60);
    box.replaceChildren(
      el("strong", {}, "Atestasi on-chain"), " ", pill(a.light, "canonical"),
      el("span", { class: "note" }, ` ditulis ${mins < 1 ? "baru saja" : mins + " menit lalu"} · ${a.fresh ? "masih berlaku" : "KEDALUWARSA, kontrak akan menolaknya"} (batas ${Math.round(a.max_age_secs / 60)} menit) · kontrak `),
      link,
      el("p", { class: "note" }, "Lampu ini dihitung di luar rantai dan ditulis oleh satu alamat pelapor. Kontrak hanya menyimpan dan menjaga masa berlakunya."),
    );
  }).catch((e) => box.replaceChildren(el("strong", {}, "Atestasi on-chain"), el("span", { class: "note" }, " gagal dibaca: " + e.message)));
  return box;
}

// ---------- dashboard: my wallet ----------
let walletToken = 0;
async function paintMyWallet() {
  const box = $("#mywallet");
  const w = getWallet();
  const token = ++walletToken;
  box.replaceChildren(el("h2", {}, "Dompet saya"));
  if (!w) {
    const b = el("button", { type: "button", class: "btn" }, "Hubungkan dompet");
    b.addEventListener("click", openWalletMenu);
    box.append(el("p", { class: "sub" }, "Lihat lampu untuk setiap aset yang Anda pegang. Token kembaran atau tidak dikenal langsung ketahuan."), b);
    return;
  }
  box.append(el("p", { class: "sub" }, `${w.kind === "demo" ? "Dompet uji" : "Freighter"} · `, el("code", {}, short(w.address)), ` · ${state.net}`));
  if (w.kind === "demo" && state.net !== "testnet") {
    box.append(el("p", { class: "note" }, "Dompet uji hanya ada di testnet. Ganti jaringan ke Testnet, atau hubungkan Freighter untuk membaca dompet di mainnet."));
    return;
  }
  const body = el("div", { class: "holdings" }, el("p", { class: "note" }, "Membaca dompet…"));
  box.append(body);
  try {
    const d = await api("/api/wallet", { account: w.address });
    if (token !== walletToken) return;
    body.replaceChildren(el("div", { class: "hrow native" }, el("span", {}, "XLM"), el("span", { class: "bal" }, Number(d.native_balance).toLocaleString("id-ID", { maximumFractionDigits: 2 }))));
    const red = d.rows.filter((r) => r.light === "red" || r.identity === "unlisted" || r.identity === "twin").length;
    body.prepend(el("div", { class: "chip-row" }, el("span", { class: "sumchip" }, `${d.rows.length} aset`), el("span", { class: `sumchip${red ? " r" : ""}` }, red ? `${red} perlu perhatian` : "tidak ada yang merah")));
    if (!d.rows.length) body.append(el("p", { class: "note" }, "Dompet ini hanya memegang XLM."));
    for (const r of d.rows) {
      const b = el("button", { type: "button", class: "hrow" },
        el("span", { class: "asset" }, el("strong", {}, r.code), el("small", {}, short(r.issuer))),
        el("span", { class: "bal" }, Number(r.balance).toLocaleString("id-ID", { maximumFractionDigits: 4 })),
        pill(r.light, r.identity),
        el("span", { class: "why" }, r.reason));
      b.addEventListener("click", () => run(`${r.code}:${r.issuer}`));
      body.append(b);
    }
    if (d.truncated) body.append(el("p", { class: "note" }, "Hanya 40 aset pertama yang ditampilkan."));
  } catch (e) {
    if (token === walletToken) body.replaceChildren(el("p", { class: "note" }, e.message));
  }
}

// ---------- dashboard: KPI row ----------
function paintKpis(rows) {
  const n = (l) => rows.filter((r) => r.light === l).length;
  const cards = [
    ["Aset dipantau", rows.length, "", `daftar kanonik · ${state.net}`],
    ["Hijau", n("green"), "g", "tidak ada peringatan"],
    ["Hati-hati", n("yellow"), "y", "perlu dibaca dulu"],
    ["Merah", n("red"), "r", "tanpa tombol beli"],
  ];
  $("#kpis").replaceChildren(...cards.map(([label, num, cls, sub]) => el("article", { class: `kpi ${cls}` }, el("span", {}, label), el("strong", {}, String(num)), el("small", {}, sub))));
}

// ---------- dashboard: watchlist ----------
let watchToken = 0;
const ageText = (h) => (h === null || h === undefined ? "—" : h < 1 ? `${Math.max(1, Math.round(h * 60))} mnt lalu` : `${h.toFixed(1)} jam lalu`);
async function paintWatch() {
  const body = $("#watchbody");
  const token = ++watchToken;
  body.replaceChildren(el("p", { class: "note" }, "Memuat pantauan… (pemeriksaan pertama bisa memakan 10–20 detik)"));
  try {
    const d = await api("/api/overview");
    if (token !== watchToken) return;
    paintKpis(d.rows);
    const t = el("table", { class: "watch" });
    t.append(el("thead", {}, el("tr", {}, ...["Aset", "Lampu", "Pasar jual (2%)", "Harga acuan"].map((h) => el("th", { scope: "col" }, h)))));
    const tb = el("tbody");
    const order = { red: 0, yellow: 1, green: 2 };
    for (const r of d.rows.slice().sort((a, b) => (order[b.light] ?? -1) - (order[a.light] ?? -1) || a.code.localeCompare(b.code))) {
      const open = el("button", { type: "button", class: "linkish" }, r.code);
      open.addEventListener("click", () => run(`${r.code}:${r.issuer}`));
      const tr = el("tr", {}, el("td", {}, open, el("small", {}, r.org ?? "")), el("td", {}, pill(r.light, "canonical")), el("td", {}, r.depth_usd === null ? "—" : usd(r.depth_usd)), el("td", {}, state.net === "testnet" ? "n/a (testnet)" : ageText(r.price_age_hours)));
      tb.append(tr);
    }
    t.append(tb);
    body.replaceChildren(t);
  } catch (e) {
    if (token === watchToken) body.replaceChildren(el("p", { class: "note" }, `Gagal memuat pantauan: ${e.message}`));
  }
}

// ---------- page ----------
async function setNet(name, { rerun } = {}) {
  state.net = name;
  document.querySelectorAll(".seg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.net === name)));
  $("#netnote").textContent = name === "testnet" ? "Testnet: aset uji tanpa nilai, tombol beli aktif. Harga XLM diasumsikan $0,12." : "Mainnet: data nyata, hanya-baca. Tidak ada transaksi yang dibuat.";
  const chips = $("#chips");
  chips.replaceChildren();
  for (const code of CHIPS[name]) {
    const b = el("button", { type: "button", class: "chip" }, code);
    b.addEventListener("click", () => run(code));
    chips.append(b);
  }
  $("#asset").placeholder = `mis. ${CHIPS[name][0]}, atau KODE:PENERBIT`;
  if (!rerun) $("#result").hidden = true;
  paintMyWallet();
  paintWatch();
  const reg = await api("/api/registry");
  $("#known").replaceChildren(...reg.map((a) => el("option", { value: a.code })));
}

async function init() {
  state.cfg = await api("/api/config");
  mountWalletButton($("#wallet-slot"));
  onWallet(paintMyWallet);
  document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => setNet(b.dataset.net)));
  $("#nav-cek").addEventListener("click", (e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); $("#asset").focus(); });
  const links = [...document.querySelectorAll(".sidenav a[data-sec]")];
  const seen = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) links.forEach((a) => a.classList.toggle("on", a.dataset.sec === en.target.id));
  }, { rootMargin: "-20% 0px -60% 0px" });
  links.forEach((a) => { const t = document.getElementById(a.dataset.sec); if (t) seen.observe(t); });
  $("#form").addEventListener("submit", (e) => { e.preventDefault(); const v = $("#asset").value.trim(); if (v) run(v); });
  let hash = decodeURIComponent(location.hash.slice(1));
  const isTest = hash.startsWith("testnet:");
  if (isTest) hash = hash.slice(8);
  const pending = setNet(isTest ? "testnet" : "mainnet", { rerun: true });
  if (hash) run(hash);
  await pending;
}
init();
