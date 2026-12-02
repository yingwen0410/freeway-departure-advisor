// Homepage motion story: 5 scenes scrubbed by the scroll position (Apple-style), spec §14.2.
// Every animated value is a function of the scene's scroll progress p (0..1); ↓/↑ scroll through scenes for presenting.
import { createScene, reducedMotion } from "./scene.js";
import { spring, indexAt, sceneAt, segment } from "./motion-math.js";
import { drawLSTM, LSTM_DURATION } from "./lstm-flat.js";
import { wipe, setWipe } from "./wipe.js";
import { polylineFromGeometry, project } from "./geo.js";
import { Traffic } from "./traffic.js";
import { Roads, RouteLine } from "./roads.js";
import { ttFromSpeed } from "./flow-math.js";

const loader = document.getElementById("loader"), bar = loader.querySelector(".bar");
const progress = (f) => bar.style.setProperty("--p", f.toFixed(3));
const stage = await createScene(document.getElementById("stage"), { onProgress: (f) => progress(f * 0.9) });
const [story, network, home] = await Promise.all([
  fetch("/static/assets/story.json").then((r) => r.json()),
  fetch("/static/assets/network.json").then((r) => r.json()),
  fetch("/static/assets/home.json").then((r) => r.json()),
]);

const roads = new Roads(stage, network);
const traffic = new Traffic(stage, {
  S: polylineFromGeometry(story.dirs.S.geometry, 0.35),
  N: polylineFromGeometry(story.dirs.N.geometry, -0.35),
});

function setTime(i) {
  roads.setSpeeds({ S: story.speed.S[i], N: story.speed.N[i] });
  for (const dir of ["S", "N"]) {
    traffic.setFlow(dir, story.dirs[dir].geometry.map((s, k) => {
      const km = Math.abs(s.km_to - s.km_from), sp = story.speed[dir][i][k];
      return { ttMin: ttFromSpeed(km, sp), veh5: story.veh5[dir][i][k], speedKmh: sp, predicted: false };
    }));
  }
}
const idx = (hhmm) => story.times.indexOf(hhmm);
const TI = idx("14:45");
let shownIndex = -1;
const showIndex = (i) => { if (i !== shownIndex) { shownIndex = i; setTime(i); } };
showIndex(TI);

// labels: main cities and freeway shields, placed by projecting scene points every frame
const CITIES = { 台北: [121.52, 25.05], 新竹: [120.97, 24.80], 台中: [120.67, 24.15], 嘉義: [120.45, 23.48],
  台南: [120.21, 23.00], 高雄: [120.30, 22.63] };
const layer = document.getElementById("labels");
const labels = [];
for (const [name, [lon, lat]] of Object.entries(CITIES)) {
  const el = document.createElement("div");
  el.className = "city";
  el.innerHTML = `<span>${name}</span>`;
  layer.append(el);
  const p = project(lon, lat);
  labels.push({ el, p: { x: p.x, y: stage.heightAt(p.x, p.z) + 0.6, z: p.z }, anchor: "right" });
}
for (const [fw, frac, text] of [["01F", 0.3, "1"], ["03F", 0.42, "3"], ["05F", 0.5, "5"]]) {
  const el = document.createElement("div");
  el.className = "shield";
  el.textContent = text;
  layer.append(el);
  labels.push({ el, p: roads.pointOn(fw, frac), anchor: "center" });
}
const v = new stage.THREE.Vector3();
stage.onFrame(() => {
  const cv = stage.renderer.domElement, w = cv.clientWidth, h = cv.clientHeight;
  for (const L of labels) {
    v.set(L.p.x, L.p.y, L.p.z).project(stage.camera);
    const x = (v.x * 0.5 + 0.5) * w, y = (-v.y * 0.5 + 0.5) * h;
    const r = L.el.getBoundingClientRect();
    const dx = L.anchor === "right" ? x - r.width + 5 : x - r.width / 2;
    L.el.style.transform = `translate(${dx}px, ${y - r.height / 2}px)`;
  }
});

// the slowest south-bound stretch at the story time (real data: 麻豆—安定, about 11 km/h)
const jam = (() => {
  const sp = story.speed.S[TI];
  const k = sp.reduce((b, v, i) => (v != null && v < sp[b] ? i : b), 0);
  const g = story.dirs.S.geometry[k];
  return { lon: (g.from_lonlat[0] + g.to_lonlat[0]) / 2, lat: (g.from_lonlat[1] + g.to_lonlat[1]) / 2, kmh: Math.round(sp[k]) };
})();

const $ = (id) => document.getElementById(id);
const hero = document.querySelector(".hero"), line = $("line"), clock = $("clock"), flat = $("flat");
const stat = $("stat"), statNum = $("stat-num"), answer = $("answer"), ansTime = $("answer-time"), ansLine = $("answer-line"),
  saved = $("saved"), tryBtn = answer.querySelector(".try");
const ctx = flat.getContext("2d");
const css = (k) => getComputedStyle(document.documentElement).getPropertyValue(k).trim();
const route = new RouteLine(stage, [story.dirs.S.geometry[0].from_lonlat, ...story.dirs.S.geometry.map((g) => g.to_lonlat)], css("--accent"), 13);
const car = document.createElement("div");
car.className = "car";
layer.append(car);

