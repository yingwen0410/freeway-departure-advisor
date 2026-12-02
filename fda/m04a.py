"""Parse TDCS M04A (gantry-to-gantry 5-minute travel time) CSV text."""
import io

import numpy as np
import pandas as pd

from fda.config import CAR_TYPE

_COLS = ["time", "gfrom", "gto", "vtype", "tt_s", "n"]


def parse_m04a_csv(text: str) -> pd.DataFrame:
    df = pd.read_csv(io.StringIO(text), header=None, names=_COLS)
    df = df[df["vtype"] == CAR_TYPE].drop(columns="vtype").reset_index(drop=True)
    df["time"] = pd.to_datetime(df["time"], format="%Y/%m/%d %H:%M")
    df["tt_s"] = df["tt_s"].astype(float)
    df["n"] = df["n"].astype(int)
    df.loc[(df["tt_s"] == 0) & (df["n"] == 0), "tt_s"] = np.nan
    return df
