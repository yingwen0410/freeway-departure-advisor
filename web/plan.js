import {
  el, clear, parseT, isoT, hhmm, dateLabel, duration, shortDur,
  STATE_TEXT, STATE_VAR, ttState, getJSON, debounce,
} from "./shared.js";
import {selection, destinationOptions, routeLoader} from './route-picker.js';
import {renderCompare, timetableNotes} from './compare.js';
import {createTripSession} from './trip-session.js';

const $ = (id) => document.getElementById(id);
const MAJOR = ["桃園", "新竹", "台中", "嘉義"];
let meta = null;
let plan = null;
let proj = null;
const loadRoute = routeLoader(getJSON);
const routeId = () => `${$('origin').value}-${$('dest').value}`;
const routeSummary = () => meta.routes.find(r => r.id === routeId());
const session = createTripSession(getJSON);
let submitting = false;
let comparisonFilter = 'all';

// ------------------------------------------------------------------ boot
init().catch((e) => showStatus(`無法載入：${e.message}`));

async function init() {
  meta = await getJSON("/api/meta");
  for (const id of ['origin', 'dest']) {
    for (const c of meta.cities) {
      const o = document.createElement('option');
      o.value = c.code; o.textContent = c.name;
      $(id).appendChild(o);
    }
    $(id).addEventListener('change', () => changeRoute().catch(e => showStatus(e.message)));
  }
  const initial = meta.routes.find(r => r.id === 'KHH-TNN') || meta.routes[0];
  if (initial) [$('origin').value, $('dest').value] = initial.id.split('-');
  setDefaults();
  $("trip").addEventListener("submit", onSubmit);
  for (const id of ["day", "latest"]) $(id).addEventListener("input", () => changeRoute().catch(e=>showStatus(e.message)));
  $('avoid_night').addEventListener('change',()=>changeRoute().catch(e=>showStatus(e.message)));
  $("when").addEventListener("input", onScrub);
  for (const b of document.querySelectorAll("#feedback button")) b.addEventListener("click", onFeedback);
  for (const b of document.querySelectorAll('#compare-filters button')) b.addEventListener('click', () => {
    comparisonFilter=b.dataset.filter; showCompare();
  });
  await changeRoute();
}

async function currentRoute() { return loadRoute(routeId()); }

function validateSelection() {
  const state = selection($('origin').value, $('dest').value, meta.routes);
  $('go').disabled = submitting || !state.valid;
  setError(state.error);
  return state.valid;
}

async function changeRoute() {
  session.invalidate();
  resetResults();
  for (const c of destinationOptions($('origin').value, meta.cities, meta.routes)) {
    [...$('dest').options].find(o => o.value === c.code).disabled = c.disabled;
  }
  setTitle();
  clear($('map'));
  if (validateSelection()) await drawBaseMap();
}

function setTitle() {
  $("t-origin").textContent = meta.cities.find(c => c.code === $('origin').value)?.name || '';
  $("t-dest").textContent = meta.cities.find(c => c.code === $('dest').value)?.name || '';
}

function setDefaults() {
  const now = parseT(meta.now);
  const day = new Date(now);
  if (now.getHours() >= 21) day.setDate(day.getDate() + 1);     // late evening: plan tomorrow
  $("day").value = isoT(day).slice(0, 10);
  $("day").min = isoT(now).slice(0, 10);
  $("latest").value = "";
}

// The whole chosen day is the departure window (from now if it is today); the model picks the hour.
function tripWindow() {
  const d = $("day").value;
  const today = meta.now.slice(0, 10);
  const from = d === today ? meta.now.slice(0, 16) : `${d}T00:00`;
  return { depart_from: from, depart_to: `${d}T23:55`, latest: $("latest").value || null };
}

// ------------------------------------------------------------------ submit
function setError(msg) {
  const e = $("form-error");
  e.textContent = msg;
  e.hidden = !msg;
}

function showStatus(msg) {
  const s = $("status");
  s.textContent = msg || "";
  s.hidden = !msg;
}

