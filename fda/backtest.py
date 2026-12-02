"""Decision backtest on holiday scenarios: compare departure strategies on actual travel time."""
from dataclasses import dataclass

import numpy as np
import pandas as pd

from fda.recommend import recommend

OUTBOUND = ("TPE-TNN", "TPE-HSZ")
INBOUND = ("TNN-TPE", "HSZ-TPE")


@dataclass(frozen=True)
class Scenario:
    route_id: str
    block_name: str
    window_start: pd.Timestamp
    window_end: pd.Timestamp
    latest: pd.Timestamp
    tau: pd.Timestamp


@dataclass(frozen=True)
class Outcome:
    depart: pd.Timestamp
    actual_tt_min: float
    arrived_by_deadline: bool
    pred_p50_min: float = float("nan")   # what the user was told to expect
    pred_p90_min: float = float("nan")
    buffer_min: float = float("nan")     # deadline minus actual arrival

    @property
    def surprise_min(self) -> float:
        """Actual minus promised (P50) travel time; positive means longer than the user was told."""
        return self.actual_tt_min - self.pred_p50_min

    @property
    def over_p90(self) -> bool:
        return self.actual_tt_min > self.pred_p90_min


def _day_scenarios(route_ids, name, day):
    return [Scenario(r, name, day + pd.Timedelta(hours=8), day + pd.Timedelta(hours=20),
                     day + pd.Timedelta(hours=22), day - pd.Timedelta(hours=4)) for r in route_ids]


def scenarios(blocks, year: int = 2026) -> list:
    out = []
    for _, b in blocks[blocks.start.dt.year == year].iterrows():
        out += _day_scenarios(OUTBOUND, b["name"], b.start)
        out += _day_scenarios(INBOUND, b["name"], b.end)
    return out


def evaluate_strategies(scn: Scenario, truth: pd.DataFrame, pred: pd.DataFrame, free_flow: float,
                        engine) -> dict | None:
    rec = recommend(pred, free_flow, (scn.window_start, scn.window_end), scn.latest, False, engine)
    c = pred.loc[(pred.index >= scn.window_start) & (pred.index <= scn.window_end)]
    feas = c[c.index + pd.to_timedelta(c["p90"], unit="min") <= scn.latest]
    pool = feas if len(feas) else c
    departs = {
        "fuzzy_top1": rec.options[0].depart if rec.options else scn.window_start,
        "naive_start": scn.window_start,
        "naive_noon": scn.window_start.normalize() + pd.Timedelta(hours=12),
        "min_p50": pool["p50"].idxmin(),
    }
    out = {}
    for name, t in departs.items():
        if t not in truth.index or not bool(truth.at[t, "reliable"]) or np.isnan(truth.at[t, "tt_min"]):
            return None
        tt = float(truth.at[t, "tt_min"])
        p50, p90 = (float(pred.at[t, "p50"]), float(pred.at[t, "p90"])) if t in pred.index else (np.nan, np.nan)
        buffer = (scn.latest - t) / pd.Timedelta(minutes=1) - tt
        out[name] = Outcome(t, tt, buffer >= 0, p50, p90, buffer)
    return out
