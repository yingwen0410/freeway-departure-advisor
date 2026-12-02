"""Generic Mamdani inference: min for AND, clip implication, max aggregation, centroid defuzzification."""
from dataclasses import dataclass
from typing import Callable

import numpy as np

MF = Callable[[np.ndarray], np.ndarray]


def trap(a: float, b: float, c: float, d: float) -> MF:
    """Trapezoid; a=-inf gives a left shoulder, d=inf a right shoulder."""
    def f(x):
        x = np.asarray(x, dtype=float)
        if np.isinf(a):
            up = np.ones_like(x)
        else:
            up = np.clip((x - a) / (b - a), 0, 1) if b > a else (x >= a).astype(float)
        if np.isinf(d):
            down = np.ones_like(x)
        else:
            down = np.clip((d - x) / (d - c), 0, 1) if d > c else (x <= d).astype(float)
        return np.minimum(up, down)
    return f


def tri(a: float, b: float, c: float) -> MF:
    return trap(a, b, b, c)


@dataclass(frozen=True)
class Rule:
    code: str
    text: str
    antecedent: dict
    consequent: str


class Mamdani:
    def __init__(self, inputs: dict, output: dict, rules: list, universe=None):
        self.inputs, self.output, self.rules = inputs, output, rules
        self.universe = np.linspace(0, 100, 101) if universe is None else universe
        self._out_mu = {k: mf(self.universe) for k, mf in output.items()}

    def infer(self, x: dict) -> tuple:
        degree = {(v, s): float(mf(np.array([x[v]]))[0]) for v, sets in self.inputs.items() for s, mf in sets.items()}
        agg = np.zeros_like(self.universe)
        fired = []
        for r in self.rules:
            w = min(degree[(v, s)] for v, s in r.antecedent.items())
            if w > 0:
                agg = np.maximum(agg, np.minimum(w, self._out_mu[r.consequent]))
                fired.append((r, w))
        fired.sort(key=lambda rw: -rw[1])
        if agg.sum() == 0:
            return 50.0, fired
        return float((agg * self.universe).sum() / agg.sum()), fired