function resetResults() {
  plan = null;
  session.clearComparison();
  for (const id of ["decision", "ribbon-sec", "alt-sec", "scrubber", "compare"]) $(id).hidden = true;
  $("empty").hidden = false;
  showStatus("");
}

async function onSubmit(ev) {
  ev.preventDefault();
  if (!validateSelection()) return;
  if (!$("day").value) return setError("請選擇哪一天出發。");
  const w = tripWindow();
  if (w.depart_to <= w.depart_from) return setError("今天已經太晚了，請選明天以後。");
  if (w.latest && w.latest <= w.depart_from) return setError("最晚抵達要晚於現在。");
  setError("");
  const go = $("go");
  const request = session.capture({origin:$('origin').value,dest:$('dest').value,date:$('day').value,
    route:routeId(),...w,avoid_night:$('avoid_night').checked});
  submitting = true;
  go.disabled = true;
  go.textContent = "計算中…";
  try {
    const result = await getJSON("/api/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({route:request.route,depart_from:request.depart_from,depart_to:request.depart_to,
        latest:request.latest,avoid_night:request.avoid_night}),
    });
    if (!session.current(request)) return;
    plan = result;
    await render(request);
    if (session.current(request)) await loadCompare(request);
  } catch (e) {
    if (session.current(request)) { resetResults(); setError(e.message); }
  } finally {
    submitting = false;
    go.disabled = !selection($('origin').value, $('dest').value, meta.routes).valid;
    go.textContent = "推薦出發時間";
  }
}

async function loadCompare(request) {
  $('compare-table').replaceChildren();
  $('compare-empty').hidden=true;
  try {
    const result=await session.loadCompare(request);
    if (!result) return;
    $('compare-notes').textContent=timetableNotes(result,request.origin,request.dest).join(' ');
    $('compare').hidden=false;
    showCompare();
  } catch(e) {
    if (!session.current(request)) return;
    $('compare').hidden=false;
    $('compare-notes').textContent=`無法載入班次：${e.message}`;
    $('compare-table').replaceChildren();
  }
}

function showCompare() {
  const comparison=session.comparison;
  if (!comparison) return;
  const count=renderCompare($('compare-table'),comparison.rows,comparisonFilter);
  $('compare-empty').hidden=!!count;
  $('compare-empty').textContent=comparison.rows.length ? '這個交通方式沒有班次資料' : '這段沒有客運或鐵路班次資料';
  for (const b of document.querySelectorAll('#compare-filters button')) b.setAttribute('aria-pressed',String(b.dataset.filter===comparisonFilter));
}

// ------------------------------------------------------------------ render
async function render(request) {
  $("empty").hidden = true;
  const notes = [];
  if (plan.warning) notes.push(plan.warning);
  if (plan.mode === 'calendar') notes.push('依往年同類日子推估，請參考 P10–P90 範圍。');
  if (!plan.feasible && plan.message) notes.push(plan.message);
  showStatus(notes.join(" "));
  $("data-time").textContent = plan.data_time
    ? `路況資料 ${plan.data_time.replace("T", " ")}` : "沒有即時路況（日曆模式）";
  renderDecision();
  renderRibbon();
  renderAlternatives();
  setupScrubber();
  await drawBaseMap();
  if (!session.current(request) || !plan) return;
  if (plan.map.segments.length) paintSegments(plan.map.segments);
}

