// Timeline maths (pure).
export const clampIndex = (i, n) => Math.min(Math.max(Math.round(i), 0), n - 1);
export const indexFromX = (x, width, n) => clampIndex(Math.floor((x / width) * n), n);

// Route-level class from travel time relative to the fastest predicted time (same thresholds as the ribbon).
export function cellState(p50, best) {
  const r = p50 / best;
  return r < 1.12 ? "smooth" : r < 1.35 ? "busy" : "jam";
}