// title letters: one spring entrance on load (time-based; everything after this follows the scroll)
const h1 = hero.querySelector("h1");
h1.innerHTML = h1.innerHTML.split("<br>").map((row) => [...row].map((ch) => `<span class="ch">${ch}</span>`).join("")).join("<br>");
const chars = [...h1.querySelectorAll(".ch")];
let titleT = reducedMotion() ? 99 : -0.2;
stage.onFrame((dt) => {
  if (titleT > 3) return;
  titleT += dt;
  chars.forEach((el, i) => {
    const k = spring(titleT - i * 0.06, 2.2, 0.55);
    el.style.transform = `translateY(${(1 - k) * 0.6}em)`;
    el.style.opacity = Math.min(1, Math.max(0, k * 1.4));
  });
});

// copy (spec §14.2) and real numbers from home.json / story.json
const A = home.answer;
statNum.textContent = jam.kmh;
ansTime.textContent = A.depart;
const COPY = ["", "騎腳踏車都比你快。", "早上八點經過，一路綠到底。", "看前 6 小時，報一整天。", ""];

// cameras
const jp = project(jam.lon, jam.lat);
const OVERVIEW = { x: -66, z: 14, dist: 620, tilt: 24, yaw: -6 };
const JAMV = { x: jp.x, z: jp.z, dist: 95, tilt: 54, yaw: -24 };
const ANSWER_VIEW = { x: -58, z: 16, dist: 600, tilt: 24, yaw: -4 };
const ease = (x) => x * x * (3 - 2 * x);
function camLerp(a, b, f) {
  const lerp = (u, v) => u + (v - u) * f;
  Object.assign(stage.view, { x: lerp(a.x, b.x), z: lerp(a.z, b.z), tilt: lerp(a.tilt, b.tilt), yaw: lerp(a.yaw, b.yaw),
    dist: Math.exp(lerp(Math.log(a.dist), Math.log(b.dist))) });       // zoom evenly in log space
}

// Apple-style headline: dim and slightly low, brightening and settling as it scrolls in
function reveal(el, r) {
  el.style.opacity = r <= 0 ? 0 : Math.min(1, r * 4) * (0.22 + 0.78 * r);
  el.style.translate = `0 ${(1 - r) * 28}px`;
}

function chrome({ title = false, flatOn = false } = {}) {
  hero.style.opacity = title ? 1 : 0;
  flat.hidden = !flatOn;
  layer.style.display = flatOn ? "none" : "";
  for (const el of [line, clock, stat, answer, ansTime, ansLine, tryBtn]) reveal(el, 0);
  answer.inert = true;
  route.reveal(0);
  car.style.opacity = 0;
  roads.setJamBoost(1);
}

const flatColors = () => ({
  bg: css("--bg"), text: css("--text"), accent: css("--accent"),
  band: `color-mix(in oklab, ${css("--accent")} 28%, transparent)`,
  faint: `color-mix(in oklab, ${css("--text")} 14%, transparent)`,
  faintStrong: `color-mix(in oklab, ${css("--text")} 35%, transparent)`,
});
function sizeFlat() {
  const r = devicePixelRatio;
  flat.width = innerWidth * r;
  flat.height = innerHeight * r;
  ctx.setTransform(r, 0, 0, r, 0, 0);
}
const drawFlat = (t) => drawLSTM(ctx, innerWidth, innerHeight, t, home, flatColors());

function placeEl(el, p) {
  const cv = stage.renderer.domElement;
  v.set(p.x, p.y, p.z).project(stage.camera);
  const x = (v.x * 0.5 + 0.5) * cv.clientWidth, y = (-v.y * 0.5 + 0.5) * cv.clientHeight;
  const r = el.getBoundingClientRect();
  el.style.transform = `translate(${x - r.width / 2}px, ${y - r.height / 2}px)`;
}

