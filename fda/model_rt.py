"""Torch-free forecaster for the deployed server: the trained LSTM exported to ONNX, run with onnxruntime.

fda/model.py (torch) trains and exports; this module only builds inputs and runs inference, so the server
image does not need torch (~700 MB) and fits a 512 MB host.
"""
import json
from functools import lru_cache

import numpy as np
import pandas as pd

from fda.calendar_tw import calendar_features, holiday_blocks, load_calendar
from fda.config import MODEL_DIR


@lru_cache(maxsize=1)
def _calendar():
    cal = load_calendar()
    return cal, holiday_blocks(cal)


def build_inputs(meta: dict, tau: pd.Timestamp, tt_hist: pd.Series | None, H: int):
    """(x_hist [1,k,F], x_fut [1,H,C], hist_mask [1], future times). tt_hist None -> calendar-only."""
    cal, blocks = _calendar()
    k, ff = meta["k"], meta["free_flow"]
    hist_times = pd.date_range(end=tau - pd.Timedelta(minutes=5), periods=k, freq="5min")
    fut_times = pd.date_range(tau, periods=H, freq="5min")
    if tt_hist is None:
        vals = np.ones(k, np.float32)
    else:
        vals = (tt_hist.reindex(hist_times) / ff).ffill().bfill().fillna(1.0).to_numpy(np.float32)
    xh = np.concatenate([vals[:, None], calendar_features(hist_times, cal, blocks)], axis=1)[None].astype(np.float32)
    xf = calendar_features(fut_times, cal, blocks)[None].astype(np.float32)
    return xh, xf, np.array([tt_hist is not None]), fut_times


class OnnxForecaster:
    def __init__(self, path):
        import onnxruntime as ort
        self.sess = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])

    def __call__(self, xh, xf, mask) -> np.ndarray:
        out = self.sess.run(None, {"x_hist": xh, "x_fut": xf, "hist_mask": mask.astype(np.float32)})[0]
        return np.sort(out, axis=2)


def predict(model, meta: dict, tau: pd.Timestamp, tt_hist: pd.Series | None, H: int) -> pd.DataFrame:
    """model: callable (x_hist, x_fut, hist_mask) -> normalized quantiles [1,H,3]."""
    xh, xf, mask, fut_times = build_inputs(meta, tau, tt_hist, H)
    q = model(xh, xf, mask)[0][:H] * meta["free_flow"]
    return pd.DataFrame(q, index=fut_times, columns=["p10", "p50", "p90"])


def load_forecaster(route_id: str):
    meta = json.loads((MODEL_DIR / f"{route_id}.json").read_text(encoding="utf-8"))
    return OnnxForecaster(MODEL_DIR / f"{route_id}.onnx"), meta
