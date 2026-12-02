// Scene 4 (flat, no 3D): the past 6 hours flow into the network, which grows the next 24 hours as a P10-P90 band.
// drawLSTM is a pure function of t (seconds since the scene started), so any frame can be drawn on demand.
import { progress, spring } from "./motion-math.js";

export const LSTM_DURATION = 4.8;
const LAYERS = [5, 7, 5];
const PHI = 0.6180339887;

export function drawLSTM(ctx, W, H, t, data, c) {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, W, H);
  const top = H * 0.2, bot = H * 0.68;
  const all = [...data.past.tt, ...data.future.p10, ...data.future.p90].filter((v) => v != null);
  const lo = Math.min(...all) - 10, hi = Math.max(...all) + 10;
  const Y = (v) => bot - ((v - lo) / (hi - lo)) * (bot - top);
  const px0 = W * 0.07, px1 = W * 0.31, nx0 = W * 0.38, nx1 = W * 0.54, fx0 = W * 0.6, fx1 = W * 0.93;

  // baseline
  ctx.strokeStyle = c.faint;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(px0, bot + 24); ctx.lineTo(px1, bot + 24); ctx.moveTo(fx0, bot + 24); ctx.lineTo(fx1, bot + 24); ctx.stroke();

  // 1) past six hours, drawn left to right
  const past = data.past.tt, pp = progress(t, 1.2);
  const nPast = Math.max(2, Math.ceil(past.length * pp));
  ctx.strokeStyle = c.text;
  ctx.lineWidth = 4;
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (let i = 0; i < nPast; i++) {
    const x = px0 + ((px1 - px0) * i) / (past.length - 1);
    if (past[i] == null) continue;
    i ? ctx.lineTo(x, Y(past[i])) : ctx.moveTo(x, Y(past[i]));
  }
  ctx.stroke();

  // 2) network: edges, then nodes switching on layer by layer
  const cols = LAYERS.map((n, L) => Array.from({ length: n }, (_, k) => ({
    x: nx0 + ((nx1 - nx0) * L) / (LAYERS.length - 1),
    y: (top + bot) / 2 + (k - (n - 1) / 2) * ((bot - top) / 7.5),
  })));
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = c.faint;
  ctx.beginPath();
  for (let L = 0; L < cols.length - 1; L++) for (const a of cols[L]) for (const b of cols[L + 1]) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
  ctx.stroke();
  cols.forEach((col, L) => col.forEach((n, k) => {
    const on = spring(t - 1.15 - L * 0.28 - k * 0.03, 2.4, 0.6);
    ctx.fillStyle = c.bg;
    ctx.strokeStyle = c.faintStrong;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(n.x, n.y, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    if (on > 0) {
      ctx.fillStyle = c.accent;
      ctx.beginPath(); ctx.arc(n.x, n.y, 11 * Math.min(on, 1.15), 0, Math.PI * 2); ctx.fill();
    }
  }));

  // 3) flow particles: past -> network (1.0-1.8 s) and network -> future (2.0-2.6 s); positions are a function of t
  const flow = (x0, y0s, x1, y1s, t0, t1, n) => {
    const f = progress(t, t1 - t0, t0);
    if (f <= 0 || f >= 1) return;
    ctx.fillStyle = c.accent;
    for (let i = 0; i < n; i++) {
      const s = (f * 1.6 - ((i * PHI) % 1) * 0.6);
      if (s < 0 || s > 1) continue;
      const y0 = y0s[i % y0s.length], y1 = y1s[i % y1s.length];
      const e = s * s * (3 - 2 * s);
      ctx.beginPath(); ctx.arc(x0 + (x1 - x0) * e, y0 + (y1 - y0) * e, 4, 0, Math.PI * 2); ctx.fill();
    }
  };
  const pastYs = past.filter((v, i) => v != null && i % 9 === 0).map(Y);
  flow(px1, pastYs, cols[0][0].x, cols[0].map((n) => n.y), 0.9, 1.7, 14);
  const fYs = data.future.p50.filter((v, i) => i % 40 === 0).map(Y);
  flow(cols[2][0].x, cols[2].map((n) => n.y), fx0, fYs, 2.0, 2.7, 14);

  // 4) forecast band (P10-P90) and P50, growing to the right
  const fu = data.future, N = fu.p50.length, fp = progress(t, 1.6, 2.3);
  const nF = Math.floor((N - 1) * (fp * fp * (3 - 2 * fp)));
  const FX = (i) => fx0 + ((fx1 - fx0) * i) / (N - 1);
  if (nF > 1) {
    ctx.fillStyle = c.band;
    ctx.beginPath();
    for (let i = 0; i <= nF; i++) i ? ctx.lineTo(FX(i), Y(fu.p90[i])) : ctx.moveTo(FX(i), Y(fu.p90[i]));
    for (let i = nF; i >= 0; i--) ctx.lineTo(FX(i), Y(fu.p10[i]));
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let i = 0; i <= nF; i++) i ? ctx.lineTo(FX(i), Y(fu.p50[i])) : ctx.moveTo(FX(i), Y(fu.p50[i]));
    ctx.stroke();
  }

  // 5) what really happened, dotted, after the band is complete
  const tp = progress(t, 0.8, 4.0);
  if (tp > 0) {
    ctx.fillStyle = c.text;
    const nT = Math.floor((N - 1) * tp);
    for (let i = 0; i <= nT; i += 3) if (fu.truth[i] != null) { ctx.beginPath(); ctx.arc(FX(i), Y(fu.truth[i]), 2.6, 0, Math.PI * 2); ctx.fill(); }
  }
}
