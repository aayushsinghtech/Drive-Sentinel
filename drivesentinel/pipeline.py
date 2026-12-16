"""The four pipeline stages chained together in memory.

This is the same logic the Kafka stage apps run (drivesentinel/stages), wired
with function calls instead of topics. It powers the terminal demo and the
end-to-end test, so the project can be tried without a broker.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .core import Alert, AlertRouter, DriverScore, DriverScorer, RiskDetector, RiskEvent, Telemetry, normalize


@dataclass
class StepResult:
    telemetry: Telemetry | None
    events: list[RiskEvent] = field(default_factory=list)
    scores: list[DriverScore] = field(default_factory=list)
    alerts: list[Alert] = field(default_factory=list)


class Pipeline:
    def __init__(self):
        self.detector = RiskDetector()
        self.scorer = DriverScorer()
        self.router = AlertRouter()
        self.counts = {"raw": 0, "clean": 0, "dropped": 0, "events": 0, "alerts": 0}

    def process(self, raw: dict) -> StepResult:
        self.counts["raw"] += 1
        reading = normalize(raw)                                   # stage 1
        if reading is None:
            self.counts["dropped"] += 1
            return StepResult(None)
        self.counts["clean"] += 1
        self.scorer.touch(reading.driver_id, reading.driver_name, reading.vehicle_id)

        result = StepResult(reading)
        for event in self.detector.detect(reading):               # stage 2
            score = self.scorer.add_event(event)                  # stage 3
            result.events.append(event)
            result.scores.append(score)
            for alert in (self.router.from_event(event),          # stage 4
                          self.router.from_score(score, event.lat, event.lon)):
                if alert:
                    result.alerts.append(alert)
        self.counts["events"] += len(result.events)
        self.counts["alerts"] += len(result.alerts)
        return result

    def leaderboard(self, now: float) -> list[DriverScore]:
        scores = [self.scorer.score(d, now) for d in self.scorer.drivers()]
        return sorted(scores, key=lambda s: s.score, reverse=True)
