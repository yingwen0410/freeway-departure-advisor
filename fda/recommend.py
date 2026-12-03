"""Turn travel-time quantile forecasts into ranked departure recommendations."""
from dataclasses import dataclass, field
from functools import lru_cache

import numpy as np
import pandas as pd

from fda.model_rt import load_forecaster as _load_forecaster
from fda.model_rt import predict
from fda.rules import build_engine, inconvenience

FORECAST_LIMIT = pd.Timedelta(hours=24)
WINDOW_LIMIT = pd.Timedelta(days=7)        # one request runs the model once per 24 h of window


@lru_cache(maxsize=1)
def plan_until() -> pd.Timestamp:
    """Last departure we plan for: the end of the holiday calendar (data/calendar/<year>.csv)."""
    from fda.calendar_tw import load_calendar
    return load_calendar()["date"].max() + pd.Timedelta(days=1)


@dataclass
class Option:
    depart: pd.Timestamp
    p10: float
    p50: float
    p90: float
    score: float
    reasons: list = field(default_factory=list)
    reason_kinds: list = field(default_factory=list)   # rule consequent per reason: 高 / 中 / 低


@dataclass
class Recommendation:
    options: list
    feasible: bool
    message: str
    mode: str = ""
    pred: pd.DataFrame | None = None


@lru_cache(maxsize=8)
def load_forecaster(route_id: str):
    return _load_forecaster(route_id)


def recommend(pred: pd.DataFrame, free_flow: float, window: tuple, latest_arrival: pd.Timestamp,
              avoid_night: bool, engine, k: int = 3, min_gap_min: int = 30, mode: str = "") -> Recommendation:
    c = pred.loc[(pred.index >= window[0]) & (pred.index <= window[1])]
    if c.empty:
        return Recommendation([], False, "預測範圍內沒有可出發的時刻", mode, pred)
    arrive90 = c.index + pd.to_timedelta(c["p90"], unit="min")
    ok = np.asarray(arrive90 <= latest_arrival)
    if not ok.any():
        arrive50 = c.index + pd.to_timedelta(c["p50"], unit="min")
        i = int(np.argmin(np.asarray(arrive50)))
        t, row = c.index[i], c.iloc[i]
        opt = Option(t, row.p10, row.p50, row.p90, 0.0, ["最早抵達的出發時刻（仍可能晚於期限）"], ["低"])
        return Recommendation([opt], False, "時段內沒有能在期限前抵達的出發時刻，以下是最早抵達的選項", mode, pred)
    scored = []
    for t, row in c[ok].iterrows():
        x = dict(ratio=row.p50 / free_flow, unc=(row.p90 - row.p10) / row.p50,
                 slack=(latest_arrival - t) / pd.Timedelta(minutes=1) - row.p90,
                 inconv=inconvenience(t, avoid_night))
        score, fired = engine.infer(x)
        top = fired[:3]
        scored.append(Option(t, row.p10, row.p50, row.p90, score, [r.text for r, _ in top],
                             [r.consequent for r, _ in top]))
    scored.sort(key=lambda o: (-o.score, o.p50, o.depart))
    picked = []
    gap = pd.Timedelta(minutes=min_gap_min)
    for o in scored:
        if all(abs(o.depart - p.depart) >= gap for p in picked):
            picked.append(o)
        if len(picked) == k:
            break
    return Recommendation(picked, True, "", mode, pred)


def forecast_window(route_id: str, window: tuple, now: pd.Timestamp,
                    tt_recent: pd.Series | None) -> tuple[pd.DataFrame, str]:
    if window[1] <= now:
        raise ValueError("出發時段已經過去")
    if window[1] > plan_until():
        raise ValueError(f"目前只能規劃到 {plan_until() - pd.Timedelta(days=1):%Y-%m-%d} 的行程")
    if window[1] - max(window[0], now) > WINDOW_LIMIT:
        raise ValueError("出發時段最長 7 天，請縮短時段")
    model, meta = load_forecaster(route_id)
    H = meta["H"]
    tau = now.floor("5min")
    if window[1] - now <= FORECAST_LIMIT and tt_recent is not None:
        pred, mode = predict(model, meta, tau, tt_recent, H), "forecast"
    else:
        start = max(window[0], tau).floor("5min")
        chunks, t = [], start
        while t <= window[1]:
            chunks.append(predict(model, meta, t, None, H))
            t += FORECAST_LIMIT
        pred, mode = pd.concat(chunks), "calendar"
    return pred, mode


def plan_trip(route_id: str, window: tuple, latest_arrival: pd.Timestamp, avoid_night: bool,
              now: pd.Timestamp, tt_recent: pd.Series | None) -> Recommendation:
    pred, mode = forecast_window(route_id, window, now, tt_recent)
    _, meta = load_forecaster(route_id)
    window = (max(window[0], now.floor('5min')), window[1])
    return recommend(pred, meta["free_flow"], window, latest_arrival, avoid_night, build_engine(), mode=mode)
