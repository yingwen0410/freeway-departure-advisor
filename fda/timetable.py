"""Shared timetable chronology and passenger boarding rules (no network dependencies)."""


def day_offsets(times):
    arrivals, departures = [], []
    previous = 0
    for arrival, departure in times:
        for clock, output in ((arrival,arrivals),(departure,departures)):
            h,m=map(int,clock.split(':'))
            value=h*60+m
            while value<previous:
                value+=1440
            output.append(value//1440)
            previous=value
    return arrivals,departures


def trip_indices(stops, origin, dest, boarding=None):
    rights=boarding or [0]*len(stops)
    first=next((i for i,s in enumerate(stops) if s[0]==origin and rights[i]!=-1),None)
    if first is None:
        return None
    last=next((i for i in range(first+1,len(stops)) if stops[i][0]==dest and rights[i]!=1),None)
    return (first,last) if last is not None else None
