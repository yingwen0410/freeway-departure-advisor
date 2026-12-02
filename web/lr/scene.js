// Shared Taiwan stage: the island in a dark sea (baked heightmap terrain, shallow water near the coast), camera flights.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { AfterimagePass } from "three/addons/postprocessing/AfterimagePass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { project, unproject, ELEV_SCALE } from "./geo.js";
import { THEMES, applyTheme } from "./theme.js";

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
// a frame for the loader to paint; the timeout keeps loading going in background tabs, where rAF is paused
const nextFrame = () => new Promise((r) => { requestAnimationFrame(() => r()); setTimeout(r, 60); });

async function loadHeight(url, metaUrl) {
  const meta = await (await fetch(metaUrl)).json();
  const img = new Image();
  await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = url; });   // onload, not decode(): decode stalls in hidden tabs
  const c = document.createElement("canvas");
  c.width = meta.width;
  c.height = meta.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, meta.width, meta.height).data;
  const h = new Float32Array(meta.width * meta.height);
  for (let i = 0; i < h.length; i++) h[i] = px[i * 4];
  // light box blur (radius 2) so the exaggerated relief shades smoothly instead of speckling
  const W = meta.width, H = meta.height, r = 5, tmp = new Float32Array(h.length), out = new Float32Array(h.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0, n = 0;
    for (let k = -r; k <= r; k++) { const xx = x + k; if (xx >= 0 && xx < W) { s += h[y * W + xx]; n++; } }
    tmp[y * W + x] = s / n;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0, n = 0;
    for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < H) { s += tmp[yy * W + x]; n++; } }
    out[y * W + x] = h[y * W + x] > 0 ? Math.max(1, s / n) : 0;   // keep the coastline mask crisp
  }
  return { meta, h: out };
}

