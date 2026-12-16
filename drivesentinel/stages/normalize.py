"""Stage 1 app: telemetry.raw -> telemetry.clean

    python -m drivesentinel.stages.normalize
"""

from ..config import settings
from ..core import normalize
from .kafka_io import run_stage

T = settings.topics


def handle(topic: str, raw: dict):
    reading = normalize(raw)
    if reading is not None:
        yield T.clean, reading.vehicle_id, reading.to_dict()


if __name__ == "__main__":
    run_stage("normalize", [T.raw], handle)
