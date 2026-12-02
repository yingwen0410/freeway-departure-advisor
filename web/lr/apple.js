// Apple-style scroll story prototype. CSS drives the text; this file draws the two pinned canvases from section progress
// (the "scroll-scrubbed image sequence" of Apple product pages, drawn live from real data instead of pre-rendered frames).
import { drawLSTM, LSTM_DURATION } from "./lstm-flat.js";
import { roadState } from "./road-math.js";

const [story, network, home, meta] = await Promise.all(
  ["/static/assets/story.json", "/static/assets/network.json", "/static/assets/home.json", "/api/meta"].map((u) => fetch(u).then((r) => r.json())),
);
const $ = (id) => document.getElementById(id);
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const seg = (p, a, b) => clamp01((p - a) / (b - a));
const ease = (x) => x * x * (3 - 2 * x);
const lerp = (a, b, f) => a + (b - a) * f;
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const native = CSS.supports("(animation-timeline: view()) and (animation-range: entry)");

// ---------- real numbers ----------
const idx = (hhmm) => story.times.indexOf(hhmm);
const T0 = idx("03:00"), TI = idx("14:45");
const jam = (() => {
  const sp = story.speed.S[TI];
  const k = sp.reduce((b, v, i) => (v != null && v < sp[b] ? i : b), 0);
  const g = story.dirs.S.geometry[k];
  return { lon: (g.from_lonlat[0] + g.to_lonlat[0]) / 2, lat: (g.from_lonlat[1] + g.to_lonlat[1]) / 2, kmh: Math.round(sp[k]) };
})();
const A = home.answer;
const setCount = (el, from, to) => { el.style.setProperty("--from", from); el.style.setProperty("--to", to); };
setCount($("kmh"), 100, jam.kmh);
setCount($("saved"), 0, A.saved);
$("depart").textContent = A.depart;

// gallery: predicted door-to-door time for a few departure times
const fmt = (m) => `${Math.floor(m / 60)} 小時 ${Math.round(m % 60)} 分`;
const picks = ["06:00", "08:00", "12:00", "14:45", A.depart];
const rows = picks.map((t) => ({ t, m: home.future.p50[home.future.times.indexOf(t)] })).filter((r) => r.m != null);
const maxM = Math.max(...rows.map((r) => r.m));
$("cards").innerHTML = rows.map((r) => {
  const best = r.t === A.depart;
  return `<article class="card${best ? " best" : ""}">
    <p class="t num">${r.t}</p>
    <div><p class="d">${fmt(r.m)}</p><p class="note">${best ? "這天最快" : `比 ${A.depart} 多 ${Math.round(r.m - A.p50)} 分鐘`}</p></div>
    <div class="bar" style="--f:${(r.m / maxM).toFixed(3)}"><i></i></div>
  </article>`;
}).join("");

// ---------- canvases ----------
function fit(cv) {
  const r = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
  const ctx = cv.getContext("2d");
  ctx.setTransform(r, 0, 0, r, 0, 0);
  return { ctx, W: w, H: h };
}
const progressOf = (sec) => clamp01((scrollY - sec.offsetTop) / (sec.offsetHeight - innerHeight));

// map: equirectangular, x scaled by cos(lat)
const KX = Math.cos((23.7 * Math.PI) / 180);
const COLORS = { smooth: "#30d158", busy: "#ffd60a", jam: "#ff453a", nodata: "#48484a" };
const roads = [...network.roads].sort((a, b) => (a.fw === "01F") - (b.fw === "01F"));     // 國 1 (the one with data) on top
function drawMap(p) {
  const { ctx, W, H } = fit($("map-canvas"));
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  const ti = Math.round(lerp(T0, TI, seg(p, 0.2, 0.56)));
  const z = ease(seg(p, 0.62, 0.88));
  const s0 = Math.min(W / (2.3 * KX), H / 3.75), s = s0 * Math.exp(lerp(0, Math.log(6), z));
  const cx = lerp(120.95, jam.lon, z), cy = lerp(23.62, jam.lat, z);
  const P = ([lon, lat]) => [W / 2 + (lon - cx) * KX * s, H / 2 - (lat - cy) * s];

  ctx.fillStyle = "#1c1c1e";
  ctx.beginPath();
  for (const ring of meta.coast) ring.forEach((q, i) => (i ? ctx.lineTo(...P(q)) : ctx.moveTo(...P(q))));
  ctx.fill();

  ctx.lineCap = ctx.lineJoin = "round";
  const line = (pts, color, w) => { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(...P(q)) : ctx.moveTo(...P(q)))); ctx.stroke(); };
  for (const r of roads) line(r.pts, "#000", 7);
  for (const r of roads) {
    for (let k = 0; k < r.pts.length - 1; k++) {
      const link = r.story?.[k];
      const st = link ? roadState([link[0] >= 0 ? story.speed.S[ti][link[0]] : null, link[1] >= 0 ? story.speed.N[ti][link[1]] : null]) : "nodata";
      line([r.pts[k], r.pts[k + 1]], COLORS[st], st === "jam" ? 5 : 3.5);
    }
  }
  if (z > 0.6) {                                    // ring the slowest stretch once we are close
    const [x, y] = P([jam.lon, jam.lat]);
    ctx.globalAlpha = seg(z, 0.6, 1);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 34, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  $("clock").textContent = story.times[ti];
}

const lstmColors = {
  bg: "#000", text: "#f5f5f7", accent: "#2997ff",
  band: "rgb(41 151 255 / .28)", faint: "rgb(255 255 255 / .14)", faintStrong: "rgb(255 255 255 / .35)",
};
function drawFlat(p) {
  const { ctx, W, H } = fit($("lstm-canvas"));
  drawLSTM(ctx, W, H, reduced ? LSTM_DURATION : seg(p, 0.08, 0.8) * LSTM_DURATION, home, lstmColors);
}

// fallback for browsers without scroll-driven animations: show captions by the same --a/--b slices, counters at their end value
function fallback() {
  for (const sec of document.querySelectorAll("[data-track]")) {
    const p = progressOf(sec);
    for (const c of sec.querySelectorAll(".cap")) {
      const a = parseFloat(c.style.getPropertyValue("--a")) / 100, b = parseFloat(c.style.getPropertyValue("--b")) / 100;
      c.style.opacity = p >= a && p <= b ? 1 : 0;
    }
  }
}

let last = "";
function frame() {
  const key = `${scrollY}|${innerWidth}x${innerHeight}`;
  if (key !== last) {
    last = key;
    drawMap(reduced ? 1 : progressOf($("map")));
    drawFlat(progressOf($("lstm")));
    if (!native || reduced) fallback();
  }
  requestAnimationFrame(frame);
}
frame();
Object.assign(window, { seekTo: (id, p) => { const s = $(id); scrollTo(0, s.offsetTop + (s.offsetHeight - innerHeight) * p); } });
