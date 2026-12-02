"""Real-coded GA (tournament selection, arithmetic crossover, Gaussian mutation, elitism)."""
from typing import Callable

import numpy as np

# 12 genes: 4 breakpoints each for ratio, unc, slack (sorted on decode)
BOUNDS = np.array([[1.0, 2.2]] * 4 + [[0.0, 0.8]] * 4 + [[0.0, 300.0]] * 4)


def params_from_genes(genes: np.ndarray) -> dict:
    """Each variable gets g1<g2<g3<g4: low set falls g1->g2, mid tri(g1, (g2+g3)/2, g4), high rises g3->g4."""
    out = {}
    for i, name in enumerate(("ratio", "unc", "slack")):
        g1, g2, g3, g4 = (float(v) for v in np.sort(genes[4 * i:4 * i + 4]))
        out[name] = (g1, g2, g1, (g2 + g3) / 2, g4, g3, g4)
    return out


def ga_tune(objective: Callable[[np.ndarray], float], bounds: np.ndarray, pop: int = 30, gens: int = 40,
            pc: float = 0.8, pm: float = 0.1, elite: int = 2, seed: int = 0, tour_k: int = 3,
            sigma_frac: float = 0.1, verbose: bool = False):
    rng = np.random.default_rng(seed)
    lo, hi = bounds[:, 0], bounds[:, 1]
    P = lo + rng.random((pop, len(lo))) * (hi - lo)
    fit = np.array([objective(x) for x in P])
    history = []
    for g in range(gens):
        order = np.argsort(fit)
        new = [P[i].copy() for i in order[:elite]]
        sigma = sigma_frac * (hi - lo) * (1 - g / gens) + 1e-3 * (hi - lo)
        while len(new) < pop:
            a, b = (P[min(rng.choice(pop, tour_k, replace=False), key=lambda i: fit[i])] for _ in range(2))
            if rng.random() < pc:
                w = rng.random(len(lo))
                c = w * a + (1 - w) * b
            else:
                c = a.copy()
            mut = rng.random(len(lo)) < pm
            c[mut] += rng.normal(0, sigma[mut])
            new.append(np.clip(c, lo, hi))
        P = np.array(new)
        fit = np.array([objective(x) for x in P])
        history.append(float(fit.min()))
        if verbose:
            print(f"gen {g + 1} best={history[-1]:.4f}", flush=True)
    return P[int(np.argmin(fit))], history
