"""Recent observable route time for live predictions."""
from functools import lru_cache

import pandas as pd

from fda.download import load_m04a
from fda.routes import ROUTES, instantaneous_tt, segment_chain


@lru_cache(maxsize=16)
def _chain(route_id: str, pairs_key: frozenset):
    return segment_chain(ROUTES[route_id], set(pairs_key))


def recent_inst(route_id: str, now: pd.Timestamp, hours: int = 12):
    """Return (instantaneous route minutes before now, newest data time). Empty series if no data."""
    df = load_m04a((now - pd.Timedelta(hours=hours)).date(), now.date())
    df = df[(df["time"] >= now - pd.Timedelta(hours=hours)) & (df["time"] < now)]
    if df.empty:
        return pd.Series(dtype=float), pd.NaT
    chain = _chain(route_id, frozenset(zip(df["gfrom"], df["gto"])))
    grid = pd.date_range(df["time"].min(), df["time"].max(), freq="5min")
    wide = df.pivot_table(index="time", columns=["gfrom", "gto"], values="tt_s", aggfunc="mean").reindex(grid)
    seg = {c: wide[c] if c in wide else pd.Series(index=grid, dtype=float) for c in chain}
    return instantaneous_tt(seg, chain).dropna(), df["time"].max()
