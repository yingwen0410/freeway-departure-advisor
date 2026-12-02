import { el, clear, getJSON, debounce } from "./shared.js";

const $ = (id) => document.getElementById(id);
const METHOD = { LSTM: "LSTM", "LSTM-calendar": "LSTM（日曆模式）", HistAvg: "歷史同時段平均", Persistence: "車速不變", Ridge: "線性迴歸" };
const HORIZONS = ["0-1h", "1-6h", "6-24h"];
const HLABEL = { "0-1h": "1 小時內", "1-6h": "1–6 小時", "6-24h": "6–24 小時" };
const STRAT = { fuzzy_top1: "系統推薦", fuzzy_top1_ga: "系統推薦（GA 參數）", min_p50: "只挑預測最快", naive_start: "早上 8 點出發", naive_noon: "中午出發" };
const GOOD = new Set(["順暢", "穩定", "充裕", "方便", "高"]);
const BAD = new Set(["壅塞", "不穩", "危險", "不便", "低"]);
const setColor = (name) => (GOOD.has(name) ? "var(--smooth)" : BAD.has(name) ? "var(--jam)" : "var(--busy)");
const VAR_LABEL = { ratio: "預測車程比（P50 ÷ 自由車流）", unc: "不確定度（P90−P10）÷ P50", slack: "抵達餘裕（分鐘）", inconv: "時段不便（0–1）", score: "輸出：推薦度" };

function pending(svgId, text) {
  const svg = $(svgId);
  const p = document.createElement("p");
  p.className = "pending";
  p.textContent = text;
  svg.replaceWith(p);
}

function table(id, headers, rows) {
  const t = $(id);
  clear(t);
  const h = t.insertRow();
  headers.forEach((x) => { const th = document.createElement("th"); th.textContent = x; h.appendChild(th); });
  rows.forEach((r) => { const tr = t.insertRow(); r.forEach((v) => (tr.insertCell().textContent = v)); });
}

const NOT_YET = "尚未產生：完成模型訓練與評估（scripts/evaluate.py、backtest.py、ga_tune.py）後會自動出現。";

load().catch((e) => ($("load-note").textContent = `載入失敗：${e.message}`));

async function load() {
  const a = await getJSON("/api/analysis");
  mae(a.mae);
  coverage(a.coverage);
  series(a.series, a.worst);
  mfs(a.mfs);
  rules(a.rules);
  ga(a.ga, a.backtest);
  setupCalc(Boolean(a.mfs.ga));
}

// 01 ---------------------------------------------------------------
function mae(rows) {
  if (!rows) return pending("c-mae", NOT_YET);
  const svg = $("c-mae");
  const methods = Object.keys(METHOD).filter((m) => rows.some((r) => r.method === m));
  const max = Math.max(...rows.map((r) => r.mae_min));
  const rowH = 16, gH = methods.length * rowH + 30, W = 520, L = 130, R = 50;
  svg.setAttribute("viewBox", `0 0 ${W} ${HORIZONS.length * gH}`);
  HORIZONS.forEach((h, gi) => {
    const y0 = gi * gH;
    el("text", { x: 0, y: y0 + 14, "font-size": 12, fill: "var(--ink)" }, svg, HLABEL[h]);
    methods.forEach((m, mi) => {
      const r = rows.find((x) => x.horizon === h && x.method === m);
      const y = y0 + 24 + mi * rowH;
      el("text", { x: L - 8, y: y + 9, "text-anchor": "end", "font-size": 11 }, svg, METHOD[m]);
      if (!r) return;
      const w = ((W - L - R) * r.mae_min) / max;
      el("rect", { x: L, y, width: w.toFixed(1), height: 10, fill: m === "LSTM" ? "var(--jam)" : "var(--hair-strong)" }, svg);
      el("text", { x: L + w + 6, y: y + 9, "font-size": 11, class: "num" }, svg, r.mae_min.toFixed(1));
    });
  });
  const best = HORIZONS.map((h) => {
    const g = rows.filter((r) => r.horizon === h);
    const lstm = g.find((r) => r.method === "LSTM");
    const others = g.filter((r) => !r.method.startsWith("LSTM"));
    const bo = others.reduce((a, b) => (b.mae_min < a.mae_min ? b : a), others[0] || {});
    return lstm && bo.method ? `${HLABEL[h]}：LSTM ${lstm.mae_min.toFixed(1)} 分 vs 最佳基準 ${METHOD[bo.method]} ${bo.mae_min.toFixed(1)} 分` : null;
  }).filter(Boolean);
  $("p1-c").textContent = best.join("；") + "。";
  table("t-mae", ["預測距離", "方法", "MAE（分鐘）"], rows.map((r) => [HLABEL[r.horizon], METHOD[r.method] || r.method, r.mae_min.toFixed(1)]));
}

