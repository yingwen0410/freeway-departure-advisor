// Motion maths for the homepage story: every animated value is a pure function of elapsed time.

// damped spring step response (0 -> 1 with overshoot); f = frequency (Hz), z = damping ratio
export function spring(t, f = 2.2, z = 0.55) {
  if (t <= 0) return 0;
  const w = 2 * Math.PI * f, wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
}

// one-off emphasis: rests at 1, swells, settles back (used to widen the jam once on arrival)
export function pulse(t, amp = 0.9, f = 2, decay = 3) {
  if (t <= 0) return 1;
  return 1 + amp * Math.exp(-decay * t) * Math.sin(Math.PI * f * t) ** 2;
}

// linear 0..1 over `dur` seconds after `delay`
export const progress = (t, dur, delay = 0) => Math.min(Math.max((t - delay) / dur, 0), 1);

const smooth = (x) => x * x * (3 - 2 * x);

// story time-step index while sweeping from i0 to i1 over `dur` seconds (eased)
export function indexAt(t, dur, i0, i1) {
  return Math.round(i0 + (i1 - i0) * smooth(progress(t, dur)));
}

export function clockLabel(min) {
  const m = Math.max(0, Math.round(min));
  return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

// scroll position -> active scene and its local progress; heights are the scroll lengths of each scene
export function sceneAt(y, heights) {
  let top = 0;
  for (let i = 0; i < heights.length; i++) {
    if (y < top + heights[i] || i === heights.length - 1) return { i, p: Math.min(Math.max((y - top) / heights[i], 0), 1) };
    top += heights[i];
  }
  return { i: 0, p: 0 };
}

// wipe strip k of n at cover fraction f (0..1): strips start one after another, each eased
export function stripScale(f, k, n, lag = 0.45) {
  const span = 1 - lag, start = (lag * k) / Math.max(n - 1, 1);
  const x = Math.min(Math.max((f - start) / span, 0), 1);
  return x * x * (3 - 2 * x);
}

// progress inside [a, b] of an outer progress p, clamped 0..1
export const segment = (p, a, b) => Math.min(Math.max((p - a) / (b - a), 0), 1);