// scenes: scroll length (viewport heights), whether a wipe leads in, setup (on entry) and render(p), p = 0..1 of the scene
const WIPE = 0.12;
const SCENES = [
  { len: 2.2,
    setup() { chrome({ title: true }); },
    render(p) { Object.assign(stage.view, OVERVIEW); showIndex(indexAt(segment(p, 0.05, 0.85), 1, idx("03:00"), TI)); } },
  { len: 2.4,
    setup() { chrome(); showIndex(TI); line.textContent = COPY[1]; },
    render(p) {
      camLerp(OVERVIEW, JAMV, ease(segment(p, 0, 0.55)));
      reveal(stat, segment(p, 0.3, 0.5));
      statNum.textContent = Math.round(100 - (100 - jam.kmh) * ease(segment(p, 0.3, 0.7)));
      const b = segment(p, 0.6, 0.9);
      roads.setJamBoost(1 + 0.55 * Math.sin(Math.PI * b));
      reveal(line, segment(p, 0.62, 0.85));
    } },
  { len: 2.2,
    setup() { chrome(); line.textContent = COPY[2]; },
    render(p) {
      Object.assign(stage.view, JAMV);
      const i = indexAt(segment(p, 0.05, 0.7), 1, TI, idx("08:00"));
      showIndex(i);
      clock.textContent = story.times[i];
      reveal(clock, segment(p, 0, 0.12));
      reveal(line, segment(p, 0.72, 0.92));
    } },
  { len: 2.8, wipe: true,
    setup() { chrome({ flatOn: true }); line.textContent = COPY[3]; sizeFlat(); },
    render(p) { drawFlat(segment(p, 0, 0.8) * LSTM_DURATION); reveal(line, segment(p, 0.72, 0.92)); } },
  { len: 2.4, wipe: true,
    setup() { chrome(); Object.assign(stage.view, ANSWER_VIEW); showIndex(idx(A.depart)); reveal(answer, 1); },
    render(p) {
      Object.assign(stage.view, ANSWER_VIEW);
      const f = ease(segment(p, 0.05, 0.5));
      route.reveal(f);
      placeEl(car, route.pointAt(f));
      car.style.opacity = f > 0 && f < 1 ? 1 : 0;
      reveal(ansTime, segment(p, 0.48, 0.66));
      reveal(ansLine, segment(p, 0.56, 0.74));
      saved.textContent = Math.round(A.saved * ease(segment(p, 0.56, 0.82)));
      const b = segment(p, 0.74, 0.9);
      reveal(tryBtn, b);
      answer.inert = b < 0.5;
    } },
];

// scroll track: one spacer per scene plus a viewport at the end so the last scene can reach p = 1
const track = $("track");
track.innerHTML = SCENES.map((s, i) => `<section class="beat" style="block-size:${s.len * 100}vh" aria-label="第 ${i + 1} 幕"></section>`).join("")
  + `<div style="block-size:100vh"></div>`;
const beats = [...track.querySelectorAll(".beat")];
const heights = () => beats.map((b) => b.offsetHeight);
const topOf = (i) => heights().slice(0, i).reduce((a, b) => a + b, 0);

let cur = -1, lastKey = "";
function use(i, p) {
  if (cur !== i) { cur = i; SCENES[i].setup(); }
  SCENES[i].render(p);
}
function frame() {
  const { i, p } = sceneAt(scrollY, heights());
  const key = `${i}:${p.toFixed(4)}:${innerWidth}x${innerHeight}`;
  if (key === lastKey) return;
  lastKey = key;
  if (reducedMotion()) { setWipe(0); use(i, 1); return; }
  const s = SCENES[i];
  if (s.wipe && p < WIPE) { use(i - 1, 1); setWipe(p / WIPE); return; }              // strips cover the old world
  if (s.wipe && p < 2 * WIPE) { use(i, 0); setWipe(1, (p - WIPE) / WIPE); return; }  // and reveal the new one
  setWipe(0);
  use(i, s.wipe ? (p - 2 * WIPE) / (1 - 2 * WIPE) : p);
}
stage.onFrame(frame);
addEventListener("resize", () => { if (!flat.hidden) sizeFlat(); lastKey = ""; });

// presenter keys: ↓ scrolls through the next scene at an even pace so its animation plays once; ↑ steps back
const PLAY = [0, 2.6, 3.0, 4.4, 3.2];
let tween = 0;
function scrollToY(y, seconds) {
  cancelAnimationFrame(tween);
  const y0 = scrollY, t0 = performance.now();
  if (reducedMotion() || seconds <= 0) { scrollTo(0, y); return; }
  const step = (now) => {
    const f = Math.min((now - t0) / (seconds * 1000), 1);
    scrollTo(0, y0 + (y - y0) * (f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2));
    if (f < 1) tween = requestAnimationFrame(step);
  };
  tween = requestAnimationFrame(step);
}
const endOf = (i) => topOf(i) + heights()[i] * 0.97;
addEventListener("keydown", (e) => {
  if (e.target.closest?.("a, button, input")) return;
  const { i } = sceneAt(scrollY, heights());
  if (["ArrowDown", "ArrowRight", "PageDown", " "].includes(e.key)) {
    e.preventDefault();
    const n = Math.min(i + 1, SCENES.length - 1);
    scrollToY(endOf(n), PLAY[n]);
  }
  if (["ArrowUp", "ArrowLeft", "PageUp"].includes(e.key)) {
    e.preventDefault();
    scrollToY(i > 0 ? endOf(i - 1) : 0, 0.9);
  }
});
for (const ev of ["wheel", "touchstart"]) addEventListener(ev, () => cancelAnimationFrame(tween), { passive: true });

// verification hook: jump the scroll to scene i at progress p
function seek(i, p) { scrollTo(0, topOf(i) + heights()[i] * p); }
Object.assign(window, { stage, roads, traffic, setTime, seek });

// loader out: fill the bar, show scene 1 under it, then one timed wipe removes the loader
history.scrollRestoration = "manual";
scrollTo(0, 0);
progress(1);
use(0, 0);
await new Promise((r) => setTimeout(r, 350));
await wipe(() => loader.remove());
