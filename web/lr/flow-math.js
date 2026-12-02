// Pure maths behind the light trails (unit-tested with node:test).
export const VEH_PER_DOT = 20;
const MIN_SPEED = 10; // km/h floor so stalled segments still drain

// Dots that should be on a segment right now: flow (veh/min) x time on segment (min) / vehicles per dot.
export function targetCount(veh5, ttMin, vehPerDot = VEH_PER_DOT) {
  if (!(veh5 > 0) || !(ttMin > 0)) return 0;
  return Math.round(((veh5 / 5) * ttMin) / vehPerDot);
}

export function ttFromSpeed(km, speedKmh) {
  return (60 * km) / Math.max(speedKmh || 0, MIN_SPEED);
}

// Advance a particle {seg, s} by dtSimMin simulated minutes; null once it leaves the last segment.
export function stepParticle(p, segs, dtSimMin) {
  let seg = p.seg, s = p.s, left = dtSimMin;
  while (left > 0) {
    const tt = Math.max(segs[seg].ttMin, 1e-6);
    const need = (1 - s) * tt;
    if (left < need) return { seg, s: s + left / tt };
    left -= need;
    seg += 1;
    s = 0;
    if (seg >= segs.length) return null;
  }
  return { seg, s };
}

export function qualityScaler(fpsSamples) {
  if (!fpsSamples.length) return 1;
  const avg = fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length;
  return avg < 30 ? 0.6 : avg < 45 ? 0.8 : 1;
}
