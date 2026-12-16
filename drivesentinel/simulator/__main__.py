"""Stream synthetic fleet telemetry into Kafka (or print it).

    python -m drivesentinel.simulator                 # to Kafka: <prefix>.telemetry.raw
    python -m drivesentinel.simulator --stdout        # JSON lines to the terminal
"""

from __future__ import annotations

import argparse
import json
import time

from ..config import settings
from .fleet import Fleet


def main() -> None:
    parser = argparse.ArgumentParser(description="DriveSentinel fleet simulator")
    parser.add_argument("--vehicles", type=int, default=settings.sim_vehicles)
    parser.add_argument("--hz", type=float, default=settings.sim_hz, help="readings per vehicle per second")
    parser.add_argument("--seed", type=int, default=settings.sim_seed)
    parser.add_argument("--stdout", action="store_true", help="print JSON lines instead of sending to Kafka")
    args = parser.parse_args()

    fleet = Fleet(args.vehicles, seed=args.seed)
    dt = 1.0 / args.hz
    producer = None
    if not args.stdout:
        from ..stages.kafka_io import make_producer, produce, setup_logging
        setup_logging()
        producer = make_producer("simulator")
        print(f"Streaming {args.vehicles} vehicles at {args.hz:g} Hz to {settings.topics.raw}")

    sent, next_tick = 0, time.monotonic()
    try:
        while True:
            for reading in fleet.step(dt):
                if producer is None:
                    print(json.dumps(reading))
                else:
                    produce(producer, settings.topics.raw, reading["vehicle_id"], reading)
            sent += len(fleet.vehicles)
            if producer is not None:
                producer.poll(0)
                if sent % (len(fleet.vehicles) * 100) == 0:
                    print(f"  {sent:,} readings sent")
            next_tick += dt
            time.sleep(max(0.0, next_tick - time.monotonic()))
    except KeyboardInterrupt:
        pass
    finally:
        if producer is not None:
            producer.flush(5)


if __name__ == "__main__":
    main()
