"""End to end: simulated fleet -> all four stages, in memory."""

from collections import defaultdict
from statistics import mean

from drivesentinel.core import normalize
from drivesentinel.core.rules import RULES
from drivesentinel.pipeline import Pipeline
from drivesentinel.simulator import Fleet


def run(minutes: float, vehicles: int = 16, seed: int = 7):
    fleet, pipe = Fleet(vehicles, seed=seed, start_ts=0.0), Pipeline()
    rules_seen, alerts = set(), []
    for _ in range(int(minutes * 60 / 0.2)):
        for raw in fleet.step(0.2):
            result = pipe.process(raw)
            rules_seen.update(e.rule for e in result.events)
            alerts += result.alerts
    return fleet, pipe, rules_seen, alerts


def test_risky_personas_score_lower_than_calm_ones():
    fleet, pipe, _, _ = run(minutes=12)
    by_persona = defaultdict(list)
    for s in pipe.leaderboard(fleet.ts):
        by_persona[fleet.persona_of(s.driver_id)].append(s.score)
    calm, aggressive = mean(by_persona["calm"]), mean(by_persona["aggressive"])
    assert calm > 90
    assert aggressive < 70
    assert calm > mean(by_persona["tired"]) > aggressive
    assert calm > mean(by_persona["distracted"]) > aggressive


def test_every_rule_fires_and_alerts_are_raised():
    _, pipe, rules_seen, alerts = run(minutes=12)
    assert rules_seen == set(RULES)
    assert alerts and pipe.counts["dropped"] > 0  # sensor glitches were caught


def test_simulator_is_deterministic():
    a = Fleet(4, seed=3, start_ts=0.0)
    b = Fleet(4, seed=3, start_ts=0.0)
    for _ in range(50):
        assert a.step(0.2) == b.step(0.2)


def test_normalize_drops_bad_readings():
    good = Fleet(1, seed=1, start_ts=0.0).step(0.2)[0]
    good.update(lat=12.97, speed_kmh=30.0, accel_long_g=0.1)
    assert normalize(good) is not None
    assert normalize({**good, "speed_kmh": -12.0}) is None
    assert normalize({**good, "lat": None}) is None
    assert normalize({**good, "accel_long_g": 9.9}) is None
    assert normalize({k: v for k, v in good.items() if k != "ts"}) is None
