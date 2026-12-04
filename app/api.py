"""FastAPI backend: wraps the forecaster + fuzzy recommender as JSON for the web front end."""
import json
import math
import os
import sys
import threading
import time
from functools import lru_cache
from datetime import date as Date
from pathlib import Path

import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app import usage_log  # noqa: E402
from fda.config import DATA_DIR, MODEL_DIR, PROC_DIR  # noqa: E402
from fda.live import recent_inst  # noqa: E402
from fda.recommend import plan_trip  # noqa: E402
from fda.routes import ROUTES  # noqa: E402
from fda.cities import CITIES, city_pairs, pair_id
from fda import recommend as forecaster
from fda.transit import bus_trips, rail_trips
from fda.road_normal import normal_minutes

WEB = ROOT / "web"
def available_routes(model_dir=MODEL_DIR):
    legacy = ['TPE-TNN', 'TNN-TPE', 'TPE-HSZ', 'HSZ-TPE']
    return legacy + [pair_id(a, b) for a, b in city_pairs()
                     if pair_id(a, b) not in legacy and (model_dir / f'{pair_id(a, b)}.onnx').exists()]


APP_ROUTES = available_routes()
STALE = pd.Timedelta(hours=2)
NO_DEADLINE = pd.Timedelta(hours=12)   # longer than any route's worst trip: the deadline never binds
FMT = "%Y-%m-%dT%H:%M"
STATE_CUTS = (1.2, 1.6)          # segment time / free flow: < 1.2 smooth, < 1.6 busy, else jam


def taipei_now() -> pd.Timestamp:
    return pd.Timestamp.now(tz="Asia/Taipei").tz_localize(None)


def _iso(t) -> str:
    return pd.Timestamp(t).strftime(FMT)


