"""Anonymous usage log: query parameters and feedback only. No IP, no identifiers."""
import json
import os
import secrets
import threading
from pathlib import Path

import pandas as pd

FIELDS = ("ts", "route_id", "window_hours", "slack_hours", "avoid_night", "mode", "feedback")
LOG_DIR = Path(os.environ.get("FDA_USAGE_DIR", Path(__file__).resolve().parent.parent / "usage"))
REPO_ID = os.environ.get("FDA_USAGE_REPO", "chao432567/fda-usage")
# one file per server boot: the HF CommitScheduler uploads by file name, so a fixed name would let a
# restarted (ephemeral-disk) server overwrite the logs already uploaded.
LOG_FILE = f"queries-{pd.Timestamp.now(tz='Asia/Taipei'):%Y%m%d-%H%M%S}-{secrets.token_hex(2)}.jsonl"
_lock = threading.Lock()
_scheduler = None


def make_record(route_id, w0, w1, latest, avoid_night, mode, feedback) -> dict:
    return dict(ts=pd.Timestamp.now(tz="Asia/Taipei").strftime("%Y-%m-%d %H:%M"), route_id=route_id,
                window_hours=round((w1 - w0) / pd.Timedelta(hours=1), 2),
                slack_hours=round((latest - w1) / pd.Timedelta(hours=1), 2),
                avoid_night=bool(avoid_night), mode=mode, feedback=feedback)


def _start_scheduler():
    global _scheduler
    if _scheduler is not None or not os.environ.get("HF_TOKEN"):
        return
    from huggingface_hub import CommitScheduler
    _scheduler = CommitScheduler(repo_id=REPO_ID, repo_type="dataset", folder_path=LOG_DIR,
                                 path_in_repo="data", every=10, private=True)


def persisted() -> bool:
    return bool(os.environ.get("HF_TOKEN"))


def write(record: dict) -> None:
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    _start_scheduler()
    lock = _scheduler.lock if _scheduler is not None else _lock
    with lock:
        with open(LOG_DIR / LOG_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps({k: record[k] for k in FIELDS}, ensure_ascii=False) + "\n")