function renderDecision() {
  const b = plan.best;
  const sec = $("decision");
  if (!b) { sec.hidden = true; return; }
  sec.hidden = false;
  $("decision-label").firstChild.textContent = plan.feasible ? "建議出發 " : "最早抵達的選項 ";
  $("d-date").textContent = dateLabel(b.depart);
  $("d-time").textContent = hhmm(b.depart);
  const dest = routeSummary().dest;
  $("d-summary").textContent = `約 ${duration(b.p50)}抵達${dest}，預計 ${hhmm(b.arrive)}；P10–P90 車程 ${shortDur(b.p10)}–${shortDur(b.p90)}`;
  const sv = $("d-savings");
  clear(sv);
  const parts = [];
  if (plan.savings && plan.savings.minutes > 0) {
    sv.append(`比${plan.savings.vs}少塞 `);
    const bb = document.createElement("b");
    bb.className = "num";
    bb.textContent = plan.savings.minutes;
    sv.append(bb, " 分鐘，");
  }
  const pct = Math.round(b.on_time_prob * 100);
  sv.append(pct >= 99 ? "幾乎確定能準時抵達" : pct < 5 ? "準時抵達的機會很低" : `準時抵達機率約 ${pct}%`);
  void parts;
  const ul = $("d-reasons");
  clear(ul);
  const add = (cls, tag, text) => {
    const li = document.createElement("li");
    li.className = cls;
    const s = document.createElement("span");
    s.className = "tag";
    s.textContent = tag;
    li.append(s, text);
    ul.appendChild(li);
  };
  b.pros.forEach((t) => add("pro", "優點", t));
  b.notes.forEach((t) => add("note", "留意", t));
  b.cons.forEach((t) => add("con", "注意", t));
}

function ribbonSlice() {
  const r = plan.ribbon;
  if (!r) return null;
  const start = parseT(r.start).getTime();
  const w0 = parseT(r.window[0]).getTime(), w1 = parseT(r.window[1]).getTime();
  const pad = 3 * 3600e3;
  const out = [];
  for (let i = 0; i < r.p50.length; i++) {
    const t = start + i * 300e3;
    if (t < w0 - pad || t > w1 + pad) continue;
    out.push({ t, p50: r.p50[i], p10: r.p10[i], p90: r.p90[i], inwin: t >= w0 && t <= w1 });
  }
  return { cells: out, w0, w1 };
}

function renderRibbon() {
  const s = ribbonSlice();
  const sec = $("ribbon-sec");
  if (!s || !s.cells.length) { sec.hidden = true; return; }
  sec.hidden = false;
  const svg = $("ribbon");
  clear(svg);
  const W = 640, top = 22, H = 40, n = s.cells.length, cw = W / n;
  svg.setAttribute("viewBox", `0 0 ${W} 92`);
  const best = Math.min(...s.cells.map((c) => c.p50));
  s.cells.forEach((c, i) => {
    const st = ttState(c.p50, best);
    el("rect", { x: (i * cw).toFixed(2), y: top, width: (cw + 0.4).toFixed(2), height: H,
                 fill: STATE_VAR[st], opacity: c.inwin ? 1 : 0.32 }, svg);
  });
  const idx = (t) => (t - s.cells[0].t) / 300e3;
  const x0 = Math.max(0, idx(s.w0)) * cw, x1 = Math.min(n, idx(s.w1) + 1) * cw;
  el("path", { d: `M${x0},${top - 4}V${top - 9}H${x1}V${top - 4}`, class: "win" }, svg);
  el("text", { x: (x0 + x1) / 2, y: top - 12, "text-anchor": "middle", "font-size": 10 }, svg, "可出發時段");
  if (plan.best) {
    const bx = (idx(parseT(plan.best.depart).getTime()) + 0.5) * cw;
    el("path", { d: `M${bx - 5},${top + H + 11}L${bx + 5},${top + H + 11}L${bx},${top + H + 3}Z`, class: "marker" }, svg);
  }
  for (let i = 0; i < n; i++) {
    const d = new Date(s.cells[i].t);
    if (d.getMinutes() === 0 && d.getHours() % 3 === 0) {
      el("line", { x1: i * cw, x2: i * cw, y1: top + H, y2: top + H + 3, stroke: "currentColor" }, svg);
      el("text", { x: i * cw, y: top + H + 24, "text-anchor": "middle", "font-size": 10, class: "num" }, svg,
         `${String(d.getHours()).padStart(2, "0")}:00`);
    }
  }
  const tb = $("ribbon-table");
  clear(tb);
  const head = tb.insertRow();
  for (const h of ["出發", "預測車程", "可能範圍", "路況"]) { const th = document.createElement("th"); th.textContent = h; head.appendChild(th); }
  s.cells.filter((c) => new Date(c.t).getMinutes() === 0 && c.inwin).forEach((c) => {
    const tr = tb.insertRow();
    const d = new Date(c.t);
    [`${isoT(d).replace("T", " ")}`, shortDur(c.p50), `${shortDur(c.p10)}–${shortDur(c.p90)}`, STATE_TEXT[ttState(c.p50, best)]]
      .forEach((v) => (tr.insertCell().textContent = v));
  });
}

