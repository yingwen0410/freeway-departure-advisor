// Traffic state of a road stretch from the speeds of its directions (km/h); the slower direction wins.
export function roadState(speeds) {
  const v = speeds.filter((s) => s != null && Number.isFinite(s));
  if (!v.length) return "nodata";
  const s = Math.min(...v);
  return s >= 70 ? "smooth" : s >= 40 ? "busy" : "jam";
}
