// Shared projection for the 3D Taiwan scene: lon/lat -> scene x/z (y is up, north = -z).
export const K = 100;            // scene units per degree of latitude
export const LAT0 = 23.7;
export const LON0 = 121.0;
export const ELEV_SCALE = 0.006; // scene units per metre (≈ 3x vertical exaggeration)
const COS0 = Math.cos((LAT0 * Math.PI) / 180);

export function project(lon, lat) {
  return { x: (lon - LON0) * COS0 * K, z: -(lat - LAT0) * K };
}

export function unproject(x, z) {
  return { lon: x / (COS0 * K) + LON0, lat: -z / K + LAT0 };
}

// Chain of segments -> polyline offset sideways (south-bound +, north-bound -), with cumulative lengths.
export function polylineFromGeometry(segments, offset) {
  const raw = [];
  segments.forEach((s, i) => {
    if (i === 0) raw.push(project(...s.from_lonlat));
    raw.push(project(...s.to_lonlat));
  });
  const n = raw.length;
  const normals = raw.map((_, i) => {
    const a = raw[Math.max(0, i - 1)], b = raw[Math.min(n - 1, i + 1)];
    const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
    return { x: -dz / len, z: dx / len };
  });
  const points = raw.map((p, i) => ({ x: p.x + normals[i].x * offset, z: p.z + normals[i].z * offset }));
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  // segment index boundaries: segment k spans vertices k..k+1
  return { points, cum, length: cum[n - 1] };
}

export function pointAt(poly, s) {
  const { points, cum, length } = poly;
  const d = Math.min(Math.max(s, 0), length);
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const a = points[i - 1], b = points[i];
  const span = cum[i] - cum[i - 1] || 1;
  const t = (d - cum[i - 1]) / span;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, heading: Math.atan2(b.x - a.x, -(b.z - a.z)) };
}

// Position at fraction s (0..1) through segment k of the polyline.
export function pointOnSegment(poly, k, s) {
  return pointAt(poly, poly.cum[k] + (poly.cum[k + 1] - poly.cum[k]) * s);
}