function renderAlternatives() {
  const ol = $("alts");
  clear(ol);
  const rows = [];
  plan.alternatives.forEach((o, i) => rows.push({ idx: String(i + 2), t: hhmm(o.depart), note: o.pros[0] || o.notes[0] || o.cons[0] || "", p50: o.p50 }));
  plan.compare.forEach((c) => rows.push({ idx: "—", t: hhmm(c.depart), note: `${c.label}（對照）`, p50: c.p50 }));
  $("alt-sec").hidden = !rows.length && !plan.best;
  if (!rows.length) return;
  const all = rows.map((r) => r.p50).concat(plan.best ? [plan.best.p50] : []);
  const lo = Math.min(...all), hi = Math.max(...all);
  for (const r of rows) {
    const li = document.createElement("li");
    const st = ttState(r.p50, lo);
    li.innerHTML = `<span class="idx num"></span><span class="t num"></span><span class="note"></span>
      <span class="bar" aria-hidden="true"><span></span></span><span class="dur num"></span>`;
    li.querySelector(".idx").textContent = r.idx;
    li.querySelector(".t").textContent = r.t;
    li.querySelector(".note").textContent = r.note;
    li.querySelector(".dur").textContent = shortDur(r.p50);
    const bar = li.querySelector(".bar span");
    bar.style.inlineSize = `${hi > lo ? 15 + 85 * (r.p50 - lo) / (hi - lo) : 50}%`;
    bar.style.background = STATE_VAR[st];
    ol.appendChild(li);
  }
}

// ------------------------------------------------------------------ map
function project(coast) {
  let minX = 180, maxX = -180, minY = 90, maxY = -90;
  for (const ring of coast) for (const [x, y] of ring) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const k = Math.cos((23.7 * Math.PI) / 180);
  const H = 760, scale = (H - 40) / (maxY - minY);
  const mapW = (maxX - minX) * k * scale;
  const left = 150, W = left + mapW + 230;
  return { W, H, f: ([lon, lat]) => [left + (lon - minX) * k * scale, 20 + (maxY - lat) * scale] };
}

async function drawBaseMap() {
  const request = session.capture({route:routeId()});
  const route = await currentRoute();
  if (!session.current(request)) return;
  const svg = $("map");
  clear(svg);
  proj = project(meta.coast);
  svg.setAttribute("viewBox", `0 0 ${proj.W.toFixed(0)} ${proj.H}`);
  for (const lon of [120, 121, 122]) for (const lat of [22, 23, 24, 25]) {
    const [x, y] = proj.f([lon, lat]);
    el("path", { d: `M${x - 4},${y}H${x + 4}M${x},${y - 4}V${y + 4}`, class: "grat" }, svg);
  }
  const g = el("g", { "aria-hidden": "true" }, svg);
  for (const ring of meta.coast) {
    el("path", { d: "M" + ring.map((p) => proj.f(p).map((v) => v.toFixed(1)).join(",")).join("L") + "Z", class: "coast" }, g);
  }
  el("g", { id: "corridor" }, svg);
  el("g", { id: "callouts", "aria-hidden": "true" }, svg);
  paintSegments(route.geometry.map((s) => ({ ...s, state: "unknown" })), true);
  labelPlaces(route.geometry);
}

