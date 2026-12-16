import pytest

from drivesentinel.core import AlertRouter, DriverScorer, RiskEvent
from drivesentinel.core.scoring import HALF_LIFE_S, band_for


def event(ts=0.0, rule="harsh_braking", severity="high", driver="DRV-001") -> RiskEvent:
    return RiskEvent(
        event_id=f"{driver}-{rule}-{ts}", ts=ts, vehicle_id="VH-01", driver_id=driver, driver_name="Test",
        rule=rule, severity=severity, message="test", value=0.0, threshold=0.0, lat=12.97, lon=77.59, speed_kmh=40.0,
    )


def test_new_driver_starts_at_100():
    s = DriverScorer()
    s.touch("DRV-001", "Test", "VH-01")
    assert s.score("DRV-001", 0.0).score == 100.0


def test_events_lower_the_score_and_critical_costs_more():
    a, b = DriverScorer(), DriverScorer()
    high = a.add_event(event(severity="high")).score
    critical = b.add_event(event(severity="critical")).score
    assert 0 < critical < high < 100


def test_score_recovers_with_half_life():
    s = DriverScorer()
    for i in range(5):
        s.add_event(event(ts=float(i)))
    low = s.score("DRV-001", 5.0).score
    later = s.score("DRV-001", 5.0 + HALF_LIFE_S * 3).score
    assert low < later < 100


def test_score_never_negative():
    s = DriverScorer()
    for i in range(500):
        s.add_event(event(ts=float(i), severity="critical"))
    assert 0.0 <= s.score("DRV-001", 500.0).score < 5


@pytest.mark.parametrize("score,band", [(100, "safe"), (85, "safe"), (84.9, "watch"), (65, "watch"), (64.9, "at_risk"), (0, "at_risk")])
def test_bands(score, band):
    assert band_for(score) == band


def test_only_critical_events_become_alerts_and_repeats_are_held_back():
    r = AlertRouter()
    assert r.from_event(event(severity="high")) is None
    assert r.from_event(event(ts=0.0, severity="critical")) is not None
    assert r.from_event(event(ts=10.0, severity="critical")) is None      # within 30 s
    assert r.from_event(event(ts=40.0, severity="critical")) is not None


def test_alert_when_driver_becomes_at_risk_once():
    s, r = DriverScorer(), AlertRouter()
    alerts = []
    for i in range(30):
        score = s.add_event(event(ts=float(i), severity="critical"))
        alert = r.from_score(score)
        if alert:
            alerts.append(alert)
    assert len(alerts) == 1 and alerts[0].kind == "driver_at_risk"
