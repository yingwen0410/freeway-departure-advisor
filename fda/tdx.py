"""Offline-only TDX client. Credentials are loaded lazily, never by the server."""
import os
import re
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

import requests

from fda.cities import CITIES
from fda.config import ROOT
from fda.timetable import day_offsets

BASE = 'https://tdx.transportdata.tw/api/basic'
AUTH = 'https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token'
_TOKEN = None
WEEK = ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')


def _credentials():
    values = {}
    path = ROOT / '.env'
    if path.exists():
        for line in path.read_text(encoding='utf-8-sig').splitlines():
            if '=' in line and not line.lstrip().startswith('#'):
                k, v = line.split('=', 1)
                if k.strip() in ('TDX_CLIENT_ID', 'TDX_CLIENT_SECRET'):
                    values[k.strip()] = v.strip().strip('\"\'')
    result = tuple(os.environ.get(k) or values.get(k) for k in ('TDX_CLIENT_ID', 'TDX_CLIENT_SECRET'))
    if not all(result):
        raise RuntimeError('TDX credentials missing; configure local .env')
    return result


def _request(method, url, **kwargs):
    for attempt in range(4):
        try:
            r = requests.request(method, url, timeout=60, **kwargs)
        except requests.RequestException:
            if attempt == 3:
                raise RuntimeError('TDX network request failed after 3 retries') from None
            time.sleep(2 ** attempt)
            continue
        if r.status_code == 200:
            return r
        if r.status_code != 429 and r.status_code < 500 or attempt == 3:
            raise RuntimeError(f'TDX HTTP {r.status_code}') from None
        retry = r.headers.get('Retry-After')
        try:
            delay = float(retry) if retry is not None else 2 ** attempt
        except ValueError:
            delay = max(0, (parsedate_to_datetime(retry) - datetime.now(timezone.utc)).total_seconds())
        time.sleep(max(0, delay))


def _token():
    global _TOKEN
    if _TOKEN and time.monotonic() < _TOKEN[1]:
        return _TOKEN[0]
    client, secret = _credentials()
    data = _request('POST', AUTH, data={'grant_type':'client_credentials', 'client_id':client, 'client_secret':secret}).json()
    _TOKEN = (data['access_token'], time.monotonic() + max(0, float(data.get('expires_in', 300)) - 30))
    return _TOKEN[0]


def get(path: str, params: dict | None = None) -> list | dict:
    version = 'v3' if path.startswith('Rail/TRA/') else 'v2'
    return _request('GET', f'{BASE}/{version}/{path.lstrip("/")}',
                    headers={'Authorization':f'Bearer {_token()}'}, params={'$format':'JSON', **(params or {})}).json()


def _name(value):
    return value.get('Zh_tw', '') if isinstance(value, dict) else str(value or '')


def _clock(value):
    if isinstance(value, str) and re.fullmatch(r'\d{2}:[0-5]\d(?::[0-5]\d)?', value):
        return value[:5]
    return None


def compact_bus(schedules: list, stop_of_route: list) -> list[dict]:
    city_codes = {alias: c.code for c in CITIES.values() for alias in c.bus_codes}
    lookup = {r['SubRouteUID']: r for r in stop_of_route}
    trips = []
    for schedule in schedules:
        route = lookup.get(schedule.get('SubRouteUID'), {})
        stops = {s['StopUID']: s for s in route.get('Stops', [])}
        ops = route.get('Operators', [])
        op = next((o for o in ops if o.get('OperatorID') == schedule.get('OperatorID')), ops[0] if ops else {})
        operator = _name(op.get('OperatorName')) or schedule.get('OperatorCode', '')
        for timetable in schedule.get('Timetables', []):
            compact, arrivals, boarding, arrival_days, depart_days = [], [], [], [], []
            timed = [(s,_clock(s.get('ArrivalTime') or s.get('DepartureTime')),
                       _clock(s.get('DepartureTime') or s.get('ArrivalTime')))
                     for s in sorted(timetable.get('StopTimes', []),key=lambda s:s.get('StopSequence',0))]
            timed = [(s,a,d) for s,a,d in timed if a and d]
            ad,dd=day_offsets([(a,d) for _,a,d in timed])
            for idx,(s,arr,dep) in enumerate(timed):
                city = city_codes.get(stops.get(s.get('StopUID'), {}).get('LocationCityCode'))
                if city and dep and arr:
                    compact.append([city, _name(s.get('StopName')), dep])
                    arrivals.append(arr)
                    rights=stops.get(s.get('StopUID'),{}).get('StopBoarding',0)
                    boarding.append(rights if rights in (-1,0,1) else 0)
                    arrival_days.append(ad[idx]);depart_days.append(dd[idx])
            if len({s[0] for s in compact}) < 2:
                continue
            days = [int(bool(timetable.get('ServiceDay', {}).get(d, 0))) for d in WEEK]
            trips.append(dict(operator=operator, route=_name(schedule.get('RouteName')),
                              subroute=schedule.get('SubRouteID', schedule.get('SubRouteUID', '')),
                              days=days, stops=compact, arrivals=arrivals, boarding=boarding,
                              arrival_days=arrival_days, depart_days=depart_days))
    return trips


def compact_rail(trains: list | dict, mode: str) -> list[dict]:
    if mode not in ('tra', 'thsr'):
        raise ValueError('unknown rail mode')
    stations = {getattr(c, mode).replace('臺', '台'): c.code for c in CITIES.values()}
    if isinstance(trains, dict):
        trains = trains['TrainTimetables']
    out = []
    for train in trains:
        info = train.get('TrainInfo', train.get('DailyTrainInfo', {}))
        if info.get('SuspendedFlag'):
            continue
        stops, arrivals, arrival_days, depart_days = [], [], [], []
        timed=[(s,_clock(s.get('ArrivalTime') or s.get('DepartureTime')),
                  _clock(s.get('DepartureTime') or s.get('ArrivalTime')))
               for s in sorted(train.get('StopTimes',[]),key=lambda s:s.get('StopSequence',0))]
        timed=[(s,a,d) for s,a,d in timed if a and d]
        ad,dd=day_offsets([(a,d) for _,a,d in timed])
        for idx,(s,arr,dep) in enumerate(timed):
            city = stations.get(_name(s.get('StationName')).replace('臺', '台'))
            if city and dep and arr and not s.get('SuspendedFlag'):
                stops.append([city, dep]); arrivals.append(arr)
                arrival_days.append(ad[idx]);depart_days.append(dd[idx])
        if len(stops) >= 2:
            out.append(dict(train=info['TrainNo'], kind=_name(info.get('TrainTypeName')) or ('高鐵' if mode == 'thsr' else '台鐵'),
                            stops=stops, arrivals=arrivals, arrival_days=arrival_days, depart_days=depart_days))
    return out
