"""Forecast metrics and evaluation groups."""
import numpy as np
import pandas as pd


def _m(y, mask):
    y = np.asarray(y, dtype=float)
    return np.ones_like(y, bool) if mask is None else np.asarray(mask).astype(bool)


def mae(y, p, mask=None) -> float:
    m = _m(y, mask)
    return float(np.mean(np.abs(np.asarray(y, float)[m] - np.asarray(p, float)[m])))


def mape(y, p, mask=None) -> float:
    m = _m(y, mask)
    y, p = np.asarray(y, float)[m], np.asarray(p, float)[m]
    return float(np.mean(np.abs(y - p) / y))


def coverage(y, p10, p90, mask=None) -> float:
    m = _m(y, mask)
    y, lo, hi = (np.asarray(a, float)[m] for a in (y, p10, p90))
    return float(np.mean((y >= lo) & (y <= hi)))


def in_blocks(days: pd.DatetimeIndex, blocks) -> np.ndarray:
    out = np.zeros(len(days), bool)
    for _, b in blocks.iterrows():
        out |= np.asarray((days >= b.start) & (days <= b.end))
    return out


def group_labels(target_times, blocks, truth: pd.Series, hist: pd.Series) -> np.ndarray:
    """連假 > 異常日 (non-holiday day where truth > 1.5 x HistAvg at any time) > 週末 > 平日."""
    t = pd.DatetimeIndex(target_times)
    day = t.normalize()
    in_block = in_blocks(day, blocks)
    ratio = truth.reindex(t).to_numpy(float) / hist.reindex(t).to_numpy(float)
    abn_day = pd.Series(ratio > 1.5, index=t).groupby(day).transform("any").to_numpy()
    out = np.where(t.dayofweek >= 5, "週末", "平日").astype(object)
    out[abn_day & ~in_block] = "異常日"
    out[in_block] = "連假"
    return out
