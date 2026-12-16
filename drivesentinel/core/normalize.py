"""Stage 1: validate and clean raw telemetry.

Real sensors glitch: missing fields, negative speeds, impossible g-forces.
Bad readings are dropped here so the stages after this can trust the data.
"""

from __future__ import annotations

import math
from typing import Any

from .models import Telemetry

REQUIRED = ("vehicle_id", "driver_id", "ts", "lat", "lon", "speed_kmh", "speed_limit_kmh",
            "accel_long_g", "accel_lat_g")

# Plausible physical ranges for a road vehicle.
RANGES = {
    "speed_kmh": (0.0, 250.0),
    "accel_long_g": (-1.5, 1.5),
    "accel_lat_g": (-1.5, 1.5),
    "lat": (-90.0, 90.0),
    "lon": (-180.0, 180.0),
}


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def normalize(raw: dict[str, Any]) -> Telemetry | None:
    """Return a clean Telemetry record, or None if the reading can't be trusted."""
    for key in REQUIRED:
        if key not in raw or raw[key] is None:
            return None
    for key, (low, high) in RANGES.items():
        value = raw.get(key)
        if not _is_number(value) or not (low <= value <= high):
            return None

    data = dict(raw)
    data.setdefault("driver_name", data["driver_id"])
    data["phone_in_use"] = bool(data.get("phone_in_use", False))
    data["seatbelt"] = bool(data.get("seatbelt", True))
    data["headway_s"] = min(max(float(data.get("headway_s", 10.0)), 0.0), 10.0)
    data["throttle_pct"] = min(max(float(data.get("throttle_pct", 0.0)), 0.0), 100.0)
    data["brake_pct"] = min(max(float(data.get("brake_pct", 0.0)), 0.0), 100.0)
    for key in ("heading_deg", "rpm", "lane_offset_m", "drive_minutes", "odometer_km"):
        data[key] = float(data.get(key, 0.0))
    for key in ("speed_kmh", "accel_long_g", "accel_lat_g", "lane_offset_m", "headway_s"):
        data[key] = round(float(data[key]), 3)
    return Telemetry.from_dict(data)
