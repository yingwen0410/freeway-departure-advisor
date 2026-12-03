"""Read compact offline timetables; all naive timestamps mean Asia/Taipei."""
import json
from dataclasses import dataclass
from datetime import date, timedelta
from functools import lru_cache

import pandas as pd

from fda.cities import CITIES
from fda.config import DATA_DIR
from fda.timetable import day_offsets, trip_indices

STATIC_DIR = DATA_DIR / 'static'


@dataclass(frozen=True)
class Trip:
    mode: str
    operator: str
    name: str
    depart: pd.Timestamp
    arrive: pd.Timestamp
    from_stop: str
    to_stop: str


@lru_cache(maxsize=4)
def _read_cached(path, mtime, size):
    return json.loads(path.read_text(encoding='utf-8'))


def _read(path):
    stat = path.stat()
    return _read_cached(path, stat.st_mtime_ns, stat.st_size)


def _offsets(row, clock_index):
    if 'depart_days' in row and 'arrival_days' in row:
        return row['arrival_days'],row['depart_days']
    departures=[s[clock_index] for s in row['stops']]
    return day_offsets(zip(row.get('arrivals',departures),departures))


def _times(day, departure, arrival, depart_day=0, arrival_day=None):
    def minutes(clock):
        h,m = map(int, clock.split(':'))
        return h*60+m
    d, a = minutes(departure), minutes(arrival)
    depart = pd.Timestamp(day) + pd.Timedelta(minutes=d % 1440)
    duration=(a-d)%1440 if arrival_day is None else (a%1440-d%1440)+(arrival_day-depart_day)*1440
    return depart, depart + pd.Timedelta(minutes=max(0,duration))


def bus_trips(origin: str, dest: str, day: date) -> list[Trip]:
    path = STATIC_DIR / 'bus/timetable.json'
    if origin == dest or not path.exists():
        return []
    out = []
    for row in _read(path):
        indices = trip_indices(row['stops'],origin,dest,row.get('boarding'))
        if indices is None:
            continue
        i,j = indices
        ad,dd=_offsets(row,2)
        if not row['days'][(day-timedelta(days=dd[i])).weekday()]:
            continue
        a,b = row['stops'][i],row['stops'][j]
        arrival = row.get('arrivals', [s[2] for s in row['stops']])[j]
        dep,arr = _times(day,a[2],arrival,dd[i],ad[j])
        out.append(Trip('bus',row['operator'],row['route'],dep,arr,a[1],b[1]))
    # Some operators repeat an identical trip across overlapping service-day records.
    return sorted(set(out), key=lambda t:t.depart)


def rail_trips(mode: str, origin: str, dest: str, day: date) -> tuple[list[Trip], date | None]:
    if mode not in ('tra','thsr'):
        raise ValueError('unknown rail mode')
    if origin == dest or origin not in CITIES or dest not in CITIES:
        return [],None
    folder = STATIC_DIR / 'rail' / mode
    dates = []
    for p in folder.glob('*.json'):
        try:
            d = date.fromisoformat(p.stem)
        except ValueError:
            continue
        if d.weekday() == day.weekday():
            dates.append(d)
    if not dates:
        return [],None
    used = min(dates,key=lambda d:(abs((d-day).days),-d.toordinal()))
    out = []
    for offset in (0,1):
        path=folder/f'{used-timedelta(days=offset)}.json'
        if not path.exists():
            continue
        for row in _read(path):
            indices = trip_indices(row['stops'],origin,dest)
            if indices is None:
                continue
            i,j = indices
            ad,dd=_offsets(row,1)
            if dd[i]!=offset:
                continue
            arrival = row.get('arrivals',[s[1] for s in row['stops']])[j]
            dep,arr = _times(day,row['stops'][i][1],arrival,dd[i],ad[j])
            out.append(Trip(mode,'台鐵' if mode == 'tra' else '高鐵',f"{row['kind']} {row['train']}",
                            dep,arr,getattr(CITIES[origin],mode),getattr(CITIES[dest],mode)))
    return sorted(set(out),key=lambda t:t.depart),used
