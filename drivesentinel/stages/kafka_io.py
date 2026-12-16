"""Shared Kafka plumbing for the stage apps.

Each stage is a small consume -> transform -> produce loop. The handler gets
(topic, message) and yields (output_topic, key, message) tuples; this module
does the rest: JSON, keys, retries, logging and a clean shutdown.

Messages are keyed by vehicle or driver ID, so every reading for one vehicle
lands on the same partition, in order. That's what lets the stateful stages
(detect, score) scale out by adding partitions and consumers.
"""

from __future__ import annotations

import json
import logging
import signal
from typing import Callable, Iterable

from confluent_kafka import Consumer, KafkaError, Producer

from ..config import settings

Output = tuple[str, str, dict]
Handler = Callable[[str, dict], Iterable[Output]]

log = logging.getLogger("drivesentinel")


def setup_logging() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")


def make_producer(name: str) -> Producer:
    return Producer({**settings.kafka_config(), "client.id": f"{settings.topic_prefix}.{name}",
                     "linger.ms": "20", "acks": "1"})


def make_consumer(group: str, topics: list[str], offset_reset: str = "earliest") -> Consumer:
    consumer = Consumer({
        **settings.kafka_config(),
        "group.id": f"{settings.topic_prefix}.{group}",   # groups carry the team prefix too
        "auto.offset.reset": offset_reset,
        "enable.auto.commit": "true",
    })
    consumer.subscribe(topics)
    return consumer


def produce(producer: Producer, topic: str, key: str, value: dict) -> None:
    while True:
        try:
            producer.produce(topic, key=key.encode(), value=json.dumps(value).encode())
            return
        except BufferError:  # local queue full: let it drain, then retry
            producer.poll(0.5)


def run_stage(name: str, in_topics: list[str], handler: Handler) -> None:
    """Run one pipeline stage until Ctrl+C or SIGTERM."""
    setup_logging()
    consumer = make_consumer(name, in_topics)
    producer = make_producer(name)
    running = True

    def stop(*_):
        nonlocal running
        running = False

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    log.info("stage %s: %s -> running on %s", name, ", ".join(in_topics), settings.bootstrap_servers)

    seen = sent = 0
    try:
        while running:
            msg = consumer.poll(1.0)
            if msg is None:
                continue
            if msg.error():
                if msg.error().code() != KafkaError._PARTITION_EOF:
                    log.warning("stage %s: kafka error: %s", name, msg.error())
                continue
            try:
                value = json.loads(msg.value())
            except ValueError:
                log.warning("stage %s: skipped a message that isn't JSON", name)
                continue
            seen += 1
            for topic, key, out in handler(msg.topic(), value):
                produce(producer, topic, key, out)
                sent += 1
            producer.poll(0)
            if seen % 5000 == 0:
                log.info("stage %s: %d in, %d out", name, seen, sent)
    finally:
        log.info("stage %s: stopping after %d in, %d out", name, seen, sent)
        consumer.close()
        producer.flush(5)
