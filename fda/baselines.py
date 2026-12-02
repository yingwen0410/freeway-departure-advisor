"""Baselines: historical average, persistence, ridge."""
import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge


def _block_lookup(days: pd.DatetimeIndex, blocks):
    name = np.full(len(days), None, dtype=object)
    didx = np.full(len(days), -1)
    for _, b in blocks.iterrows():
        inside = np.asarray((days >= b.start) & (days <= b.end))
        name[inside] = b["name"]
        didx[inside] = ((days[inside] - b.start) / pd.Timedelta(days=1)).astype(int)
    return name, didx


class HistAvg:
    """Weekday/slot mean on ordinary days; (holiday name, day index, slot) mean on holiday days."""

    def fit(self, tt: pd.DataFrame, cal, blocks):
        self.blocks = blocks
        d = tt.loc[tt["reliable"].astype(bool), ["tt_min"]].dropna()
        days = d.index.normalize()
        slot = np.asarray(d.index.hour * 12 + d.index.minute // 5)
        name, didx = _block_lookup(days, blocks)
        normal = np.array([n is None for n in name])
        dn = d[normal]
        self.normal = dn.groupby([np.asarray(dn.index.dayofweek), slot[normal]])["tt_min"].mean().to_dict()
        hol = ~normal
        self.hol = d[hol].groupby([name[hol], didx[hol], slot[hol]])["tt_min"].mean().to_dict()
        self.overall = float(d["tt_min"].mean())
        return self

    def predict_times(self, times: pd.DatetimeIndex) -> np.ndarray:
        times = pd.DatetimeIndex(times)
        name, didx = _block_lookup(times.normalize(), self.blocks)
        slot = np.asarray(times.hour * 12 + times.minute // 5)
        dow = np.asarray(times.dayofweek)
        out = np.empty(len(times))
        for i in range(len(times)):
            v = self.hol.get((name[i], didx[i], slot[i])) if name[i] is not None else None
            if v is None:
                v = self.normal.get((dow[i], slot[i]), self.overall)
            out[i] = v
        return out

    def predict(self, tau: pd.Timestamp, H: int) -> np.ndarray:
        return self.predict_times(pd.date_range(tau, periods=H, freq="5min"))


def persistence(tt: pd.DataFrame, tau: pd.Timestamp, H: int) -> np.ndarray:
    """Current observable (instantaneous) route time, held constant."""
    hist = tt.loc[tt.index < tau, "inst_min"].dropna()
    last = hist.iloc[-1] if len(hist) else np.nan
    return np.full(H, last, dtype=float)


class RidgeBaseline:
    """One ridge over (sample, horizon) rows: [last inst, mean inst last 1h, target calendar, h/H]."""

    def _feats(self, ws, idx):
        idx = np.asarray(idx)
        last = ws.x_hist[idx, -1, 0]
        hour = ws.x_hist[idx, -12:, 0].mean(axis=1)
        fut = ws.fut(idx)
        n, H = fut.shape[:2]
        h = np.broadcast_to((np.arange(H) / H)[None, :, None], (n, H, 1))
        base = np.broadcast_to(np.stack([last, hour], 1)[:, None, :], (n, H, 2))
        return np.concatenate([base, fut, h], axis=2).reshape(n * H, -1)

    def fit(self, ws, max_samples: int = 2000, seed: int = 0):
        rng = np.random.default_rng(seed)
        idx = rng.choice(len(ws), size=min(max_samples, len(ws)), replace=False)
        X = self._feats(ws, idx)
        y = ws.y[idx].reshape(-1)
        m = ws.y_mask[idx].reshape(-1) > 0
        self.model = Ridge(alpha=1.0).fit(X[m], y[m])
        return self

    def predict(self, ws, batch: int = 512) -> np.ndarray:
        out = np.empty_like(ws.y)
        for s in range(0, len(ws), batch):
            idx = np.arange(s, min(s + batch, len(ws)))
            out[idx] = self.model.predict(self._feats(ws, idx)).reshape(len(idx), ws.H)
        return out
