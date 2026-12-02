"""ETC gantry locations (MOTC ETag.xml from the Freeway Bureau) and route geometry for the map."""
import re
import xml.etree.ElementTree as ET
from pathlib import Path

import pandas as pd

from fda.config import DATA_DIR

ETAG_XML = DATA_DIR / "static" / "ETag.xml"


def _mile_km(s: str) -> float:
    m = re.match(r"(\d+)k\+(\d+)", s or "")
    return int(m.group(1)) + int(m.group(2)) / 1000 if m else float("nan")


def load_gantries(path: Path = ETAG_XML) -> pd.DataFrame:
    root = ET.parse(path).getroot()

    def local(el, name):
        for child in el.iter():
            if child.tag.rsplit("}", 1)[-1] == name:
                return child.text
        return None

    rows = {}
    for el in root.iter():
        if el.tag.rsplit("}", 1)[-1] != "ETag":
            continue
        rows[local(el, "ETagGantryID")] = dict(
            lon=float(local(el, "PositionLon")), lat=float(local(el, "PositionLat")),
            sec_start=(local(el, "Start") or "").strip(), sec_end=(local(el, "End") or "").strip(),
            km=_mile_km(local(el, "LocationMile")))
    return pd.DataFrame.from_dict(rows, orient="index")[["lon", "lat", "sec_start", "sec_end", "km"]]


def route_geometry(chain: list, gantries: pd.DataFrame) -> list:
    """One entry per segment with both gantries located; label is the interchange section of the upstream gantry."""
    out = []
    for a, b in chain:
        if a not in gantries.index or b not in gantries.index:
            continue
        ga, gb = gantries.loc[a], gantries.loc[b]
        label = f"{ga.sec_start}—{ga.sec_end}" if ga.sec_start and ga.sec_end else a
        out.append(dict(gfrom=a, gto=b, from_lonlat=[float(ga.lon), float(ga.lat)],
                        to_lonlat=[float(gb.lon), float(gb.lat)], km_from=round(float(ga.km), 1),
                        km_to=round(float(gb.km), 1), label=label))
    return out
