"""Route definitions and time-dependent route travel-time ground truth."""
from dataclasses import dataclass

import numpy as np
import pandas as pd

# TDCS 使用手冊 v4.1b §2.2 (p.6): M04A TimeStamp 以「下游門架時間戳記」代表 -> exit-stamped.
TT_STAMP = "exit"
MAX_GAP_STEPS = 3
STEP = pd.Timedelta(minutes=5)


@dataclass(frozen=True)
class Route:
    name: str
    freeway: str
    direction: str
    km_from: float
    km_to: float


ROUTES = {
    "TPE-TNN": Route("台北→台南", "01F", "S", 23.0, 327.0),
    "TNN-TPE": Route("台南→台北", "01F", "N", 327.0, 23.0),
    "TPE-HSZ": Route("台北→新竹", "01F", "S", 23.0, 95.0),
    "HSZ-TPE": Route("新竹→台北", "01F", "N", 95.0, 23.0),
    "TPE-TNN-N3": Route("台北→台南（國3）", "03F", "S", 15.0, 352.0),
    "TNN-TPE-N3": Route("台南→台北（國3）", "03F", "N", 352.0, 15.0),
}


def gantry_km(gid: str) -> float:
    return int(gid[3:7]) / 10.0


def gantry_dir(gid: str) -> str:
    return gid[-1]


def segment_chain(route: Route, pairs: set) -> list:
    lo, hi = sorted((route.km_from, route.km_to))
    south = route.direction == "S"

    def ok(g):
        return g.startswith(route.freeway) and gantry_dir(g) == route.direction and lo <= gantry_km(g) <= hi

    segs = [(a, b) for a, b in pairs if ok(a) and ok(b) and (gantry_km(b) > gantry_km(a)) == south]
    if not segs:
        raise ValueError(f"no segments for {route.name}")
    by_from = {}
    for a, b in segs:
        cur = by_from.get(a)
        if cur is None or abs(gantry_km(b) - gantry_km(a)) < abs(gantry_km(cur) - gantry_km(a)):
            by_from[a] = b
    start = (min if south else max)(by_from, key=gantry_km)
    chain, g = [], start
    while g in by_from:
        chain.append((g, by_from[g]))
        g = by_from[g]
    used = {a for a, _ in chain}
    if len(used) != len(by_from):
        raise ValueError(f"{route.name}: chain breaks after km {gantry_km(g)}")
    return chain


def _interp_short(s: pd.Series) -> pd.Series:
    """Fill NaN runs of length <= MAX_GAP_STEPS by time interpolation; longer runs stay NaN."""
    na = s.isna()
    run_id = (na != na.shift()).cumsum()
    run_len = na.groupby(run_id).transform("sum")
    filled = s.interpolate(method="time", limit_area="inside")
    return filled.where(~na | (run_len <= MAX_GAP_STEPS))


def to_entry_stamped(seg: pd.Series) -> pd.Series:
    if TT_STAMP == "entry":
        return seg
    s = seg.dropna()
    if s.empty:
        return seg
    entry = s.index - pd.to_timedelta(s.values, unit="s")
    e = pd.Series(s.values, index=entry).groupby(level=0).mean().sort_index()
    grid = pd.date_range(e.index.min().ceil("5min"), e.index.max().floor("5min"), freq="5min")
    x = e.index.asi8.astype(float)
    g = grid.asi8.astype(float)
    vals = np.interp(g, x, e.values)
    pos = np.searchsorted(x, g)
    left = np.clip(pos - 1, 0, len(x) - 1)
    right = np.clip(pos, 0, len(x) - 1)
    exact = x[right] == g
    gap = (x[right] - x[left]) > MAX_GAP_STEPS * STEP.value
    vals[gap & ~exact] = np.nan
    return pd.Series(vals, index=grid)


def route_travel_time(seg_tt: dict, chain: list) -> pd.DataFrame:
    segs = [_interp_short(to_entry_stamped(seg_tt[c])) for c in chain]
    depart = segs[0].index
    cur = depart.values.copy()
    ok = np.ones(len(depart), dtype=bool)
    for s in segs:
        key = pd.DatetimeIndex(cur).floor("5min")
        tt = s.reindex(key).to_numpy(dtype=float)
        bad = np.isnan(tt)
        ok &= ~bad
        cur = cur + pd.to_timedelta(np.where(bad, 0.0, tt), unit="s").values
    tt_min = (cur - depart.values) / np.timedelta64(1, "m")
    out = pd.DataFrame({"tt_min": tt_min.astype(float), "reliable": ok}, index=depart)
    out.loc[~out["reliable"], "tt_min"] = np.nan
    out.index.name = "depart"
    return out


def instantaneous_tt(seg_tt: dict, chain: list) -> pd.Series:
    """Route time (minutes) observable at each step: sum of the latest exit-stamped segment
    values, lagged one step because stamp t covers exits in [t, t+5). NaN if any segment missing."""
    df = pd.concat([_interp_short(seg_tt[c]) for c in chain], axis=1)
    total = df.sum(axis=1, min_count=len(chain)) / 60.0
    return total.shift(1)


def merge_split_segments(chain: list, seg_tt: dict):
    """Gantries get added over the years (e.g. 01F0616S in late 2025 split 01F0578S->01F0633S).
    Where a direct segment (a, c) exists in the data for consecutive chain segments (a, b), (b, c),
    replace them with (a, c): use the sum of the split parts when both exist, else the direct value."""
    out_chain, out_seg = [], dict(seg_tt)
    i = 0
    while i < len(chain):
        a, b = chain[i]
        if i + 1 < len(chain) and (a, chain[i + 1][1]) in seg_tt:
            c = chain[i + 1][1]
            parts = seg_tt[(a, b)].add(seg_tt[(b, c)], fill_value=None) if (a, b) in seg_tt and (b, c) in seg_tt else None
            direct = seg_tt[(a, c)]
            merged = parts.combine_first(direct) if parts is not None else direct
            out_seg[(a, c)] = merged.sort_index()
            out_chain.append((a, c))
            i += 2
        else:
            out_chain.append((a, b))
            i += 1
    return out_chain, out_seg


from fda.cities import CITIES, city_pairs, pair_id

for _a, _b in city_pairs():
    _origin, _dest = CITIES[_a], CITIES[_b]
    ROUTES.setdefault(pair_id(_a, _b), Route(
        f'{_origin.name}→{_dest.name}', '01F',
        'S' if _origin.km < _dest.km else 'N', _origin.km, _dest.km))
