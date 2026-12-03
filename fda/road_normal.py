"""Small offline weekday/5-minute road medians for schedule-relative bus forecasts."""
from functools import lru_cache

import numpy as np
import pandas as pd

from fda.config import DATA_DIR

NORMAL_DIR = DATA_DIR / 'static' / 'road_normal'


def build_table(tt: pd.DataFrame) -> np.ndarray:
    """Monday=0; absent slots remain unknown rather than using free flow."""
    valid = (tt['reliable'].fillna(False).astype(bool)
             & np.isfinite(tt['tt_min']) & (tt['tt_min'] > 0))
    values = tt.loc[valid, 'tt_min']
    medians = values.groupby([values.index.dayofweek,
                             values.index.hour * 12 + values.index.minute // 5]).median()
    table = np.full((7, 288), np.nan, dtype=np.float32)
    for (weekday, slot), value in medians.items():
        table[weekday, slot] = value
    return table


@lru_cache(maxsize=8)
def _load_table(path, mtime_ns, size):
    table = np.load(path, allow_pickle=False)
    if table.shape != (7, 288) or table.dtype.kind != 'f':
        raise ValueError('invalid road normal table')
    return table


def normal_minutes(route_id, depart) -> float | None:
    """Load only the deployable table; no route_tt or training dependency at runtime."""
    path = NORMAL_DIR / f'{route_id}.npy'
    try:
        stat = path.stat()
        table = _load_table(path, stat.st_mtime_ns, stat.st_size)
        value = float(table[depart.dayofweek, depart.hour * 12 + depart.minute // 5])
    except (OSError, ValueError, EOFError):
        return None
    return value if np.isfinite(value) and value > 0 else None
