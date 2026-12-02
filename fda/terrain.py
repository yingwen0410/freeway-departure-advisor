"""Terrarium elevation tiles -> baked 8-bit Taiwan heightmap for the 3D scene."""
import math

import numpy as np

ELEV_MAX = 4000.0


def decode_terrarium(rgb: np.ndarray) -> np.ndarray:
    rgb = rgb.astype(np.float64)
    return rgb[..., 0] * 256.0 + rgb[..., 1] + rgb[..., 2] / 256.0 - 32768.0


def tile_xy(lon: float, lat: float, z: int) -> tuple:
    n = 2 ** z
    x = int((lon + 180.0) / 360.0 * n)
    y = int((1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0 * n)
    return x, y


def _lat(y: float, z: int) -> float:
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 2 ** z))))


def tile_bounds(x: int, y: int, z: int) -> tuple:
    n = 2 ** z
    return x / n * 360.0 - 180.0, _lat(y + 1, z), (x + 1) / n * 360.0 - 180.0, _lat(y, z)


def bake(elev: np.ndarray, sea_mask: np.ndarray) -> np.ndarray:
    """sea_mask: True on land. Sea -> 0; land -> 1..255 linear over 0..ELEV_MAX m."""
    land = np.clip(elev, 0.0, ELEV_MAX) / ELEV_MAX * 255.0
    land = np.clip(np.round(land), 1, 255)
    return np.where(sea_mask, land, 0).astype(np.uint8)
