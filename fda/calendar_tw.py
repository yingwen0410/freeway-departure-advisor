"""Taiwan government office calendar -> holiday blocks and calendar features."""
from pathlib import Path

import numpy as np
import pandas as pd

from fda.config import DATA_DIR

N_CAL = 14
CAL_DIR = DATA_DIR / "calendar"


def load_calendar(paths=None) -> pd.DataFrame:
    paths = paths or sorted(Path(CAL_DIR).glob("[0-9][0-9][0-9][0-9].csv"))
    df = pd.concat([pd.read_csv(p, dtype={"note": str}) for p in paths], ignore_index=True)
    df["date"] = pd.to_datetime(df["date"])
    df["is_off"] = df["is_off"].astype(bool)
    df["note"] = df["note"].fillna("")
    return df.sort_values("date").reset_index(drop=True)[["date", "is_off", "note"]]


def holiday_blocks(cal: pd.DataFrame) -> pd.DataFrame:
    off = cal["is_off"].to_numpy()
    rid = np.cumsum(np.r_[True, off[1:] != off[:-1]])
    rows = []
    for r in np.unique(rid[off]):
        part = cal[(rid == r)]
        if len(part) < 3:
            continue
        notes = [n for n in part["note"] if n and n not in ("補假",)]
        rows.append(dict(start=part["date"].iloc[0], end=part["date"].iloc[-1], length=len(part),
                         name=notes[0] if notes else "週末連假"))
    b = pd.DataFrame(rows, columns=["start", "end", "length", "name"])
    b.insert(0, "block_id", range(len(b)))
    return b


def calendar_features(times: pd.DatetimeIndex, cal: pd.DataFrame, blocks: pd.DataFrame) -> np.ndarray:
    times = pd.DatetimeIndex(times)
    day = times.normalize()
    hour = times.hour + times.minute / 60.0
    X = np.zeros((len(times), N_CAL), dtype=np.float32)
    X[:, 0] = np.sin(2 * np.pi * hour / 24)
    X[:, 1] = np.cos(2 * np.pi * hour / 24)
    X[np.arange(len(times)), 2 + times.dayofweek] = 1.0
    off = cal.set_index("date")["is_off"].reindex(day).fillna(False).to_numpy()
    X[:, 9] = off
    starts = blocks["start"].to_numpy(dtype="datetime64[ns]")
    ends = blocks["end"].to_numpy(dtype="datetime64[ns]")
    lengths = blocks["length"].to_numpy()
    one_day = np.timedelta64(1, "D")
    udays, inv = np.unique(day.to_numpy(dtype="datetime64[ns]"), return_inverse=True)
    U = np.zeros((len(udays), 4), dtype=np.float32)
    for i, di in enumerate(udays):
        inside = (starts <= di) & (di <= ends)
        if inside.any():
            j = np.argmax(inside)
            U[i, 0] = 1.0
            U[i, 1] = ((di - starts[j]) / one_day + 0.5) / lengths[j]
        ahead = starts[starts >= di]
        U[i, 2] = min((ahead.min() - di) / one_day, 7) / 7 if len(ahead) else 1.0
        behind = ends[ends <= di]
        U[i, 3] = min((di - behind.max()) / one_day, 7) / 7 if len(behind) else 1.0
    X[:, 10:14] = U[inv]
    return X
