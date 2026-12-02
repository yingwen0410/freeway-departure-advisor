"""Time-based split and sliding windows for the travel-time forecaster."""
import numpy as np
import pandas as pd

from fda.calendar_tw import N_CAL, calendar_features

TRAIN_END = pd.Timestamp("2026-01-01")
VAL_END = pd.Timestamp("2026-07-01")
TEST_YEAR = 2026


def split_of(times, blocks) -> np.ndarray:
    day = pd.DatetimeIndex(times).normalize()
    test = np.asarray(day >= VAL_END)
    one = pd.Timedelta(days=1)
    for _, b in blocks.iterrows():
        if b.start.year == TEST_YEAR or b.end.year == TEST_YEAR:
            test |= np.asarray((day >= b.start - one) & (day <= b.end + one))
    out = np.where(day < TRAIN_END, "train", "val").astype(object)
    out[test] = "test"
    return out


def free_flow_of(tt: pd.DataFrame) -> float:
    rel = tt.loc[tt["reliable"].astype(bool) & (tt.index < TRAIN_END), "tt_min"].dropna()
    if rel.empty:
        rel = tt.loc[tt["reliable"].astype(bool), "tt_min"].dropna()
    return float(np.percentile(rel, 5))


class WindowSet:
    """Samples at decision times tau. x_fut is gathered lazily from the calendar matrix."""

    def __init__(self, x_hist, y, y_mask, tau, tau_pos, cal_mat, free_flow, H):
        self.x_hist, self.y, self.y_mask = x_hist, y, y_mask
        self.tau, self.tau_pos, self.cal_mat = tau, tau_pos, cal_mat
        self.free_flow, self.H = free_flow, H

    def __len__(self):
        return len(self.tau)

    def fut(self, idx) -> np.ndarray:
        pos = self.tau_pos[np.asarray(idx)][:, None] + np.arange(self.H)
        return self.cal_mat[pos]

    def __getitem__(self, key):
        if key == "x_fut":
            return self.fut(np.arange(len(self)))
        return getattr(self, key)


def make_windows(tt: pd.DataFrame, cal, blocks, split: str, k: int = 72, H: int = 288,
                 stride_steps: int = 12, free_flow: float | None = None, rng=None) -> WindowSet:
    grid = pd.date_range(tt.index.min(), tt.index.max(), freq="5min")
    tt = tt.reindex(grid)
    tt["reliable"] = tt["reliable"].fillna(False).astype(bool)
    ff = free_flow if free_flow is not None else free_flow_of(tt)
    inst = (tt["inst_min"] / ff).ffill().fillna(1.0).to_numpy(np.float32)
    y_all = (tt["tt_min"] / ff).to_numpy(np.float32)
    rel = tt["reliable"].to_numpy(bool) & ~np.isnan(y_all)
    C = calendar_features(grid, cal, blocks)
    sp = split_of(grid, blocks)
    n = len(grid)
    minute_of_day = np.asarray(grid.hour * 60 + grid.minute)
    pos = np.arange(n)
    cand = pos[(minute_of_day % (stride_steps * 5) == 0) & (pos >= k) & (pos + H <= n)]
    cand = cand[sp[cand] == split]
    tgt = cand[:, None] + np.arange(H)
    mask = rel[tgt] & (sp[tgt] == split)
    keep = mask.any(axis=1)
    cand, tgt, mask = cand[keep], tgt[keep], mask[keep]
    hpos = cand[:, None] + np.arange(-k, 0)
    x_hist = np.concatenate([inst[hpos][..., None], C[hpos]], axis=2).astype(np.float32)
    y = np.where(mask, y_all[tgt], 0.0).astype(np.float32)
    assert x_hist.shape[2] == 1 + N_CAL
    return WindowSet(x_hist, y, mask.astype(np.float32), grid[cand].to_numpy(), cand, C, ff, H)
