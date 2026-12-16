"""Stage 3 app: driver.events (+ telemetry.clean) -> driver.scores

Events change the score straight away. Clean telemetry is used as a clock:
every few seconds each driver's score is re-published, so recoveries show
up even when nothing bad is happening.

    python -m drivesentinel.stages.score
"""

from ..config import settings
from ..core import DriverScorer, RiskEvent
from .kafka_io import run_stage

T = settings.topics
REPUBLISH_EVERY_S = 5.0

scorer = DriverScorer()
last_sent: dict[str, float] = {}


def handle(topic: str, value: dict):
    if topic == T.events:
        score = scorer.add_event(RiskEvent.from_dict(value))
        last_sent[score.driver_id] = score.ts
        yield T.scores, score.driver_id, score.to_dict()
        return

    driver_id, ts = value["driver_id"], value["ts"]
    scorer.touch(driver_id, value.get("driver_name", driver_id), value["vehicle_id"])
    if ts - last_sent.get(driver_id, 0.0) >= REPUBLISH_EVERY_S:
        last_sent[driver_id] = ts
        yield T.scores, driver_id, scorer.score(driver_id, ts).to_dict()


if __name__ == "__main__":
    run_stage("score", [T.events, T.clean], handle)