function labelPlaces(geom) {
  if (!geom.length) return;
  const svg = $("map");
  const g = el("g", { "aria-hidden": "true" }, svg);
  const route = routeSummary();
  const picks = [{ name: route.origin, lonlat: geom[0].from_lonlat, km: geom[0].km_from, east: true }];
  for (const name of MAJOR) {
    const s = geom.find((x) => x.label.startsWith(name));
    if (s && name !== route.origin && name !== route.dest) picks.push({ name, lonlat: s.from_lonlat, km: s.km_from });
  }
  const last = geom[geom.length - 1];
  picks.push({ name: route.dest, lonlat: last.to_lonlat, km: last.km_to, east: route.dest === "台北" });
  const seen = new Set();
  for (const p of picks) {
    if (seen.has(p.name)) continue;
    seen.add(p.name);
    const [x, y] = proj.f(p.lonlat);
    el("circle", { cx: x, cy: y, r: 3.5, class: "dot" }, g);
    if (p.east) {
      el("text", { x: x + 14, y: y - 6, class: "lbl" }, g, p.name);
      el("text", { x: x + 14, y: y + 12, class: "km" }, g, `${Math.round(p.km)} K`);
    } else {
      el("text", { x: x - 14, y: y + 5, "text-anchor": "end", class: "lbl" }, g, p.name);
      el("text", { x: x - 20 - 17 * p.name.length, y: y + 5, "text-anchor": "end", class: "km" }, g, `${Math.round(p.km)} K`);
    }
  }
}

function paintSegments(segs, base = false) {
  const g = $("corridor");
  if (!g) return;
  clear(g);
  for (const s of segs) {
    const [ax, ay] = proj.f(s.from_lonlat), [bx, by] = proj.f(s.to_lonlat);
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const nx = -(by - ay) / len, ny = (bx - ax) / len;
    const k = Math.max(2, Math.round(len / 1.8));
    const col = STATE_VAR[s.state] || STATE_VAR.unknown;
    const half = s.state === "jam" ? 8 : s.state === "busy" ? 6.5 : 5;
    let d = "";
    for (let i = 0; i < k; i++) {
      const x = ax + ((bx - ax) * i) / k, y = ay + ((by - ay) * i) / k;
      d += `M${(x - nx * half).toFixed(1)},${(y - ny * half).toFixed(1)}L${(x + nx * half).toFixed(1)},${(y + ny * half).toFixed(1)}`;
    }
    el("path", { d, stroke: col, class: "tick" }, g);
    if (!base) {
      const hit = el("path", { d: `M${ax},${ay}L${bx},${by}`, class: "seg-hit", tabindex: 0, role: "img",
        "aria-label": `${s.label}：${STATE_TEXT[s.state]}${s.enter ? `，約 ${hhmm(s.enter)} 經過` : ""}` }, g);
      el("title", {}, hit, `${s.label}  ${STATE_TEXT[s.state]}${s.enter ? `｜${hhmm(s.enter)} 經過｜約 ${Math.round(s.tt_min)} 分` : ""}`);
    }
  }
  if (!base) { callouts(segs); segTable(segs); }
}

function callouts(segs) {
  const g = $("callouts");
  clear(g);
  const runs = [];
  let cur = null;
  segs.forEach((s) => {
    const bad = s.state === "jam" || s.state === "busy";
    if (bad && cur && cur.state === s.state) cur.segs.push(s);
    else if (bad) { cur = { state: s.state, segs: [s] }; runs.push(cur); } else cur = null;
  });
  const extra = (r) => r.segs.reduce((a, s) => a + s.tt_min * (1 - 1 / s.ratio), 0);
  runs.sort((a, b) => extra(b) - extra(a));
  const top = runs.filter((r) => extra(r) >= 3).slice(0, 2).sort((a, b) => a.segs[0].km_from - b.segs[0].km_from);
  const colX = proj.W - 210;
  top.forEach((r) => {
    const first = r.segs[0], last = r.segs[r.segs.length - 1];
    const mid = r.segs[Math.floor(r.segs.length / 2)];
    const [x, y] = proj.f(mid.from_lonlat);
    const name = `${first.label.split("—")[0]}—${last.label.split("—")[1] || last.label}`;
    el("path", { d: `M${x + 10},${y}L${colX - 8},${y}`, class: "leader" }, g);
    el("text", { x: colX, y: y + 4, class: "call" }, g, `${name}　${STATE_TEXT[r.state]}`);
    el("text", { x: colX, y: y + 21, class: "call-sub" }, g, `${hhmm(first.enter)} 經過，多花 ${Math.round(extra(r))} 分鐘`);
  });
}

