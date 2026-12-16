"""Stage 3: keep a live safety score from 0 to 100 for every driver.

Every event takes points off. The penalty fades with a 3-minute half-life,
so a driver who settles down climbs back up, and a driver who keeps taking
risks stays low. This makes the score a picture of how someone is driving
right now, not a lifetime grade.

    risk  = sum(penalty[severity] * weight[rule] * 0.5 ** (age / half_life))
    score = 100 * exp(-risk / 100)

The exponential keeps the score between 0 and 100 without a hard floor: the
first few events cost the most, and a very risky driver approaches 0.
"""

from __future__ import annotations

import math
from collections import Counter
from dataclasses import dataclass, field

from .models import DriverScore, RiskEvent

HALF_LIFE_S = 180.0
RISK_SCALE = 100.0
PENALTY = {"medium": 2.0, "high": 4.0, "critical": 8.0}
RULE_WEIGHT = {
    "harsh_braking": 1.0,
    "harsh_acceleration": 0.8,
    "sharp_cornering": 0.8,
    "speeding": 1.2,
    "tailgating": 1.0,
    "phone_distraction": 1.5,
    "fatigue": 1.3,
}
BANDS = ((85.0, "safe"), (65.0, "watch"), (0.0, "at_risk"))


def band_for(score: float) -> str:
    for floor, name in BANDS:
        if score >= floor:
            return name
    return "at_risk"


@dataclass
class _DriverState:
    driver_name: str
    vehicle_id: str
    penalties: list[tuple[float, float]] = field(default_factory=list)  # (ts, points)
    counts: Counter = field(default_factory=Counter)


class DriverScorer:
    def __init__(self, half_life_s: float = HALF_LIFE_S):
        self.half_life_s = half_life_s
        self._drivers: dict[str, _DriverState] = {}

    def _get(self, driver_id: str, driver_name: str, vehicle_id: str) -> _DriverState:
        return self._drivers.setdefault(driver_id, _DriverState(driver_name, vehicle_id))

    def add_event(self, event: RiskEvent) -> DriverScore:
        d = self._get(event.driver_id, event.driver_name, event.vehicle_id)
        points = PENALTY.get(event.severity, 3.0) * RULE_WEIGHT.get(event.rule, 1.0)
        d.penalties.append((event.ts, points))
        d.counts[event.rule] += 1
        return self.score(event.driver_id, event.ts)

    def touch(self, driver_id: str, driver_name: str, vehicle_id: str) -> None:
        """Register a driver before their first event, so they show up at 100."""
        self._get(driver_id, driver_name, vehicle_id)

    def score(self, driver_id: str, now: float) -> DriverScore:
        d = self._drivers[driver_id]
        # Forget penalties that have faded to almost nothing.
        d.penalties = [(ts, p) for ts, p in d.penalties if now - ts < self.half_life_s * 8]
        risk = sum(p * 0.5 ** (max(now - ts, 0.0) / self.half_life_s) for ts, p in d.penalties)
        value = round(100.0 * math.exp(-risk / RISK_SCALE), 1)
        return DriverScore(
            driver_id=driver_id, driver_name=d.driver_name, vehicle_id=d.vehicle_id, ts=now,
            score=value, band=band_for(value), events_total=sum(d.counts.values()),
            events_by_rule=dict(d.counts),
        )

    def drivers(self) -> list[str]:
        return list(self._drivers)
