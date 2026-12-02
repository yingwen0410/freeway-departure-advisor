"""Data for the course-analysis page, read from reports/ and models/. Missing pieces come back as None."""
import json

import numpy as np
import pandas as pd

from fda.config import MODEL_DIR, REPORT_DIR
from fda.rules import OUTPUT, RULES, input_sets

GROUP_ORDER = ["平日", "週末", "連假", "異常日", "全部"]
RANGES = {"ratio": (0.8, 2.4), "unc": (0.0, 0.8), "slack": (-30.0, 300.0), "inconv": (0.0, 1.0)}


def _csv(name):
    p = REPORT_DIR / name
    return pd.read_csv(p) if p.exists() else None


def _curves(params=None) -> dict:
    out = {}
    for var, sets in input_sets(params).items():
        x = np.linspace(*RANGES[var], 121)
        out[var] = dict(x=[round(float(v), 4) for v in x],
                        sets={k: [round(float(v), 4) for v in mf(x)] for k, mf in sets.items()})
    x = np.linspace(0, 100, 121)
    out["score"] = dict(x=[round(float(v), 2) for v in x],
                        sets={k: [round(float(v), 4) for v in mf(x)] for k, mf in OUTPUT.items()})
    return out


def build_analysis() -> dict:
    met = _csv("metrics.csv")
    mae = cov = None
    if met is not None:
        m = met[met.group == "全部"].groupby(["horizon", "method"], as_index=False)["mae_min"].mean()
        mae = [dict(horizon=r.horizon, method=r.method, mae_min=round(float(r.mae_min), 2)) for r in m.itertuples()]
        c = met[(met.method == "LSTM") & met.coverage_p10_p90.notna()].groupby("group")["coverage_p10_p90"].mean()
        cov = [dict(group=g, coverage=round(float(c[g]), 3)) for g in GROUP_ORDER if g in c.index]
    worst = _csv("worst_cases.csv")
    bt = _csv("backtest_summary.csv")
    bt_ga = _csv("backtest_ga_summary.csv")
    if bt is not None and bt_ga is not None:
        ga_row = bt_ga[bt_ga.strategy == "fuzzy_top1"].assign(strategy="fuzzy_top1_ga")
        bt = pd.concat([bt, ga_row], ignore_index=True)
    gah = _csv("ga_history.csv")
    gavm = _csv("ga_vs_manual.csv")
    ga_params = MODEL_DIR / "fuzzy_ga.json"
    series_p = REPORT_DIR / "analysis_series.json"
    return dict(
        mae=mae, coverage=cov,
        series=json.loads(series_p.read_text(encoding="utf-8")) if series_p.exists() else None,
        worst=None if worst is None else worst.round(1).to_dict("records"),
        backtest=None if bt is None else bt.round(3).to_dict("records"),
        ga=None if gah is None else dict(history=[float(v) for v in gah.best_cost],
                                         compare=None if gavm is None else gavm.round(2).to_dict("records")),
        mfs=dict(manual=_curves(), ga=_curves(json.loads(ga_params.read_text())) if ga_params.exists() else None),
        rules=[dict(code=r.code, text=r.text, antecedent=r.antecedent, consequent=r.consequent) for r in RULES],
    )
