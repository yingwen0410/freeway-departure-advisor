"""Live-data relay. tisvcloud.freeway.gov.tw refuses the Render (Singapore) host, so a PC in Taiwan fetches the
last hours of M04A and uploads them to a HF dataset; the server pulls that file every refresh.

PC:     python scripts/relay.py            (Windows scheduled task, every 15 min)
Server: pull() inside app.api's refresh loop
"""
import os
import json
import re
import shutil
import tempfile
import time
from pathlib import Path

import pandas as pd

from fda import download as dl

REPO_ID = os.environ.get("FDA_LIVE_REPO", "chao432567/fda-live")
FILE = "recent.parquet"
TIMETABLE_PATTERN=r'(bus/(timetable|[A-Z]{3}-[A-Z]{3})|rail/(tra|thsr)/\d{4}-\d{2}-\d{2})\.json'


def _timetable_files(root):
    for path in root.rglob('*.json'):
        rel = path.relative_to(root).as_posix()
        if re.fullmatch(TIMETABLE_PATTERN,rel):
            yield path


def _valid_timetable(data, bus):
    if not isinstance(data,list):
        return False
    for row in data:
        required=('operator','route','days','stops') if bus else ('train','kind','stops')
        if not isinstance(row,dict) or any(k not in row for k in required):
            return False
        stops=row['stops']
        if not isinstance(stops,list) or any(not isinstance(s,list) or len(s)!=(3 if bus else 2) for s in stops):
            return False
        if bus and (not isinstance(row['days'],list) or len(row['days'])!=7):
            return False
        if any(k in row and (not isinstance(row[k],list) or len(row[k])!=len(stops))
               for k in ('arrivals','boarding','arrival_days','depart_days')):
            return False
    return True


def _timetable_manifest(root):
    try:
        info=json.loads((root/'timetable_status.json').read_text(encoding='utf-8'))
        if not isinstance(info,dict) or not info.get('files'):
            return None
        if any(not isinstance(p,str) or not re.fullmatch(TIMETABLE_PATTERN,p) for p in info['files']):
            return None
        for key in ('generated_for','window_start','window_end'):
            if not re.fullmatch(r'\d{4}-\d{2}-\d{2}',info.get(key,'')):
                return None
        return info
    except (OSError,ValueError,TypeError):
        return None


def timetables_current(root: Path, day) -> bool:
    info=_timetable_manifest(root)
    return bool(info and info.get('complete') and not info.get('unavailable')
                and info['generated_for']==str(day) and all((root/p).exists() for p in info['files']))


def _hub_timetables():
    from huggingface_hub import snapshot_download
    return Path(snapshot_download(REPO_ID,repo_type='dataset',allow_patterns=['timetables/*']))


def pull_timetables(dest: Path, download=_hub_timetables) -> int:
    """Pull whitelisted JSON only; a failed or corrupt download preserves deployed copies."""
    try:
        src=Path(download())
    except Exception:
        return 0
    if (src/'timetables').is_dir():
        src=src/'timetables'
    count=0
    copied=set()
    for path in _timetable_files(src):
        try:
            content=path.read_bytes()
            if not _valid_timetable(json.loads(content),path.parent.name=='bus'):
                continue
            target=dest/path.relative_to(src)
            target.parent.mkdir(parents=True,exist_ok=True)
            temporary=target.with_suffix('.tmp')
            temporary.write_bytes(content)
            temporary.replace(target)
            count+=1
            copied.add(path.relative_to(src).as_posix())
        except (OSError,ValueError):
            continue
    info=_timetable_manifest(src)
    if info and set(info['files'])<=copied:
        if info.get('complete') and not info.get('unavailable'):
            for path in _timetable_files(dest):
                rel=path.relative_to(dest).as_posix()
                if rel.startswith('rail/') and not info['window_start']<=path.stem<=info['window_end']:
                    path.unlink()
        temporary=dest/'timetable_status.tmp'
        temporary.write_text(json.dumps(info),encoding='utf-8')
        temporary.replace(dest/'timetable_status.json')
    return count


def push_timetables(dir: Path) -> int:
    """PC only. Stage public timetable files so unrelated data cannot be uploaded."""
    from huggingface_hub import HfApi
    files=list(_timetable_files(dir))
    if not files:
        return 0
    with tempfile.TemporaryDirectory(prefix='fda-timetables-') as staging:
        for path in files:
            target=Path(staging)/path.relative_to(dir)
            target.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(path,target)
        info=_timetable_manifest(dir)
        if info:
            shutil.copyfile(dir/'timetable_status.json',Path(staging)/'timetable_status.json')
        deletes=['rail/tra/*.json','rail/thsr/*.json'] if info and info.get('complete') else None
        HfApi().upload_folder(folder_path=staging,path_in_repo='timetables',repo_id=REPO_ID,
                             repo_type='dataset',commit_message='Refresh public transit timetables',delete_patterns=deletes)
    return len(files)


REFRESH_DAYS = 7   # TDX free tier has a monthly point quota; timetables rarely change


def refresh_timetables_daily(now, stamp: Path, fetch, upload) -> int:
    """Fetch and upload timetables at most once every REFRESH_DAYS. The attempt is stamped before fetching,
    so a failure waits for the next window instead of retrying every 15 min (that used up the TDX quota)."""
    day=pd.Timestamp(now.date())
    if stamp.exists():
        try:
            if day-pd.Timestamp(stamp.read_text(encoding='utf-8').strip())<pd.Timedelta(days=REFRESH_DAYS):
                return 0
        except ValueError:
            pass
    stamp.parent.mkdir(parents=True,exist_ok=True)
    stamp.write_text(str(day.date()),encoding='utf-8')
    fetch()
    return upload()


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
