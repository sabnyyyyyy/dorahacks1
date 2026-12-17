import { mountWalletButton } from "/wallet.js";
mountWalletButton(document.getElementById("wallet-slot"));

// ---------- background: a slow green ribbon shader (own code, WebGL1) ----------
const canvas = document.getElementById("bg");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const gl = canvas.getContext("webgl", { antialias: false, alpha: false });
if (gl) {
  const vs = "attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }";
  const fs = `precision mediump float;
uniform vec2 r; uniform float t;
void main(){
  vec2 uv = gl_FragCoord.xy / r;
  vec2 p = (uv - .5) * vec2(r.x / r.y, 1.);
  float v = 0.;
  for (int i = 0; i < 4; i++) {
    float f = float(i);
    p += .34 * sin(vec2(p.y * 2. + t * .18 + f * 1.7, p.x * 2.3 - t * .14 + f));
    v += sin(p.x * 3. + p.y * 2. + t * .25 + f) * .5 + .5;
  }
  v /= 4.;
  float ribbon = smoothstep(.46, .5, v) - smoothstep(.5, .6, v);
  float glow = pow(v, 5.);
  vec3 col = mix(vec3(.02, .035, .02), vec3(.55, .95, .12), ribbon * .32 + glow * .14);
  col *= .55 + .45 * smoothstep(1.1, .2, length(uv - vec2(.5, .62)));
  gl_FragColor = vec4(col, 1.);
}`;
  const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, mk(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uR = gl.getUniformLocation(prog, "r"), uT = gl.getUniformLocation(prog, "t");
    const SCALE = 0.5; // render at half resolution: it is a blurry background
    const fit = () => {
      canvas.width = Math.max(2, Math.floor(innerWidth * SCALE));
      canvas.height = Math.max(2, Math.floor(innerHeight * SCALE));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    const draw = (ms) => { gl.uniform2f(uR, canvas.width, canvas.height); gl.uniform1f(uT, ms / 1000); gl.drawArrays(gl.TRIANGLES, 0, 3); };
    fit();
    addEventListener("resize", () => { fit(); if (reduce) draw(4000); });
    if (reduce) draw(4000);
    else {
      const loop = (ms) => { if (!document.hidden) draw(ms); requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    }
  }
}

// ---------- live numbers from our own API (mainnet, read-only) ----------
const get = async (asset) => {
  const r = await fetch(`/api/check?asset=${asset}`);
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
};
const usd = (n) => "$" + Math.round(n).toLocaleString("id-ID");

const results = {};
await Promise.allSettled(["USDC", "BENJI"].map(async (a) => (results[a] = await get(a))));

const set = (k, text) => { const n = document.querySelector(`[data-k="${k}"]`); if (n) n.textContent = text; };
const u = results.USDC?.facts?.twins, b = results.BENJI?.facts;
if (u) set("usdc_twins", u.other_issuers.toLocaleString("id-ID") + (u.capped ? "+" : ""));
if (b?.controls) set("benji_pending", b.controls.pending_approval.toLocaleString("id-ID"));
if (b?.depth) set("benji_depth", usd(b.depth.within2pct_usd));
