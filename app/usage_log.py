"""Anonymous usage log: query parameters and feedback only. No IP, no identifiers."""
import json
import os
import secrets
import threading
import time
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
LAST_ERROR = None            # why uploads are not happening (shown by /api/health); None when fine
_last_try = 0.0
RETRY_S = 600


def make_record(route_id, w0, w1, latest, avoid_night, mode, feedback) -> dict:
    return dict(ts=pd.Timestamp.now(tz="Asia/Taipei").strftime("%Y-%m-%d %H:%M"), route_id=route_id,
                window_hours=round((w1 - w0) / pd.Timedelta(hours=1), 2),
                slack_hours=round((latest - w1) / pd.Timedelta(hours=1), 2),
                avoid_night=bool(avoid_night), mode=mode, feedback=feedback)


def _start_scheduler():
    """Start the HF uploader once. A failure (bad token, no write access) is kept in LAST_ERROR and retried
    every RETRY_S, instead of being swallowed while the log silently stays on the ephemeral disk."""
    global _scheduler, LAST_ERROR, _last_try
    if _scheduler is not None or not os.environ.get("HF_TOKEN") or time.time() - _last_try < RETRY_S:
        return
    _last_try = time.time()
    try:
        from huggingface_hub import CommitScheduler
        _scheduler = CommitScheduler(repo_id=REPO_ID, repo_type="dataset", folder_path=LOG_DIR,
                                     path_in_repo="data", every=10, private=True)
        LAST_ERROR = None
    except Exception as e:
        LAST_ERROR = f"{type(e).__name__}: {e}"[:300]
        print("usage log upload disabled:", LAST_ERROR, flush=True)


def compare_record(route_id: str, mode: str) -> dict:
    return dict(ts=pd.Timestamp.now(tz="Asia/Taipei").strftime("%Y-%m-%d %H:%M"), route_id=route_id,
                window_hours=24, slack_hours=None, avoid_night=False, mode=f"compare:{mode}", feedback=None)


def _ready() -> bool:
    """Make the log folder; an unwritable disk is reported in LAST_ERROR instead of raising."""
    global LAST_ERROR
    try:
        LOG_DIR.mkdir(parents=True, exist_ok=True)
        return True
    except OSError as e:
        LAST_ERROR = f"{type(e).__name__}: {e}"[:300]
        return False


def persisted() -> bool:
    if not _ready():
        return False
    _start_scheduler()
    return _scheduler is not None and LAST_ERROR is None


def write(record: dict) -> None:
    if not _ready():
        return
    _start_scheduler()
    lock = _scheduler.lock if _scheduler is not None else _lock
    with lock:
        with open(LOG_DIR / LOG_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps({k: record[k] for k in FIELDS}, ensure_ascii=False) + "\n")