function segTable(segs) {
  const tb = $("seg-table");
  clear(tb);
  const head = tb.insertRow();
  for (const h of ["路段", "里程", "經過時間", "路況", "預估車程"]) { const th = document.createElement("th"); th.textContent = h; head.appendChild(th); }
  for (const s of segs) {
    const tr = tb.insertRow();
    [s.label, `${s.km_from}–${s.km_to} K`, s.enter ? hhmm(s.enter) : "—", STATE_TEXT[s.state], s.tt_min ? `${Math.round(s.tt_min)} 分` : "—"]
      .forEach((v) => (tr.insertCell().textContent = v));
  }
}

// ------------------------------------------------------------------ scrubber
function setupScrubber() {
  const s = ribbonSlice();
  const box = $("scrubber");
  if (!s || !plan.best) { box.hidden = true; return; }
  const inwin = s.cells.filter((c) => c.inwin);
  if (!inwin.length) { box.hidden = true; return; }
  box.hidden = false;
  const r = $("when");
  r.min = 0;
  r.max = inwin.length - 1;
  r.dataset.cells = JSON.stringify(inwin.map((c) => [c.t, c.p50]));
  const bestT = parseT(plan.best.depart).getTime();
  r.value = Math.max(0, inwin.findIndex((c) => c.t === bestT));
  syncSlider();
  const ticks = $("scrub-ticks");
  clear(ticks);
  const n = Math.min(5, inwin.length);
  for (let i = 0; i < n; i++) {
    const c = inwin[Math.round((i * (inwin.length - 1)) / Math.max(1, n - 1))];
    const sp = document.createElement("span");
    sp.textContent = isoT(new Date(c.t)).slice(11);
    ticks.appendChild(sp);
  }
}

function syncSlider() {
  const r = $("when");
  r.style.setProperty("--attr-min", r.min || 0);
  r.style.setProperty("--attr-max", r.max || 1);
  r.style.setProperty("--control-value", r.value);
  const [t, p50] = JSON.parse(r.dataset.cells)[+r.value];
  const label = `${isoT(new Date(t)).slice(11)} 出發・車程約 ${duration(p50)}`;
  $("when-out").textContent = label;
  r.setAttribute("aria-valuetext", label);
  $("map-desc").textContent = `照 ${isoT(new Date(t)).slice(11)} 出發，開到各路段時的預測路況。`;
  return { t, p50 };
}

const fetchSegments = debounce(async (request,t, p50) => {
  try {
    const segs = await session.loadSegments(request,isoT(new Date(t)),p50);
    if (!segs) return;
    paintSegments(segs);
  } catch (e) {
    if (session.current(request)) showStatus(`無法更新地圖：${e.message}`);
  }
}, 120);

function onScrub() {
  const { t, p50 } = syncSlider();
  fetchSegments(session.capture({route:routeId()}),t, p50);
}

// ------------------------------------------------------------------ feedback
async function onFeedback(ev) {
  try {
    await getJSON("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ route: routeId(), ...tripWindow(), avoid_night: $("avoid_night").checked,
                             value: ev.currentTarget.dataset.value }),
    });
    $("fb-thanks").textContent = "謝謝回饋";
  } catch {
    $("fb-thanks").textContent = "回饋未送出";
  }
}
