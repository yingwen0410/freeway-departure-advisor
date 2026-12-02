// Slanted-panel wipe: dark strips sweep in from the left, cover the screen, run onCovered, then sweep out to the right.
// Reduced motion: a plain cross-fade of one full panel instead.
import { reducedMotion } from "./scene.js";

const STRIPS = 6;
let layer;

function ensureLayer() {
  if (layer) return layer;
  layer = document.createElement("div");
  layer.className = "wipe";
  layer.setAttribute("aria-hidden", "true");
  for (let i = 0; i < STRIPS; i++) {
    const s = document.createElement("i");
    s.style.setProperty("--i", i);
    layer.append(s);
  }
  document.body.append(layer);
  return layer;
}

export function wipe(onCovered = () => {}, { startCovered = false } = {}) {
  const el = ensureLayer(), strips = [...el.children], gsap = window.gsap;
  el.style.visibility = "visible";
  if (!gsap || reducedMotion()) {
    el.classList.add("fade");
    return Promise.resolve(onCovered()).then(() => { el.style.visibility = "hidden"; el.classList.remove("fade"); });
  }
  return new Promise((resolve) => {
    const tl = gsap.timeline({ onComplete: () => { el.style.visibility = "hidden"; resolve(); } });
    if (startCovered) gsap.set(strips, { scaleX: 1, transformOrigin: "100% 50%" });
    else {
      gsap.set(strips, { scaleX: 0, transformOrigin: "0% 50%" });
      tl.to(strips, { scaleX: 1, duration: 0.42, ease: "power3.in", stagger: 0.045 });
    }
    tl.add(() => { tl.pause(); Promise.resolve(onCovered()).then(() => tl.resume()); });
    tl.set(strips, { transformOrigin: "100% 50%" });
    tl.to(strips, { scaleX: 0, duration: 0.5, ease: "power3.out", stagger: 0.045 }, "+=0.06");
  });
}

export function coverNow() {
  const el = ensureLayer();
  el.style.visibility = "visible";
  for (const s of el.children) s.style.transform = "scaleX(1)";
}

// Scroll-scrubbed wipe: cover (0..1) sweeps strips in from the left; uncover (0..1) sweeps them out to the right.
import { stripScale } from "./motion-math.js";
export function setWipe(cover, uncover = 0) {
  const el = ensureLayer(), strips = [...el.children], n = strips.length;
  const on = cover > 0 && uncover < 1;
  el.style.visibility = on ? "visible" : "hidden";
  if (!on) return;
  strips.forEach((s, k) => {
    const sc = uncover > 0 ? 1 - stripScale(uncover, k, n) : stripScale(cover, k, n);
    s.style.transformOrigin = uncover > 0 ? "100% 50%" : "0% 50%";
    s.style.transform = `scaleX(${sc})`;
  });
}
