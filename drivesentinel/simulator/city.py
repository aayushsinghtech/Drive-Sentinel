"""A small synthetic city: a grid of streets with speed limits.

The same grid is drawn by the dashboard (dashboard/js/config.js), so the
positions in the stream line up with the roads on screen.
"""

from __future__ import annotations

import math

COLS, ROWS = 8, 6           # intersections
BLOCK_M = 400.0             # distance between intersections
ORIGIN = (12.9600, 77.5800) # south-west corner (lat, lon); a made-up spot in Bengaluru
ARTERIAL_ROW, ARTERIAL_COL = 2, 3

Node = tuple[int, int]      # (col, row)


def node_xy(node: Node) -> tuple[float, float]:
    return node[0] * BLOCK_M, node[1] * BLOCK_M


def neighbours(node: Node) -> list[Node]:
    c, r = node
    out = [(c + dc, r + dr) for dc, dr in ((1, 0), (-1, 0), (0, 1), (0, -1))]
    return [(x, y) for x, y in out if 0 <= x < COLS and 0 <= y < ROWS]


def speed_limit_kmh(a: Node, b: Node) -> float:
    """Ring road 70, two arterials 60, everything else 40."""
    horizontal = a[1] == b[1]
    line = a[1] if horizontal else a[0]
    edge = (ROWS - 1) if horizontal else (COLS - 1)
    if line in (0, edge):
        return 70.0
    if (horizontal and line == ARTERIAL_ROW) or (not horizontal and line == ARTERIAL_COL):
        return 60.0
    return 40.0


def to_latlon(x: float, y: float) -> tuple[float, float]:
    lat0, lon0 = ORIGIN
    lat = lat0 + y / 111_320.0
    lon = lon0 + x / (111_320.0 * math.cos(math.radians(lat0)))
    return round(lat, 6), round(lon, 6)


def from_latlon(lat: float, lon: float) -> tuple[float, float]:
    lat0, lon0 = ORIGIN
    return (lon - lon0) * 111_320.0 * math.cos(math.radians(lat0)), (lat - lat0) * 111_320.0
