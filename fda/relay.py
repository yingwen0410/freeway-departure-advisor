"""Live-data relay. tisvcloud.freeway.gov.tw refuses the Render (Singapore) host, so a PC in Taiwan fetches the
last hours of M04A and uploads them to a HF dataset; the server pulls that file every refresh.

PC:     python scripts/relay.py            (Windows scheduled task, every 15 min)
Server: pull() inside app.api's refresh loop
"""
import os
import tempfile
import time
from pathlib import Path

import pandas as pd

from fda import download as dl

REPO_ID = os.environ.get("FDA_LIVE_REPO", "chao432567/fda-live")
FILE = "recent.parquet"


def export_recent(now: pd.Timestamp, hours: int = 8, in_dir: Path = dl.M04A_DIR) -> pd.DataFrame:
    df = dl.load_m04a((now - pd.Timedelta(hours=hours)).date(), now.date(), in_dir)
    return df[(df["time"] >= now - pd.Timedelta(hours=hours)) & (df["time"] <= now)].reset_index(drop=True)


def _hub_download() -> Path:
    from huggingface_hub import hf_hub_download
    return Path(hf_hub_download(REPO_ID, FILE, repo_type="dataset", force_download=True,
                                local_dir=tempfile.gettempdir()))


def pull(download=_hub_download, out_dir: Path = dl.M04A_DIR):
    """Append the relay file into the local monthly store. Errors go to FETCH_STATUS; returns newest time or NaT."""
    start = time.time()
    try:
        df = pd.read_parquet(download())
    except Exception as e:                                   # hub down, file missing, no token: stay on calendar mode
        dl.FETCH_STATUS.update(source="relay", error=f"{type(e).__name__}: {e}"[:200])
        return pd.NaT
    dl.append_month(df, out_dir)
    newest = df["time"].max() if not df.empty else pd.NaT
    dl.FETCH_STATUS.update(source="relay", rows=len(df), seconds=round(time.time() - start, 1), error=None,
                           newest=None if pd.isna(newest) else f"{newest:%Y-%m-%d %H:%M}")
    print(f"relay pull: {len(df)} rows, newest {dl.FETCH_STATUS['newest']}", flush=True)
    return newest


def push(now: pd.Timestamp, hours: int = 8) -> int:
    """PC side: fetch the last hours from tisvcloud, upload them as one small parquet. Returns rows uploaded."""
    from huggingface_hub import HfApi
    dl.fetch_hours(now, hours=hours)
    df = export_recent(now, hours)
    path = Path(tempfile.gettempdir()) / FILE
    df.to_parquet(path, index=False)
    api = HfApi()
    api.create_repo(REPO_ID, repo_type="dataset", private=True, exist_ok=True)
    api.upload_file(path_or_fileobj=str(path), path_in_repo=FILE, repo_id=REPO_ID, repo_type="dataset",
                    commit_message=f"recent M04A up to {df['time'].max() if not df.empty else 'none'}")
    return len(df)