def _plain(o):
    """numpy scalars (the forecaster returns float32) -> Python numbers, so FastAPI can serialise them."""
    if isinstance(o, dict):
        return {k: _plain(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_plain(v) for v in o]
    if isinstance(o, np.floating):
        return float(str(o))               # shortest repr drops float32 noise: 181.3000030517578 -> 181.3
    return o.item() if isinstance(o, np.generic) else o


def _state(ratio: float) -> str:
    return "smooth" if ratio < STATE_CUTS[0] else "busy" if ratio < STATE_CUTS[1] else "jam"


def _on_time(depart, p10, p50, p90, latest) -> float:
    sigma = max((p90 - p10) / 2.563, 1e-6)
    slack = (latest - depart) / pd.Timedelta(minutes=1)
    return 0.5 * (1 + math.erf((slack - p50) / (sigma * math.sqrt(2))))


def _option(o, latest) -> dict:
    kinds = {"高": "pros", "低": "cons", "中": "notes"}
    out = dict(depart=_iso(o.depart), arrive=_iso(o.depart + pd.Timedelta(minutes=round(o.p50))),
               p10=round(o.p10, 1), p50=round(o.p50, 1), p90=round(o.p90, 1), score=round(o.score),
               on_time_prob=round(_on_time(o.depart, o.p10, o.p50, o.p90, latest), 3),
               pros=[], cons=[], notes=[])
    for text, k in zip(o.reasons, o.reason_kinds or ["中"] * len(o.reasons)):
        out[kinds.get(k, "notes")].append(text)
    return out


@lru_cache(maxsize=8)
def route_assets(route_id: str):
    """(geometry list, SegmentProfile|None) for the map."""
    from fda.gantries import load_gantries, route_geometry
    from fda.segments import SegmentProfile
    chains = json.loads((MODEL_DIR / "chains.json").read_text(encoding="utf-8"))
    chain = [tuple(c) for c in chains[route_id]]
    geom = route_geometry(chain, load_gantries())
    prof_path = PROC_DIR / f"seg_profile_{route_id}.parquet"
    return geom, (SegmentProfile.load(prof_path) if prof_path.exists() else None)


def _segments(route_id: str, depart: pd.Timestamp, p50: float | None) -> list:
    geom, profile = route_assets(route_id)
    if profile is None:
        return [dict(g, state="unknown", ratio=None, enter=None) for g in geom]
    chain = [(g["gfrom"], g["gto"]) for g in geom]
    states = profile.segment_states(chain, depart, p50)
    out = []
    for g, s in zip(geom, states):
        km = abs(g["km_to"] - g["km_from"])
        veh = s.get("veh5")
        out.append(dict(g, ratio=round(s["ratio"], 3), state=_state(s["ratio"]), enter=_iso(s["enter"]),
                        tt_min=round(s["tt_min"], 1), veh5=None if veh is None else round(float(veh), 1),
                        speed_kmh=round(km / (s["tt_min"] / 60.0), 1) if s["tt_min"] > 0 else None))
    return out


def segment_view(route_id: str, depart: pd.Timestamp, p50: float) -> list:
    return _segments(route_id, depart, p50)


def build_plan(route_id, w0, w1, latest, avoid_night, now) -> dict:
    if route_id not in APP_ROUTES:
        raise ValueError("不支援的路線")
    if w1 <= w0:
        raise ValueError("出發時段的結束要晚於開始")
    if latest <= w0:
        pass  # handled by recommender as infeasible
    hist, last_time = recent_inst(route_id, now)
    warning = None
    if pd.isna(last_time) or hist.empty:
        warning = "目前沒有最新路況資料，改用日曆模式（只依星期與連假推估）。"
        tt_recent = None
    else:
        tt_recent = hist
        if now - last_time > STALE:
            warning = f"路況資料停在 {last_time:%m/%d %H:%M}，已超過 2 小時，預測可能不準。"
    rec = plan_trip(route_id, (w0, w1), latest, avoid_night, now, tt_recent)
    r = ROUTES[route_id]
    out = dict(route=dict(id=route_id, name=r.name, km=round(abs(r.km_to - r.km_from))),
               mode=rec.mode, data_time=None if pd.isna(last_time) else _iso(last_time), warning=warning,
               feasible=rec.feasible, message=rec.message, best=None, alternatives=[], compare=[],
               savings=None, ribbon=None, map=dict(segments=[]))
    pred = rec.pred
    if rec.options:
        best = rec.options[0]
        out["best"] = _option(best, latest)
        out["alternatives"] = [_option(o, latest) for o in rec.options[1:]]
        out["map"]["segments"] = _segments(route_id, best.depart, best.p50)
    if pred is not None and len(pred):
        win = pred.loc[(pred.index >= w0) & (pred.index <= w1)]
        out["ribbon"] = dict(start=_iso(pred.index[0]), step_min=5, p50=[round(v, 1) for v in pred.p50],
                             p10=[round(v, 1) for v in pred.p10], p90=[round(v, 1) for v in pred.p90],
                             window=[_iso(w0), _iso(w1)])
        noon = w0.normalize() + pd.Timedelta(hours=12)
        for label, t in (("中午出發", noon), ("現在出發", now.floor("5min"))):
            if t in pred.index:
                row = pred.loc[t]
                out["compare"].append(dict(label=label, depart=_iso(t), p50=round(row.p50, 1),
                                           p10=round(row.p10, 1), p90=round(row.p90, 1)))
        if rec.options and len(win):
            if w0 <= noon <= w1 and noon in pred.index:
                ref_label, ref = "中午出發", float(pred.at[noon, "p50"])
            else:
                ref_label, ref = "時段內最塞的時刻", float(win["p50"].max())
            out["savings"] = dict(vs=ref_label, minutes=round(ref - rec.options[0].p50))
    return out


# ------------------------------------------------------------------ HTTP
app = FastAPI(title="國道車流預測")


class PlanIn(BaseModel):
    route: str
    depart_from: str
    depart_to: str
    latest: str | None = None          # no deadline -> NO_DEADLINE after the window
    avoid_night: bool = True


class FeedbackIn(PlanIn):
    value: str


def _parse(q: PlanIn):
    try:
        w0, w1 = pd.Timestamp(q.depart_from), pd.Timestamp(q.depart_to)
        return w0, w1, pd.Timestamp(q.latest) if q.latest else w1 + NO_DEADLINE
    except ValueError as e:
        raise HTTPException(400, "時間格式不正確") from e


@app.post("/api/plan")
def api_plan(q: PlanIn):
    w0, w1, latest = _parse(q)
    try:
        out = build_plan(q.route, w0, w1, latest, q.avoid_night, taipei_now())
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    try:
        usage_log.write(usage_log.make_record(q.route, w0, w1, latest, q.avoid_night, out["mode"], None))
    except Exception:
        pass
    return _plain(out)


@app.get("/api/segments")
def api_segments(route: str, depart: str, p50: float | None = None):
    if route not in APP_ROUTES:
        raise HTTPException(400, "不支援的路線")
    return _plain(segment_view(route, pd.Timestamp(depart), p50))


@app.get('/api/compare')
def api_compare(origin: str = Query(alias='from'), dest: str = Query(alias='to'), date: Date = Query()):
    if origin not in CITIES or dest not in CITIES or origin == dest:
        raise HTTPException(400, '請選擇兩個不同的國1城市')
    now = taipei_now()
    if date < now.date() or pd.Timestamp(date) >= forecaster.plan_until():
        raise HTTPException(400, f'日期需介於今天與 {forecaster.plan_until()-pd.Timedelta(days=1):%Y-%m-%d}')
    rid = pair_id(origin,dest)
    buses = bus_trips(origin,dest,date)
    pred, mode, last_time = None, 'schedule', pd.NaT
    if rid in APP_ROUTES and buses:
        hist, last_time = recent_inst(rid,now)
        start = pd.Timestamp(date)
        end = start + pd.Timedelta(days=1) - pd.Timedelta(minutes=5)
        # Near midnight the final departure can still use its 5-minute slot.
        if end > now:
            pred, mode = forecaster.forecast_window(rid,(start,end),now,hist if not hist.empty else None)
    rows = []
    def row(t):
        return dict(kind=t.mode, mode=t.mode, operator=t.operator, name=t.name,
                    depart=_iso(t.depart), arrive_sched=_iso(t.arrive),
                    arrive_p10=None, arrive_p50=None, arrive_p90=None, late_min=None, state=None,
                    from_stop=t.from_stop,to_stop=t.to_stop,
                    duration_min=round((t.arrive-t.depart)/pd.Timedelta(minutes=1)))
    for t in buses:
        item = row(t)
        slot = t.depart.floor('5min')
        normal = normal_minutes(rid, slot) if pred is not None else None
        if pred is not None and slot in pred.index and normal is not None:
            p = pred.loc[slot]
            scheduled_minutes = (t.arrive-t.depart)/pd.Timedelta(minutes=1)
            for q in ('p10','p50','p90'):
                duration = max(0,scheduled_minutes+float(p[q])-normal)
                item[f'arrive_{q}'] = _iso(t.depart+pd.Timedelta(minutes=duration))
            duration50 = max(0,scheduled_minutes+float(p.p50)-normal)
            item['late_min'] = round(duration50-scheduled_minutes)
            item['state'] = _state(float(p.p50)/normal)
            item['road_ratio'] = round(float(p.p50)/normal,4)
            item['normal_road_min'] = round(normal,3)
            item['duration_min'] = round(duration50,1)
        rows.append(item)
    if not any(r['arrive_p50'] is not None for r in rows):
        mode = 'schedule'
    used = {}
    for rail_mode in ('tra','thsr'):
        trips, timetable_date = rail_trips(rail_mode,origin,dest,date)
        used[rail_mode] = str(timetable_date) if timetable_date else None
        for t in trips:
            item = row(t)
            item.update(arrive_p10=_iso(t.arrive),arrive_p50=_iso(t.arrive),arrive_p90=_iso(t.arrive),late_min=0)
            rows.append(item)
    warning = '依往年同類日子推估，請參考 P10–P90 範圍。' if mode == 'calendar' else None
    if mode == 'forecast' and not pd.isna(last_time) and now-last_time > STALE:
        warning = f'路況資料停在 {last_time:%m/%d %H:%M}，已超過 2 小時，預測可能不準。'
    try:
        usage_log.write(usage_log.compare_record(rid, mode))
    except Exception:
        pass
    return _plain(dict(route=rid,date=str(date),mode=mode,data_time=None if pd.isna(last_time) else _iso(last_time),
                       warning=warning,rows=sorted(rows,key=lambda r:r['depart']),rail_timetable_date=used))


@app.post("/api/feedback")
def api_feedback(q: FeedbackIn):
    w0, w1, latest = _parse(q)
    usage_log.write(usage_log.make_record(q.route, w0, w1, latest, q.avoid_night, "", q.value[:20]))
    return {"ok": True}


@lru_cache(maxsize=1)
def _coast():
    rings = json.loads((DATA_DIR / "static" / "taiwan.json").read_text(encoding="utf-8"))
    return [[[round(x, 4), round(y, 4)] for x, y in r] for r in rings if min(p[0] for p in r) > 119.3]


@app.get("/api/meta")
def api_meta():
    return dict(cities=[dict(code=c.code, name=c.name) for c in CITIES.values()],
                routes=[_route_info(rid) for rid in APP_ROUTES], coast=_coast(), now=_iso(taipei_now()))


def _route_info(rid):
    r = ROUTES[rid]
    a, b = r.name.split('→')
    return dict(id=rid, name=r.name, origin=a, dest=b, km=round(abs(r.km_to - r.km_from)))


@app.get('/api/route/{route_id}')
def api_route(route_id: str):
    if route_id not in APP_ROUTES:
        raise HTTPException(404, '不支援的路線')
    return dict(_route_info(route_id), geometry=route_assets(route_id)[0])


@app.get("/api/fuzzy")
def api_fuzzy(ratio: float, unc: float, slack: float, inconv: float = 0.0, ga: bool = False):
    """Teaching calculator: one Mamdani inference with memberships, fired rules and the aggregated output set."""
    from fda.rules import build_engine
    params = None
    gp = MODEL_DIR / "fuzzy_ga.json"
    if ga and gp.exists():
        params = json.loads(gp.read_text(encoding="utf-8"))
    eng = build_engine(params)
    x = dict(ratio=ratio, unc=unc, slack=slack, inconv=inconv)
    score, fired = eng.infer(x)
    agg = np.zeros_like(eng.universe)
    for r, w in fired:
        agg = np.maximum(agg, np.minimum(w, eng._out_mu[r.consequent]))
    mem = {v: {s: round(float(mf(np.array([x[v]]))[0]), 3) for s, mf in sets.items()} for v, sets in eng.inputs.items()}
    return dict(score=round(score, 1), memberships=mem,
                fired=[dict(code=r.code, text=r.text, consequent=r.consequent, strength=round(w, 3)) for r, w in fired],
                aggregate=dict(x=[float(v) for v in eng.universe], mu=[round(float(v), 4) for v in agg]))


@app.get("/api/analysis")
def api_analysis():
    from app.analysis import build_analysis
    return build_analysis()


@app.get("/")
def page_plan():
    return FileResponse(WEB / "index.html")


@app.get("/drive")
def page_drive():
    return FileResponse(WEB / "drive.html")


@app.get("/tool")
def page_tool():
    return FileResponse(WEB / "tool.html")


@app.get("/lab")
def page_lab():
    return FileResponse(WEB / "lab.html")


@app.get("/analysis")
def page_analysis():
    return RedirectResponse("/lab", status_code=307)


app.mount("/static", StaticFiles(directory=WEB), name="static")
_timetables_day = None


def _refresh(mode: str):
    """FDA_FETCH=1: pull the relay file the Taiwan PC uploads to HF (tisvcloud blocks the Render host).
    FDA_FETCH=direct: fetch tisvcloud directly (works from a Taiwan IP)."""
    from fda import download, relay
    global _timetables_day
    day=taipei_now().date()
    if _timetables_day != day:
        if relay.pull_timetables(DATA_DIR/'static') and relay.timetables_current(DATA_DIR/'static',day):
            _timetables_day=day
    try:
        if mode == "direct":
            download.fetch_hours(taipei_now())          # Taipei time: server clocks may be UTC
        else:
            relay.pull()
    except Exception as e:
        download.FETCH_STATUS["error"] = f"{type(e).__name__}: {e}"[:200]
        print("refresh failed:", e, flush=True)


def _refresh_loop(mode: str):
    while True:
        time.sleep(900 if mode == "direct" else 300)
        _refresh(mode)


@app.on_event("startup")
def _start_refresh():
    """First refresh runs before the first request is served: a Render free instance is woken by a visitor,
    and that visit should already see live data. The loop then refreshes in the background."""
    mode = os.environ.get("FDA_FETCH")
    if mode in ("1", "direct"):
        _refresh(mode)
        threading.Thread(target=_refresh_loop, args=(mode,), daemon=True).start()


@app.get("/api/health")
def api_health():
    """Live-data and usage-log status, readable from outside (Render logs are hard to search)."""
    from fda import download
    return dict(now=_iso(taipei_now()), fetch_enabled=os.environ.get("FDA_FETCH") in ("1", "direct"),
                fetch=dict(download.FETCH_STATUS), usage_persisted=usage_log.persisted(),
                usage_error=usage_log.LAST_ERROR)