const VERT = `
  attribute float aLand; attribute float aShore;
  varying vec3 vNormal; varying float vLand; varying float vShore; varying float vY;
  void main() {
    vNormal = normal; vLand = aLand; vShore = aShore; vY = position.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const FRAG = `
  uniform vec3 uLow; uniform vec3 uHigh; uniform vec3 uSea; uniform vec3 uShallow; uniform vec3 uLight;
  varying vec3 vNormal; varying float vLand; varying float vShore; varying float vY;
  void main() {
    vec3 n = normalize(vNormal);
    float d = max(dot(n, normalize(uLight)), 0.0);
    vec3 land = mix(uLow, uHigh, smoothstep(1.5, 16.0, vY)) * (0.74 + 0.32 * d);
    vec3 sea = mix(uSea, uShallow, pow(clamp(vShore, 0.0, 1.0), 1.4));
    gl_FragColor = vec4(mix(sea, land, smoothstep(0.42, 0.58, vLand)), 1.0);
  }`;

// separable box blur on a grid, used to turn the land mask into a soft shallow-water band
function boxBlur(src, W, H, r) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < H; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[y * W + Math.min(Math.max(x, 0), W - 1)];
    for (let x = 0; x < W; x++) {
      tmp[y * W + x] = s / (2 * r + 1);
      s += src[y * W + Math.min(x + r + 1, W - 1)] - src[y * W + Math.max(x - r, 0)];
    }
  }
  for (let x = 0; x < W; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(Math.max(y, 0), H - 1) * W + x];
    for (let y = 0; y < H; y++) {
      out[y * W + x] = s / (2 * r + 1);
      s += tmp[Math.min(y + r + 1, H - 1) * W + x] - tmp[Math.max(y - r, 0) * W + x];
    }
  }
  return out;
}

// onProgress(0..1) is called between the heavy build stages, yielding a frame each time so a loader can paint.
export async function createScene(canvas, { heightUrl = "/static/assets/taiwan_height.png", heightMetaUrl = "/static/assets/taiwan_height.json",
  onProgress = () => {} } = {}) {
  const step = async (f) => { onProgress(f); await nextFrame(); };
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  } catch {
    throw new Error("nowebgl");
  }
  if (!renderer.getContext()) throw new Error("nowebgl");
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

  await step(0.05);
  const { meta, h } = await loadHeight(heightUrl, heightMetaUrl);
  await step(0.35);
  const [lon0, lat0, lon1, lat1] = meta.bbox;
  const sample = (lon, lat) => {
    const u = ((lon - lon0) / (lon1 - lon0)) * (meta.width - 1);
    const v = ((lat1 - lat) / (lat1 - lat0)) * (meta.height - 1);
    if (u < 0 || v < 0 || u > meta.width - 1 || v > meta.height - 1) return 0;
    const x0 = Math.floor(u), y0 = Math.floor(v), x1 = Math.min(x0 + 1, meta.width - 1), y1 = Math.min(y0 + 1, meta.height - 1);
    const fx = u - x0, fy = v - y0, W = meta.width;
    const a = h[y0 * W + x0], b = h[y0 * W + x1], c = h[y1 * W + x0], d = h[y1 * W + x1];
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };
  // anti-aliased coastline: share of land pixels in a 5x5 window around the sample
  const landFrac = (lon, lat) => {
    const u = Math.round(((lon - lon0) / (lon1 - lon0)) * (meta.width - 1));
    const v = Math.round(((lat1 - lat) / (lat1 - lat0)) * (meta.height - 1));
    let n = 0, l = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const x = u + dx, y = v + dy;
      if (x < 0 || y < 0 || x >= meta.width || y >= meta.height) continue;
      n++; if (h[y * meta.width + x] > 0) l++;
    }
    return n ? l / n : 0;
  };
  const elevOf = (v) => (v <= 0 ? 0 : (v / 255) * meta.elev_max);
  const heightAt = (x, z) => {
    const { lon, lat } = unproject(x, z);
    const v = sample(lon, lat);
    return v <= 0 ? -0.15 : elevOf(v) * ELEV_SCALE;
  };

  // terrain grid, padded past the heightmap so the shallow-water band never meets the grid edge
  const PAD = 0.35, g0 = lon0 - PAD, g1 = lon1 + PAD, h0 = lat0 - PAD, h1 = lat1 + PAD;
  const NX = 560, NZ = Math.round(NX * ((h1 - h0) / ((g1 - g0) * Math.cos((23.7 * Math.PI) / 180))));
  const pos = new Float32Array((NX + 1) * (NZ + 1) * 3);
  const land = new Float32Array((NX + 1) * (NZ + 1));
  const idx = [];
  for (let j = 0; j <= NZ; j++) {
    for (let i = 0; i <= NX; i++) {
      const lon = g0 + ((g1 - g0) * i) / NX, lat = h1 - ((h1 - h0) * j) / NZ;
      const p = project(lon, lat), v = sample(lon, lat), k = j * (NX + 1) + i;
      pos[k * 3] = p.x;
      pos[k * 3 + 1] = v <= 0 ? -0.15 : elevOf(v) * ELEV_SCALE;
      pos[k * 3 + 2] = p.z;
      land[k] = landFrac(lon, lat);
      if (i < NX && j < NZ) idx.push(k, k + NX + 1, k + 1, k + 1, k + NX + 1, k + NX + 2);
    }
  }
  await step(0.65);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aLand", new THREE.BufferAttribute(land, 1));
  const shore = boxBlur(boxBlur(land, NX + 1, NZ + 1, 5), NX + 1, NZ + 1, 5);
  for (let k = 0; k < shore.length; k++) shore[k] = Math.min(1, shore[k] * 1.6);
  geo.setAttribute("aShore", new THREE.BufferAttribute(shore, 1));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  await step(0.85);
  const uniforms = {
    uLow: { value: new THREE.Color() }, uHigh: { value: new THREE.Color() }, uSea: { value: new THREE.Color() },
    uShallow: { value: new THREE.Color() },
    uLight: { value: new THREE.Vector3(-0.6, 0.55, -0.55) },
  };
  const terrain = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG }));

  const scene = new THREE.Scene();
  scene.add(terrain);
  const seaMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), seaMat);
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -0.2;
  scene.add(sea);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 4000);
  const view = { x: -4, z: 6, dist: 640, tilt: 30, yaw: 0 };   // tilt: degrees from vertical
  const applyView = () => {
    const t = (view.tilt * Math.PI) / 180, y = (view.yaw * Math.PI) / 180;
    camera.position.set(view.x + view.dist * Math.sin(t) * Math.sin(y), view.dist * Math.cos(t), view.z + view.dist * Math.sin(t) * Math.cos(y));
    camera.lookAt(view.x, 0, view.z);
  };

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  // trails and bloom are kept but off: the user rejected glow/smear; roads must read as crisp map roads
  const after = new AfterimagePass(0.9);
  after.enabled = false;
  composer.addPass(after);
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0, 0.35, 0.42);
  bloom.enabled = false;
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const resize = () => {
    const w = canvas.clientWidth, hgt = canvas.clientHeight;
    renderer.setSize(w, hgt, false);
    composer.setSize(w, hgt);
    camera.aspect = w / hgt;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  let themeName = "night", trailDamp = 0, running = true, raf = 0, last = performance.now();
  const frameCbs = [], themeCbs = [];
  const setTheme = (name) => {
    const t = applyTheme(name);
    themeName = name;
    uniforms.uLow.value.set(t.low);
    uniforms.uHigh.value.set(t.high);
    uniforms.uSea.value.set(t.sea);
    uniforms.uShallow.value.set(t.shallow);
    renderer.setClearColor(t.bg);
    scene.background = new THREE.Color(t.sea);
    seaMat.color.set(t.sea);
    for (const cb of themeCbs) cb(t);
  };
  setTheme("night");

  const loop = (now) => {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    for (const cb of frameCbs) cb(dt, now);
    applyView();
    composer.render(dt);
    if (running) raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);

  return {
    scene, camera, renderer, composer, THREE,
    heightAt,
    get theme() { return themeName; },
    get themeTokens() { return THEMES[themeName]; },
    view,
    flyTo({ lon, lat, dist = view.dist, tilt = view.tilt, yaw = view.yaw }, seconds = 2.5) {
      const p = project(lon, lat), target = { x: p.x, z: p.z, dist, tilt, yaw };
      if (reducedMotion() || !window.gsap || seconds <= 0) {
        Object.assign(view, target);
        after.uniforms.damp.value = 0;                     // clear the exposure buffer so the old view leaves no ghost
        requestAnimationFrame(() => requestAnimationFrame(() => { if (themeName === "night") after.uniforms.damp.value = trailDamp; }));
        return Promise.resolve();
      }
      after.uniforms.damp.value = 0;                       // no smearing while the camera moves
      return new Promise((resolve) => window.gsap.to(view, { ...target, duration: seconds, ease: "power2.inOut",
        onComplete: () => { if (themeName === "night") after.uniforms.damp.value = trailDamp; resolve(); } }));
    },
    setTheme,
    setTrails(d) { trailDamp = d; if (themeName === "night") after.uniforms.damp.value = d; },
    onFrame(cb) { frameCbs.push(cb); },
    onTheme(cb) { themeCbs.push(cb); cb(THEMES[themeName]); },
    pause() { running = false; cancelAnimationFrame(raf); },
    resume() { if (!running) { running = true; last = performance.now(); raf = requestAnimationFrame(loop); } },
    get paused() { return !running; },
    dispose() { running = false; cancelAnimationFrame(raf); ro.disconnect(); renderer.dispose(); },
  };
}
