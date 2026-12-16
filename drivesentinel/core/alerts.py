"""Stage 4: decide what deserves a fleet manager's attention right now.

Most events only feed the score. Two things become alerts:
  * any critical event (a 0.6 g emergency stop, 10 s on the phone, ...)
  * a driver whose score drops into the at-risk band
Repeats for the same vehicle and reason are held back for 30 seconds.
"""

from __future__ import annotations

from .models import Alert, DriverScore, RiskEvent

DEDUPE_S = 30.0

RULE_TITLES = {
    "harsh_braking": "Emergency braking",
    "harsh_acceleration": "Harsh acceleration",
    "sharp_cornering": "Sharp cornering",
    "speeding": "Dangerous speeding",
    "tailgating": "Tailgating",
    "phone_distraction": "Phone distraction",
    "fatigue": "Drowsy driving",
}


class AlertRouter:
    def __init__(self, dedupe_s: float = DEDUPE_S):
        self.dedupe_s = dedupe_s
        self._last: dict[tuple[str, str], float] = {}
        self._band: dict[str, str] = {}

    def _allow(self, vehicle_id: str, reason: str, ts: float) -> bool:
        last = self._last.get((vehicle_id, reason))
        if last is not None and ts - last < self.dedupe_s:
            return False
        self._last[(vehicle_id, reason)] = ts
        return True

    def from_event(self, e: RiskEvent) -> Alert | None:
        if e.severity != "critical" or not self._allow(e.vehicle_id, e.rule, e.ts):
            return None
        return Alert(
            alert_id=f"alert-{e.event_id}", ts=e.ts, kind="critical_event", severity="critical",
            vehicle_id=e.vehicle_id, driver_id=e.driver_id, driver_name=e.driver_name,
            title=f"{RULE_TITLES.get(e.rule, e.rule)} · {e.vehicle_id}", detail=e.message,
            lat=e.lat, lon=e.lon,
        )

    def from_score(self, s: DriverScore, lat: float = 0.0, lon: float = 0.0) -> Alert | None:
        previous = self._band.get(s.driver_id)
        self._band[s.driver_id] = s.band
        if s.band != "at_risk" or previous == "at_risk":
            return None
        if not self._allow(s.vehicle_id, "at_risk", s.ts):
            return None
        return Alert(
            alert_id=f"alert-{s.driver_id}-risk-{int(s.ts)}", ts=s.ts, kind="driver_at_risk", severity="high",
            vehicle_id=s.vehicle_id, driver_id=s.driver_id, driver_name=s.driver_name,
            title=f"{s.driver_name} is now at risk",
            detail=f"Safety score fell to {s.score:.0f} after {s.events_total} risk events",
            lat=lat, lon=lon,
        )