// 02 ---------------------------------------------------------------
function coverage(rows) {
  if (!rows) return pending("c-cov", NOT_YET);
  const svg = $("c-cov");
  const W = 520, L = 70, R = 30, rowH = 42;
  svg.setAttribute("viewBox", `0 0 ${W} ${rows.length * rowH + 40}`);
  const X = (v) => L + (W - L - R) * v;
  el("line", { x1: X(0.8), x2: X(0.8), y1: 14, y2: rows.length * rowH + 14, stroke: "var(--busy)" }, svg);
  el("text", { x: X(0.8), y: 10, "text-anchor": "middle", "font-size": 11, fill: "var(--busy)" }, svg, "目標 0.80");
  rows.forEach((r, i) => {
    const y = 34 + i * rowH;
    el("text", { x: L - 12, y: y + 4, "text-anchor": "end", "font-size": 12 }, svg, r.group);
    el("line", { x1: L, x2: W - R, y1: y, y2: y, stroke: "var(--hair)" }, svg);
    el("circle", { cx: X(r.coverage), cy: y, r: 6, fill: r.coverage < 0.7 ? "var(--jam)" : "var(--ink)" }, svg);
    el("text", { x: X(r.coverage), y: y + 22, "text-anchor": "middle", "font-size": 11, class: "num" }, svg, r.coverage.toFixed(2));
  });
  const low = rows.filter((r) => r.coverage < 0.7).map((r) => r.group);
  $("p2-c").textContent = low.length ? `${low.join("、")} 的範圍偏窄：模型對這類日子太有把握。` : "各組覆蓋率接近 0.80，範圍大小合理。";
  table("t-cov", ["分組", "覆蓋率"], rows.map((r) => [r.group, r.coverage.toFixed(3)]));
}

