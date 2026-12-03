"""國1 city endpoints and the corresponding public-transport stations."""
from dataclasses import dataclass


@dataclass(frozen=True)
class City:
    code: str
    name: str
    km: float
    bus_codes: tuple[str, ...]
    tra: str
    thsr: str


# Source: data/static/ETag.xml, load_gantries() sec_start/sec_end and km.
# Interchanges: 桃園49, 台中178, 彰化198, 嘉義264, 高雄367.
# TPE/HSZ/TNN preserve the established model boundaries exactly.
CITIES = {c.code: c for c in (
    City('TPE', '台北', 23., ('TPE', 'NWT'), '臺北', '台北'),
    City('TAO', '桃園', 49., ('TAO',), '桃園', '桃園'),
    City('HSZ', '新竹', 95., ('HSZ', 'HSQ'), '新竹', '新竹'),
    City('TXG', '台中', 178., ('TXG',), '臺中', '台中'),
    City('CHA', '彰化', 198., ('CHA',), '彰化', '彰化'),
    City('CYI', '嘉義', 264., ('CYI', 'CYQ'), '嘉義', '嘉義'),
    City('TNN', '台南', 327., ('TNN',), '臺南', '台南'),
    City('KHH', '高雄', 367., ('KHH',), '高雄', '左營'),
)}


def pair_id(a: str, b: str) -> str:
    return f'{a}-{b}'


def city_pairs() -> list[tuple[str, str]]:
    return [(a, b) for a in CITIES for b in CITIES if a != b]
