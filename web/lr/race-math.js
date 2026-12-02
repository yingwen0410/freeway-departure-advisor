// Ghost race maths. States come from /api/segments: [{enter: "YYYY-MM-DDTHH:MM", tt_min}, ...].
import { parseT } from "../shared.js";

const MIN = 60000;

export function arrivalMs(states) {
  const last = states[states.length - 1];
  return parseT(last.enter).getTime() + last.tt_min * MIN;
}

export function durationMin(states) {
  return (arrivalMs(states) - parseT(states[0].enter).getTime()) / MIN;
}

export function positionAt(states, simTimeMs) {
  if (simTimeMs < parseT(states[0].enter).getTime()) return "before";
  for (let k = 0; k < states.length; k++) {
    const t0 = parseT(states[k].enter).getTime(), span = states[k].tt_min * MIN;
    if (simTimeMs < t0 + span) return { seg: k, s: span > 0 ? (simTimeMs - t0) / span : 1 };
  }
  return "arrived";
}

// Ghosts leave side by side, so the race compares time on the road (minutes), not clock arrival.
export function raceSummary(a, b) {
  if (!a?.length || !b?.length) throw new Error("其中一個出發時刻沒有資料");
  const da = durationMin(a), db = durationMin(b);
  const deltaMin = Math.round(Math.abs(db - da));
  return { deltaMin, winner: deltaMin < 1 ? "tie" : da < db ? "a" : "b", aMin: da, bMin: db };
}