// 03 ---------------------------------------------------------------
function series(s, worst) {
  if (!s) pending("c-series", NOT_YET);
  else {
    const svg = $("c-series");
    const W = 520, H = 230, L = 34, B = 26;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const n = s.truth.length;
    const vals = s.truth.concat(s.p90, s.p10).filter((v) => v != null);
    const lo = Math.min(...vals) * 0.95, hi = Math.max(...vals) * 1.03;
    const X = (i) => L + ((W - L - 6) * i) / (n - 1), Y = (v) => H - B - ((H - B - 10) * (v - lo)) / (hi - lo);
    const band = s.p90.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).concat(s.p10.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).reverse());
    el("path", { d: `M${band.join("L")}Z`, fill: "color-mix(in oklab, var(--busy) 28%, transparent)" }, svg);
    const line = (arr, attrs) => {
      let d = "";
      arr.forEach((v, i) => { if (v == null) return; d += `${d && arr[i - 1] != null ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; });
      el("path", { d, fill: "none", ...attrs }, svg);
    };
    line(s.p50, { stroke: "var(--busy)", "stroke-width": 1.5 });
    line(s.truth, { stroke: "var(--ink)", "stroke-width": 1 });
    for (let h = Math.ceil(lo / 60); h <= hi / 60; h++) {
      el("text", { x: L - 6, y: Y(h * 60) + 4, "text-anchor": "end", "font-size": 10, class: "num" }, svg, `${h}h`);
      el("line", { x1: L, x2: W - 6, y1: Y(h * 60), y2: Y(h * 60), stroke: "var(--hair)" }, svg);
    }
    s.times.forEach((t, i) => {
      if (t.endsWith("T00:00")) el("text", { x: X(i), y: H - 6, "text-anchor": "middle", "font-size": 10, class: "num" }, svg, t.slice(5, 10).replace("-", "."));
    });
    el("line", { x1: W - 150, x2: W - 132, y1: 14, y2: 14, stroke: "var(--ink)" }, svg);
    el("text", { x: W - 128, y: 18, "font-size": 11 }, svg, "實際");
    el("line", { x1: W - 92, x2: W - 74, y1: 14, y2: 14, stroke: "var(--busy)", "stroke-width": 1.5 }, svg);
    el("text", { x: W - 70, y: 18, "font-size": 11 }, svg, "LSTM P50");
    $("p3-c").textContent = s.caption || "";
  }
  if (!worst) { table("t-worst", ["尚未產生"], []); return; }
  table("t-worst", ["路線", "出發時刻", "實際", "預測", "誤差", "分組"],
        worst.map((w) => [w.route, String(w.time).slice(0, 16), `${Math.round(w.truth_min)} 分`, `${Math.round(w.p50_min)} 分`, `${Math.round(w.err_min)} 分`, w.group]));
}

// 04 ---------------------------------------------------------------
function mfs(m) {
  const grid = $("mf-grid");
  clear(grid);
  $("ga-note").textContent = m.ga ? "實線為初始手調，虛線為 GA 調整後。" : "";
  for (const v of ["ratio", "unc", "slack", "inconv", "score"]) {
    const fig = document.createElement("figure");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `${VAR_LABEL[v]}的歸屬函數`);
    const W = 220, H = 110, P = 8;
    svg.setAttribute("viewBox", `0 0 ${W} ${H + 18}`);
    const draw = (cur, dash) => {
      const xs = cur.x, x0 = xs[0], x1 = xs[xs.length - 1];
      const X = (x) => P + ((W - 2 * P) * (x - x0)) / (x1 - x0), Y = (y) => H - (H - 18) * y;
      for (const [name, ys] of Object.entries(cur.sets)) {
        el("path", { d: "M" + xs.map((x, i) => `${X(x).toFixed(1)},${Y(ys[i]).toFixed(1)}`).join("L"), fill: "none",
                     stroke: setColor(name), "stroke-width": 1.5, "stroke-dasharray": dash || null }, svg);
        if (!dash) {
          const i = ys.indexOf(Math.max(...ys));
          el("text", { x: Math.min(W - 20, Math.max(14, X(xs[i]))), y: 12, "text-anchor": "middle", "font-size": 11, fill: setColor(name) }, svg, name);
        }
      }
      el("line", { x1: P, x2: W - P, y1: H, y2: H, stroke: "var(--hair-strong)" }, svg);
      el("text", { x: P, y: H + 14, "font-size": 10, class: "num" }, svg, String(+x0.toFixed(2)));
      el("text", { x: W - P, y: H + 14, "font-size": 10, "text-anchor": "end", class: "num" }, svg, String(+x1.toFixed(2)));
    };
    draw(m.manual[v]);
    if (m.ga && m.ga[v]) draw(m.ga[v], "4 3");
    const cap = document.createElement("figcaption");
    cap.textContent = VAR_LABEL[v];
    fig.append(svg, cap);
    grid.appendChild(fig);
  }
}

// 05 ---------------------------------------------------------------
function rules(rs) {
  table("t-rules", ["代碼", "若（前件）", "則推薦度", "說明"],
        rs.map((r) => [r.code, Object.entries(r.antecedent).map(([k, v]) => `${VAR_LABEL[k].split("（")[0]}＝${v}`).join(" 且 "), r.consequent, r.text]));
}

function setupCalc(hasGa) {
  if (hasGa) $("ga-wrap").hidden = false;
  const ids = ["ratio", "unc", "slack", "inconv"];
  const run = debounce(async () => {
    const q = new URLSearchParams();
    ids.forEach((k) => q.set(k, $(`f-${k}`).value));
    q.set("ga", $("f-ga").checked);
    const r = await getJSON(`/api/fuzzy?${q}`);
    $("o-score").textContent = r.score.toFixed(0);
    drawAgg(r);
    const ol = $("fired");
    clear(ol);
    if (!r.fired.length) { const li = document.createElement("li"); li.textContent = "沒有規則被觸發（推薦度取中間值 50）"; ol.appendChild(li); }
    r.fired.forEach((f) => {
      const li = document.createElement("li");
      li.innerHTML = `<span class="code num"></span><span class="t"></span><span class="out"></span><span class="bar" aria-hidden="true"><span></span></span><span class="w num"></span>`;
      li.querySelector(".code").textContent = f.code;
      li.querySelector(".t").textContent = f.text;
      li.querySelector(".out").textContent = `→${f.consequent}`;
      const b = li.querySelector(".bar span");
      b.style.inlineSize = `${f.strength * 100}%`;
      b.className = `c-${f.consequent}`;
      li.querySelector(".w").textContent = f.strength.toFixed(2);
      ol.appendChild(li);
    });
  }, 80);
  for (const k of ids) {
    const inp = $(`f-${k}`);
    const sync = () => {
      $(`o-${k}`).textContent = (+inp.value).toFixed(k === "slack" ? 0 : 2);
      inp.style.setProperty("--attr-min", inp.min);
      inp.style.setProperty("--attr-max", inp.max);
      inp.style.setProperty("--control-value", inp.value);
    };
    sync();
    inp.addEventListener("input", () => { sync(); run(); });
  }
  $("f-ga").addEventListener("change", run);
  run();
}

function drawAgg(r) {
  const svg = $("c-agg");
  clear(svg);
  const W = 420, H = 120, P = 10;
  svg.setAttribute("viewBox", `0 0 ${W} ${H + 18}`);
  const X = (x) => P + ((W - 2 * P) * x) / 100, Y = (y) => H - (H - 10) * y;
  const pts = r.aggregate.x.map((x, i) => `${X(x).toFixed(1)},${Y(r.aggregate.mu[i]).toFixed(1)}`);
  el("path", { d: `M${X(0)},${H}L${pts.join("L")}L${X(100)},${H}Z`, fill: "color-mix(in oklab, var(--ink) 14%, transparent)", stroke: "var(--ink-2)" }, svg);
  el("line", { x1: X(r.score), x2: X(r.score), y1: 4, y2: H, stroke: "var(--jam)", "stroke-width": 1.5 }, svg);
  el("text", { x: X(r.score) + 5, y: 14, "font-size": 11, fill: "var(--jam)" }, svg, `重心 ${r.score.toFixed(0)}`);
  el("line", { x1: P, x2: W - P, y1: H, y2: H, stroke: "var(--hair-strong)" }, svg);
  [0, 50, 100].forEach((v) => el("text", { x: X(v), y: H + 14, "text-anchor": "middle", "font-size": 10, class: "num" }, svg, String(v)));
}

// 06 ---------------------------------------------------------------
function ga(g, bt) {
  if (!g && !bt) return pending("c-ga", NOT_YET);
  const svg = $("c-ga");
  const W = 520, H = 200;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  if (g) {
    const h = g.history, lo = Math.min(...h), hi = Math.max(...h);
    const X = (i) => 40 + (200 * i) / Math.max(1, h.length - 1), Y = (v) => 20 + (140 * (v - lo)) / Math.max(1e-9, hi - lo);
    el("path", { d: "M" + h.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("L"), fill: "none", stroke: "var(--ink)", "stroke-width": 1.4 }, svg);
    el("text", { x: 36, y: 24, "text-anchor": "end", "font-size": 10, class: "num" }, svg, hi.toFixed(0));
    el("text", { x: 36, y: 164, "text-anchor": "end", "font-size": 10, class: "num" }, svg, lo.toFixed(0));
    el("text", { x: 140, y: 190, "text-anchor": "middle", "font-size": 11 }, svg, `世代（共 ${h.length}）`);
  } else {
    el("text", { x: 40, y: 100, "font-size": 11 }, svg, "GA 尚未執行");
  }
  if (bt) {
    const rows = bt.filter((r) => STRAT[r.strategy]);
    const max = Math.max(...rows.map((r) => r.mean_tt_min)), min = Math.min(...rows.map((r) => r.mean_tt_min));
    rows.sort((a, b) => a.mean_tt_min - b.mean_tt_min).forEach((r, i) => {
      const y = 36 + i * 38;
      el("text", { x: 280, y, "font-size": 12 }, svg, STRAT[r.strategy]);
      el("text", { x: W - 4, y, "text-anchor": "end", "font-size": 12, class: "num" }, svg, `${Math.round(r.mean_tt_min)} 分`);
      el("rect", { x: 280, y: y + 6, width: (20 + (200 * (r.mean_tt_min - min)) / Math.max(1, max - min)).toFixed(1), height: 4,
                   fill: r.strategy === "fuzzy_top1" ? "var(--ink)" : r.strategy === "naive_noon" ? "var(--jam)" : "var(--hair-strong)" }, svg);
    });
    const f = rows.find((r) => r.strategy === "fuzzy_top1"), m = rows.find((r) => r.strategy === "min_p50");
    const fmt = (v, d = 1) => (v == null || Number.isNaN(v) ? "—" : Number(v).toFixed(d));
    let cap = f ? `系統推薦平均 ${Math.round(f.mean_tt_min)} 分鐘、準時率 ${Math.round(f.on_time_rate * 100)}%，比中午出發平均省 ${Math.round(f.saved_vs_noon_min)} 分鐘。` : "";
    if (f && m && f.tight_arrivals != null) {
      cap += `平均車程比「只挑預測最快」多 ${fmt(f.mean_tt_min - m.mean_tt_min)} 分鐘；換來的是抵達時離期限最近仍有 ${Math.round(f.min_buffer_min)} 分鐘（只挑最快：${Math.round(m.min_buffer_min)} 分鐘），離期限不到 30 分鐘的情境 ${f.tight_arrivals} 次 vs ${m.tight_arrivals} 次。`;
    }
    $("p6-c").textContent = cap;
    table("t-bt", ["策略", "平均實際車程（分）", "準時率", "相對中午省（分）", "比預告多花（分，平均）", "超過 P90 比例", "最久車程（分）", "離期限最近（分）", "離期限 < 30 分（次）", "情境數"],
          rows.map((r) => [STRAT[r.strategy], fmt(r.mean_tt_min), `${Math.round(r.on_time_rate * 100)}%`, fmt(r.saved_vs_noon_min),
                           fmt(r.late_surprise_min), r.over_p90_rate == null ? "—" : `${Math.round(r.over_p90_rate * 100)}%`,
                           fmt(r.worst_tt_min, 0), fmt(r.min_buffer_min, 0), r.tight_arrivals ?? "—", r.n]));
  }
}
