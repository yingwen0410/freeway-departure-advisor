"""Typical per-segment travel time by (day type, 5-min slot), used to colour the map.

The LSTM forecasts whole-route time only. For the map we walk the route segment by segment with each
segment's historical typical time at the moment the car would enter it, then scale all segments so their
sum matches the route forecast. The UI states this method.
"""
import numpy as np
import pandas as pd

from fda.dataset import TRAIN_END
from fda.metrics import in_blocks


def day_type(times, blocks) -> np.ndarray:
    t = pd.DatetimeIndex(times)
    out = np.where(t.dayofweek >= 5, "weekend", "weekday").astype(object)
    out[in_blocks(t.normalize(), blocks)] = "holiday"
    return out


def _key(seg):
    return f"{seg[0]}>{seg[1]}"


class SegmentProfile:
    def __init__(self, table: pd.DataFrame | None = None, free_flow: dict | None = None, blocks=None):
        self.table, self.free_flow, self.blocks = table, free_flow or {}, blocks

    def fit(self, seg_tt: dict, cal, blocks, seg_n: dict | None = None):
        """seg_tt: segment -> entry-stamped travel time in seconds (5-min index);
        seg_n: segment -> vehicles per 5 min (M04A n), optional."""
        self.blocks = blocks
        frames = []
        for seg, s in seg_tt.items():
            s = s.dropna()
            train = s[s.index < TRAIN_END] if (s.index < TRAIN_END).any() else s
            self.free_flow[_key(seg)] = float(np.percentile(train, 5))
            df = pd.DataFrame({"tt_s": train.values,
                               "day": day_type(train.index, blocks),
                               "slot": np.asarray(train.index.hour * 12 + train.index.minute // 5)})
            n = (seg_n or {}).get(seg)
            df["n"] = n.reindex(train.index).to_numpy(float) if n is not None else np.nan
            g = df.groupby(["day", "slot"])[["tt_s", "n"]].mean().reset_index()
            g["seg"] = _key(seg)
            frames.append(g)
        self.table = pd.concat(frames, ignore_index=True)
        self._index()
        return self

    def _index(self):
        if "n" not in self.table:
            self.table["n"] = np.nan
        self._lut = {(r.seg, r.day, r.slot): (r.tt_s, r.n) for r in self.table.itertuples(index=False)}

    def _typical(self, seg, t: pd.Timestamp) -> tuple:
        """(typical travel time s, typical vehicles per 5 min) at time t."""
        k = _key(seg)
        day = day_type([t], self.blocks)[0]
        slot = t.hour * 12 + t.minute // 5
        for d in (day, "weekday"):
            v = self._lut.get((k, d, slot))
            if v is not None:
                return float(v[0]), float(v[1])
        return self.free_flow.get(k, np.nan), np.nan

    def segment_states(self, chain: list, depart: pd.Timestamp, route_p50_min: float | None) -> list:
        def walk(scale):
            cur, out = depart, []
            for seg in chain:
                tt, veh = self._typical(seg, cur.floor("5min"))
                tt *= scale
                ff = self.free_flow.get(_key(seg), tt)
                out.append(dict(gfrom=seg[0], gto=seg[1], enter=cur, tt_min=tt / 60.0,
                                ratio=float(tt / ff) if ff else 1.0, veh5=None if np.isnan(veh) else veh))
                cur = (cur + pd.Timedelta(seconds=float(tt))).round("s")
            return out

        states = walk(1.0)
        if route_p50_min:
            total = sum(s["tt_min"] for s in states)
            if total > 0:
                states = walk(route_p50_min / total)
        return states

    def save(self, path):
        t = self.table.copy()
        ff = pd.DataFrame({"seg": list(self.free_flow), "day": "free_flow", "slot": -1,
                           "tt_s": list(self.free_flow.values()), "n": np.nan})
        pd.concat([t, ff], ignore_index=True).to_parquet(path, index=False)

    @classmethod
    def load(cls, path, blocks=None):
        df = pd.read_parquet(path)
        ffm = df["day"] == "free_flow"
        if blocks is None:
            from fda.calendar_tw import holiday_blocks, load_calendar
            blocks = holiday_blocks(load_calendar())
        p = cls(df[~ffm].reset_index(drop=True), dict(zip(df.loc[ffm, "seg"], df.loc[ffm, "tt_s"])), blocks)
        p._index()
        return p
