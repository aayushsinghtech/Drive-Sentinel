"""Stage 2: detect risky driving in the telemetry stream.

Seven rules run on every reading. Some fire on a single reading (harsh
braking), others only when a condition holds for a few seconds (speeding),
so the detector keeps a little state per vehicle. A cooldown stops one
long manoeuvre from flooding the stream with duplicate events, but an
event that is more severe than the last one always gets through.

The thresholds are mirrored in dashboard/js/pipeline.js for the browser demo.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field

from .models import RiskEvent, Telemetry

THRESHOLDS = {
    "harsh_brake_g": -0.40,           # about 3.9 m/s^2 of deceleration
    "harsh_brake_critical_g": -0.55,
    "harsh_accel_g": 0.35,
    "harsh_accel_high_g": 0.50,
    "corner_g": 0.40,
    "corner_high_g": 0.55,
    "speeding_ratio": 1.10,           # more than 10% over the limit...
    "speeding_critical_ratio": 1.30,
    "speeding_hold_s": 3.0,           # ...for at least 3 seconds
    "tailgate_headway_s": 1.0,        # under a 1-second gap...
    "tailgate_min_kmh": 30.0,
    "tailgate_hold_s": 2.0,           # ...for at least 2 seconds
    "phone_min_kmh": 10.0,
    "phone_hold_s": 3.0,
    "phone_critical_s": 10.0,
    "weave_offset_m": 0.60,           # drifting this far from lane centre...
    "weave_count": 3,                 # ...3 times...
    "weave_window_s": 60.0,           # ...within a minute looks drowsy
    "long_drive_min": 240.0,          # 4 hours without a break
}

COOLDOWN_S = {
    "harsh_braking": 8.0,
    "harsh_acceleration": 8.0,
    "sharp_cornering": 8.0,
    "speeding": 45.0,
    "tailgating": 30.0,
    "phone_distraction": 30.0,
    "fatigue": 60.0,
}

RULES = tuple(COOLDOWN_S)
SEVERITY_RANK = {"medium": 1, "high": 2, "critical": 3}


@dataclass
class _VehicleState:
    speeding_since: float | None = None
    tailgate_since: float | None = None
    phone_since: float | None = None
    phone_escalated: bool = False
    was_off_centre: bool = False
    weave_times: deque = field(default_factory=deque)
    last_fired: dict[str, tuple[float, str]] = field(default_factory=dict)  # rule -> (ts, severity)


class RiskDetector:
    """Turns a stream of Telemetry into RiskEvents. One instance per pipeline."""

    def __init__(self, thresholds: dict | None = None):
        self.t = {**THRESHOLDS, **(thresholds or {})}
        self._state: dict[str, _VehicleState] = {}

    def detect(self, r: Telemetry) -> list[RiskEvent]:
        s = self._state.setdefault(r.vehicle_id, _VehicleState())
        t = self.t
        found: list[tuple[str, str, str, float, float]] = []  # rule, severity, message, value, threshold

        # 1. Harsh braking
        if r.accel_long_g <= t["harsh_brake_g"]:
            sev = "critical" if r.accel_long_g <= t["harsh_brake_critical_g"] else "high"
            found.append(("harsh_braking", sev, f"Harsh braking at {abs(r.accel_long_g):.2f} g",
                          r.accel_long_g, t["harsh_brake_g"]))

        # 2. Harsh acceleration
        if r.accel_long_g >= t["harsh_accel_g"]:
            sev = "high" if r.accel_long_g >= t["harsh_accel_high_g"] else "medium"
            found.append(("harsh_acceleration", sev, f"Harsh acceleration at {r.accel_long_g:.2f} g",
                          r.accel_long_g, t["harsh_accel_g"]))

        # 3. Sharp cornering
        lat = abs(r.accel_lat_g)
        if lat >= t["corner_g"]:
            sev = "high" if lat >= t["corner_high_g"] else "medium"
            found.append(("sharp_cornering", sev, f"Sharp cornering at {lat:.2f} g", lat, t["corner_g"]))

        # 4. Speeding, held for a few seconds
        ratio = r.speed_kmh / r.speed_limit_kmh if r.speed_limit_kmh > 0 else 0.0
        if ratio > t["speeding_ratio"]:
            s.speeding_since = s.speeding_since if s.speeding_since is not None else r.ts
            if r.ts - s.speeding_since >= t["speeding_hold_s"]:
                sev = "critical" if ratio >= t["speeding_critical_ratio"] else "high"
                found.append(("speeding", sev,
                              f"Speeding: {r.speed_kmh:.0f} km/h in a {r.speed_limit_kmh:.0f} zone",
                              r.speed_kmh, r.speed_limit_kmh))
        else:
            s.speeding_since = None

        # 5. Tailgating, held for a few seconds
        if r.headway_s < t["tailgate_headway_s"] and r.speed_kmh >= t["tailgate_min_kmh"]:
            s.tailgate_since = s.tailgate_since if s.tailgate_since is not None else r.ts
            if r.ts - s.tailgate_since >= t["tailgate_hold_s"]:
                found.append(("tailgating", "high", f"Tailgating: {r.headway_s:.1f} s gap at {r.speed_kmh:.0f} km/h",
                              r.headway_s, t["tailgate_headway_s"]))
        else:
            s.tailgate_since = None

        # 6. Phone use while moving; escalates if it keeps going
        if r.phone_in_use and r.speed_kmh >= t["phone_min_kmh"]:
            s.phone_since = s.phone_since if s.phone_since is not None else r.ts
            held = r.ts - s.phone_since
            if held >= t["phone_critical_s"] and not s.phone_escalated:
                s.phone_escalated = True
                found.append(("phone_distraction", "critical", f"Phone in use for {held:.0f} s while driving",
                              held, t["phone_critical_s"]))
            elif held >= t["phone_hold_s"]:
                found.append(("phone_distraction", "high", f"Phone in use for {held:.0f} s while driving",
                              held, t["phone_hold_s"]))
        else:
            s.phone_since = None
            s.phone_escalated = False

        # 7. Fatigue: repeated lane drifting, worse after a long drive
        off_centre = abs(r.lane_offset_m) >= t["weave_offset_m"]
        if off_centre and not s.was_off_centre:
            s.weave_times.append(r.ts)
        s.was_off_centre = off_centre
        while s.weave_times and r.ts - s.weave_times[0] > t["weave_window_s"]:
            s.weave_times.popleft()
        long_drive = r.drive_minutes >= t["long_drive_min"]
        if len(s.weave_times) >= t["weave_count"]:
            sev = "critical" if long_drive else "high"
            found.append(("fatigue", sev, f"Drowsy driving: {len(s.weave_times)} lane drifts in a minute",
                          len(s.weave_times), t["weave_count"]))
        elif long_drive:
            found.append(("fatigue", "medium", f"{r.drive_minutes / 60:.1f} h without a break",
                          r.drive_minutes, t["long_drive_min"]))

        events = []
        for rule, severity, message, value, threshold in found:
            last = s.last_fired.get(rule)
            if last is not None and r.ts - last[0] < COOLDOWN_S[rule] \
                    and SEVERITY_RANK[severity] <= SEVERITY_RANK[last[1]]:
                continue  # cooling down, unless things just got worse
            s.last_fired[rule] = (r.ts, severity)
            events.append(RiskEvent(
                event_id=f"{r.vehicle_id}-{rule}-{int(r.ts * 10)}",
                ts=r.ts, vehicle_id=r.vehicle_id, driver_id=r.driver_id, driver_name=r.driver_name,
                rule=rule, severity=severity, message=message,
                value=round(float(value), 3), threshold=float(threshold),
                lat=r.lat, lon=r.lon, speed_kmh=r.speed_kmh,
            ))
        return events
