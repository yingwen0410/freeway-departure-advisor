"""Download TDCS M04A archives / hourly files and store filtered monthly parquet."""
import io
import os
import re
import tarfile
import time
from datetime import date, datetime, timedelta
from pathlib import Path

import pandas as pd
import requests

from fda.config import PROC_DIR
from fda.m04a import parse_m04a_csv

BASE = "https://tisvcloud.freeway.gov.tw/history/TDCS/M04A"
FREEWAY_PREFIXES = ("01F", "03F")
M04A_DIR = PROC_DIR / "m04a"
_KEY = ["time", "gfrom", "gto"]


def archive_url(day: date) -> str:
    return f"{BASE}/M04A_{day:%Y%m%d}.tar.gz"


def hourly_dir_url(day: date, hour: int) -> str:
    return f"{BASE}/{day:%Y%m%d}/{hour:02d}/"


def _keep(df: pd.DataFrame, prefixes) -> pd.DataFrame:
    p = tuple(prefixes)
    return df[df["gfrom"].str.startswith(p) & df["gto"].str.startswith(p)]


def extract_day_tar(tar_bytes: bytes, prefixes: tuple) -> pd.DataFrame:
    frames = []
    with tarfile.open(fileobj=io.BytesIO(tar_bytes), mode="r:gz") as tf:
        for m in tf.getmembers():
            if m.isfile() and m.name.lower().endswith(".csv"):
                text = tf.extractfile(m).read().decode("utf-8", errors="replace")
                frames.append(_keep(parse_m04a_csv(text), prefixes))
    if not frames:
        return pd.DataFrame(columns=["time", "gfrom", "gto", "tt_s", "n"])
    return pd.concat(frames, ignore_index=True)


def append_month(df: pd.DataFrame, out_dir: Path = M04A_DIR) -> None:
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    if df.empty:
        return
    for ym, part in df.groupby(df["time"].dt.strftime("%Y%m")):
        path = out_dir / f"m04a_{ym}.parquet"
        if path.exists():
            part = pd.concat([pd.read_parquet(path), part], ignore_index=True)
        part = part.drop_duplicates(_KEY, keep="last").sort_values(_KEY)
        _atomic_parquet(part, path)


def _atomic_parquet(df: pd.DataFrame, path: Path, tries: int = 3) -> None:
    """Write to a temp file then rename, so a failed write never truncates the existing month file."""
    tmp = path.with_suffix(".parquet.tmp")
    for i in range(tries):
        try:
            df.to_parquet(tmp, index=False)
            os.replace(tmp, path)
            return
        except OSError:
            if tmp.exists():
                tmp.unlink()
            if i == tries - 1:
                raise
            time.sleep(1 + i)


def load_m04a(start: date, end: date, in_dir: Path = M04A_DIR) -> pd.DataFrame:
    in_dir = Path(in_dir)
    months = pd.period_range(pd.Timestamp(start), pd.Timestamp(end), freq="M")
    frames = [pd.read_parquet(p) for m in months
              if (p := in_dir / f"m04a_{m.strftime('%Y%m')}.parquet").exists()]
    if not frames:
        return pd.DataFrame(columns=["time", "gfrom", "gto", "tt_s", "n"])
    df = pd.concat(frames, ignore_index=True)
    lo, hi = pd.Timestamp(start), pd.Timestamp(end) + pd.Timedelta(days=1)
    return df[(df["time"] >= lo) & (df["time"] < hi)].reset_index(drop=True)


def _get(url: str, tries: int = 3) -> requests.Response:
    for i in range(tries):
        try:
            r = requests.get(url, timeout=60)
            r.raise_for_status()
            return r
        except requests.RequestException:
            if i == tries - 1:
                raise
            time.sleep(2 * (i + 1))


def present_days(out_dir: Path = M04A_DIR) -> set:
    days = set()
    for p in Path(out_dir).glob("m04a_*.parquet"):
        days |= set(pd.read_parquet(p, columns=["time"])["time"].dt.date.unique())
    return days


def download_day(day: date, out_dir: Path = M04A_DIR) -> int:
    df = extract_day_tar(_get(archive_url(day)).content, FREEWAY_PREFIXES)
    append_month(df, out_dir)
    return len(df)


def fetch_recent(days: int, out_dir: Path = M04A_DIR) -> pd.Timestamp:
    """Pull hourly CSVs of the last `days` days (incl. today); return newest time stored."""
    today = datetime.now().date()
    for d in range(days - 1, -1, -1):
        day = today - timedelta(days=d)
        frames = []
        for hour in range(24):
            try:
                html = _get(hourly_dir_url(day, hour), tries=1).text
            except requests.RequestException:
                continue
            for name in sorted(set(re.findall(r"TDCS_M04A_\d{8}_\d{6}\.csv", html))):
                try:
                    text = _get(hourly_dir_url(day, hour) + name).text
                except requests.RequestException:
                    continue
                frames.append(_keep(parse_m04a_csv(text), FREEWAY_PREFIXES))
        if frames:
            append_month(pd.concat(frames, ignore_index=True), out_dir)
    latest = load_m04a(today - timedelta(days=days), today, out_dir)
    return latest["time"].max() if not latest.empty else pd.NaT


FETCH_STATUS: dict = {}
_SEEN: set = set()


def fetch_hours(now: pd.Timestamp, hours: int = 7, out_dir: Path = M04A_DIR, seen: set | None = None):
    """Pull the 5-minute CSVs of the hours [now-hours, now] (now = Taipei local time; server clocks may be UTC).

    Files already fetched (names in `seen`) are skipped, so a 15-minute refresh costs ~8 listings + ~3 files.
    Progress goes to FETCH_STATUS for /api/health. Returns the newest stored time.
    """
    seen = _SEEN if seen is None else seen
    frames, start = [], time.time()
    FETCH_STATUS["error"] = None                       # report only this run's failures
    for t in pd.date_range((now - pd.Timedelta(hours=hours)).floor("h"), now.floor("h"), freq="h"):
        url = hourly_dir_url(t.date(), t.hour)
        try:
            html = _get(url, tries=1).text
        except requests.RequestException as e:
            FETCH_STATUS["error"] = f"{type(e).__name__}: {url}"
            continue
        for name in sorted(set(re.findall(r"TDCS_M04A_\d{8}_\d{6}\.csv", html)) - seen):
            try:
                text = _get(url + name, tries=2).text
            except requests.RequestException as e:
                FETCH_STATUS["error"] = f"{type(e).__name__}: {name}"
                continue
            frames.append(_keep(parse_m04a_csv(text), FREEWAY_PREFIXES))
            seen.add(name)
    if frames:
        append_month(pd.concat(frames, ignore_index=True), out_dir)
    latest = load_m04a((now - pd.Timedelta(hours=hours)).date(), now.date(), out_dir)
    newest = latest["time"].max() if not latest.empty else pd.NaT
    FETCH_STATUS.update(last_run=f"{now:%Y-%m-%d %H:%M}", seconds=round(time.time() - start, 1), files=len(seen),
                        newest=None if pd.isna(newest) else f"{newest:%Y-%m-%d %H:%M}")
    print(f"fetch_hours: {len(frames)} new files, newest {FETCH_STATUS['newest']}, {FETCH_STATUS['seconds']}s", flush=True)
    return newest
