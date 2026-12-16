"""Stage 2 app: telemetry.clean -> driver.events

    python -m drivesentinel.stages.detect
"""

from ..config import settings
from ..core import RiskDetector, Telemetry
from .kafka_io import run_stage

T = settings.topics
detector = RiskDetector()


def handle(topic: str, value: dict):
    for event in detector.detect(Telemetry.from_dict(value)):
        yield T.events, event.vehicle_id, event.to_dict()


if __name__ == "__main__":
    run_stage("detect", [T.clean], handle)
