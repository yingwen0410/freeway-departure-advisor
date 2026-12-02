// Shared helpers for the Corridor Instrument pages.
export const SVGNS = "http://www.w3.org/2000/svg";

export function el(tag, attrs = {}, parent = null, text = null) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, v);
  if (text !== null) n.textContent = text;
  if (parent) parent.appendChild(n);
  return n;
}

export function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

const DOW = ["日", "一", "二", "三", "四", "五", "六"];

// API timestamps are Taiwan wall-clock "YYYY-MM-DDTHH:MM" without zone; parse as local-naive.
export function parseT(s) {
  const [d, t] = s.split("T");
  const [y, m, day] = d.split("-").map(Number);
  const [hh, mm] = t.split(":").map(Number);
  return new Date(y, m - 1, day, hh, mm);
}

export function isoT(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
}

export const hhmm = (s) => s.slice(11, 16);
export function dateLabel(s) {
  const d = parseT(s);
  return `${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")} 星期${DOW[d.getDay()]}`;
}

export function duration(min) {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  return h ? `${h} 小時 ${m % 60} 分` : `${m} 分`;
}

export function shortDur(min) {
  const m = Math.round(min);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

export const STATE_TEXT = { smooth: "順暢", busy: "車多", jam: "壅塞", unknown: "無資料" };
export const STATE_VAR = { smooth: "var(--smooth)", busy: "var(--busy)", jam: "var(--jam)", unknown: "var(--hair-strong)" };

// Route-level class from travel time relative to the fastest predicted time.
export function ttState(p50, best) {
  const r = p50 / best;
  return r < 1.12 ? "smooth" : r < 1.35 ? "busy" : "jam";
}

export async function getJSON(url, opts) {
  const res = await fetch(url, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || `伺服器回應 ${res.status}`);
  return body;
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
