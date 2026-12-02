// Two looks: "night" (Taiwan in a dark sea, default) and "day" (for washed-out projectors).
// low/high: lowland and mountain land colours; sea: deep water; shallow: water near the coast.
export const THEMES = {
  night: { bg: "#0a1520", sea: "#0a1520", shallow: "#16384a", low: "#6f7d5e", high: "#b3a993", casing: "#0d1117",
    nodata: "#c9ced6", smooth: "#3fc46e", busy: "#f2b136", jam: "#e8453a", dot: "#ffffff", text: "#f5f2ea" },
  day: { bg: "#dbe5eb", sea: "#dbe5eb", shallow: "#b5d0dc", low: "#cfd3bd", high: "#efeadf", casing: "#2a2f36",
    nodata: "#8d939b", smooth: "#1f9a4d", busy: "#d08a00", jam: "#c9281e", dot: "#1b1f24", text: "#14181d" },
};

export function applyTheme(name, root = document.documentElement) {
  const t = THEMES[name];
  if (!t) throw new Error(`unknown theme ${name}`);
  root.dataset.theme = name;
  for (const k of ["bg", "text", "smooth", "busy", "jam", "nodata"]) root.style.setProperty(`--${k}`, t[k]);
  return t;
}
