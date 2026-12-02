"""Membership functions and the 15-rule base for departure suitability (initial, hand-set values)."""
import numpy as np
import pandas as pd

from fda.fuzzy import Mamdani, Rule, trap, tri

INF = np.inf


def input_sets(p=None) -> dict:
    """p: optional dict of breakpoints overriding the defaults (used by GA tuning)."""
    p = p or {}
    r = p.get("ratio", (1.05, 1.2, 1.05, 1.3, 1.6, 1.4, 1.8))
    u = p.get("unc", (0.1, 0.2, 0.1, 0.25, 0.4, 0.3, 0.5))
    s = p.get("slack", (15, 45, 15, 60, 120, 90, 180))
    return {
        "ratio": {"順暢": trap(-INF, 0, r[0], r[1]), "普通": tri(r[2], r[3], r[4]), "壅塞": trap(r[5], r[6], INF, INF)},
        "unc": {"穩定": trap(-INF, 0, u[0], u[1]), "普通": tri(u[2], u[3], u[4]), "不穩": trap(u[5], u[6], INF, INF)},
        "slack": {"危險": trap(-INF, 0, s[0], s[1]), "勉強": tri(s[2], s[3], s[4]), "充裕": trap(s[5], s[6], INF, INF)},
        "inconv": {"方便": trap(-INF, 0, 0.2, 0.4), "普通": tri(0.2, 0.5, 0.8), "不便": trap(0.6, 0.8, 1, INF)},
    }


OUTPUT = {"低": trap(-INF, 0, 20, 40), "中": tri(30, 50, 70), "高": trap(60, 80, 100, INF)}

RULES = [
    Rule("R01", "預測會塞車", {"ratio": "壅塞"}, "低"),
    Rule("R02", "預測順暢且穩定", {"ratio": "順暢", "unc": "穩定"}, "高"),
    Rule("R03", "預測順暢、變動不大", {"ratio": "順暢", "unc": "普通"}, "高"),
    Rule("R04", "預測順暢但不確定性高", {"ratio": "順暢", "unc": "不穩"}, "中"),
    Rule("R05", "車流普通且穩定", {"ratio": "普通", "unc": "穩定"}, "中"),
    Rule("R06", "車流普通、變動不大", {"ratio": "普通", "unc": "普通"}, "中"),
    Rule("R07", "車流普通但很不穩定", {"ratio": "普通", "unc": "不穩"}, "低"),
    Rule("R08", "可能趕不上抵達期限", {"slack": "危險"}, "低"),
    Rule("R09", "抵達時間有點趕", {"slack": "勉強"}, "中"),
    Rule("R10", "時間充裕且順暢", {"slack": "充裕", "ratio": "順暢"}, "高"),
    Rule("R11", "出發時段不方便（深夜／清晨）", {"inconv": "不便"}, "低"),
    Rule("R12", "出發時段稍不方便", {"inconv": "普通"}, "中"),
    Rule("R13", "時段方便且順暢", {"inconv": "方便", "ratio": "順暢"}, "高"),
    Rule("R14", "時段方便、車流普通且穩定", {"inconv": "方便", "ratio": "普通", "unc": "穩定"}, "中"),
    Rule("R15", "時間充裕、車流普通且穩定", {"slack": "充裕", "ratio": "普通", "unc": "穩定"}, "中"),
]


def build_engine(params=None) -> Mamdani:
    return Mamdani(input_sets(params), OUTPUT, RULES)


def inconvenience(t: pd.Timestamp, avoid_night: bool) -> float:
    if not avoid_night:
        return 0.0
    h = t.hour + t.minute / 60
    if h >= 23 or h < 5:
        return 1.0
    if 22 <= h < 23 or 5 <= h < 6:
        return 0.6
    return 0.0
