from drivesentinel.core import RiskDetector, Telemetry


def reading(ts=0.0, **overrides) -> Telemetry:
    base = dict(
        vehicle_id="VH-01", driver_id="DRV-001", driver_name="Test Driver", ts=ts,
        lat=12.97, lon=77.59, heading_deg=0.0, speed_kmh=40.0, speed_limit_kmh=50.0,
        accel_long_g=0.0, accel_lat_g=0.0, throttle_pct=10.0, brake_pct=0.0, rpm=1800.0,
        lane_offset_m=0.0, headway_s=3.0, phone_in_use=False, seatbelt=True,
        drive_minutes=30.0, odometer_km=1000.0,
    )
    base.update(overrides)
    return Telemetry(**base)


def rules(events):
    return [(e.rule, e.severity) for e in events]


def test_calm_driving_raises_nothing():
    d = RiskDetector()
    assert all(d.detect(reading(ts=t * 0.2)) == [] for t in range(100))


def test_harsh_braking_severity():
    assert rules(RiskDetector().detect(reading(accel_long_g=-0.45))) == [("harsh_braking", "high")]
    assert rules(RiskDetector().detect(reading(accel_long_g=-0.62))) == [("harsh_braking", "critical")]


def test_harsh_acceleration_and_cornering():
    assert rules(RiskDetector().detect(reading(accel_long_g=0.38))) == [("harsh_acceleration", "medium")]
    assert rules(RiskDetector().detect(reading(accel_lat_g=-0.6))) == [("sharp_cornering", "high")]


def test_speeding_must_be_held_for_three_seconds():
    d = RiskDetector()
    found = []
    for i in range(20):  # 62 km/h in a 50 zone, 5 readings a second
        found += d.detect(reading(ts=i * 0.2, speed_kmh=62.0))
    assert rules(found) == [("speeding", "high")]
    assert found[0].ts == 3.0


def test_cooldown_stops_duplicate_events():
    d = RiskDetector()
    first = d.detect(reading(ts=0.0, accel_long_g=-0.5))
    again = d.detect(reading(ts=1.0, accel_long_g=-0.5))
    later = d.detect(reading(ts=9.0, accel_long_g=-0.5))
    assert len(first) == 1 and again == [] and len(later) == 1


def test_phone_use_escalates_to_critical():
    d = RiskDetector()
    found = []
    for i in range(60):
        found += d.detect(reading(ts=i * 0.2, phone_in_use=True))
    assert rules(found) == [("phone_distraction", "high"), ("phone_distraction", "critical")]


def test_phone_ignored_when_parked():
    d = RiskDetector()
    assert all(d.detect(reading(ts=i * 0.2, phone_in_use=True, speed_kmh=0.0)) == [] for i in range(60))


def test_tailgating():
    d = RiskDetector()
    found = []
    for i in range(15):
        found += d.detect(reading(ts=i * 0.2, headway_s=0.7))
    assert rules(found) == [("tailgating", "high")]


def test_drowsy_lane_weaving():
    d = RiskDetector()
    found = []
    for i in range(40):  # drifting out of lane and back, again and again
        offset = 0.8 if i % 4 < 2 else 0.0
        found += d.detect(reading(ts=i * 0.5, lane_offset_m=offset))
    assert ("fatigue", "high") in rules(found)


def test_drowsy_after_long_drive_is_critical():
    d = RiskDetector()
    found = []
    for i in range(40):
        offset = 0.8 if i % 4 < 2 else 0.0
        found += d.detect(reading(ts=i * 0.5, lane_offset_m=offset, drive_minutes=260.0))
    assert ("fatigue", "critical") in rules(found)
