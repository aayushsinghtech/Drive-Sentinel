"""Message shapes that flow through the pipeline, one per Kafka topic."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field, fields
from typing import Any

SEVERITIES = ("medium", "high", "critical")


@dataclass
class Telemetry:
    """One reading from one vehicle (topics: telemetry.raw -> telemetry.clean)."""

    vehicle_id: str
    driver_id: str
    driver_name: str
    ts: float                 # epoch seconds
    lat: float
    lon: float
    heading_deg: float
    speed_kmh: float
    speed_limit_kmh: float
    accel_long_g: float       # + speeding up, - braking
    accel_lat_g: float        # + left, - right
    throttle_pct: float
    brake_pct: float
    rpm: float
    lane_offset_m: float      # distance from lane centre
    headway_s: float          # time gap to the vehicle ahead
    phone_in_use: bool
    seatbelt: bool
    drive_minutes: float      # continuous driving time
    odometer_km: float

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Telemetry":
        names = {f.name for f in fields(cls)}
        return cls(**{k: v for k, v in data.items() if k in names})

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class RiskEvent:
    """A risky moment detected in the stream (topic: driver.events)."""

    event_id: str
    ts: float
    vehicle_id: str
    driver_id: str
    driver_name: str
    rule: str
    severity: str
    message: str
    value: float
    threshold: float
    lat: float
    lon: float
    speed_kmh: float

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "RiskEvent":
        return cls(**data)


@dataclass
class DriverScore:
    """A driver's live safety score (topic: driver.scores)."""

    driver_id: str
    driver_name: str
    vehicle_id: str
    ts: float
    score: float
    band: str                 # safe | watch | at_risk
    events_total: int
    events_by_rule: dict[str, int] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class Alert:
    """Something a fleet manager should act on now (topic: driver.alerts)."""

    alert_id: str
    ts: float
    kind: str                 # critical_event | driver_at_risk
    severity: str
    vehicle_id: str
    driver_id: str
    driver_name: str
    title: str
    detail: str
    lat: float
    lon: float

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
