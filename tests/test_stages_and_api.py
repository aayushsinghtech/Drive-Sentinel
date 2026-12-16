"""The Kafka stage handlers and the API, tested without a broker."""

import pytest

pytest.importorskip("confluent_kafka")
pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402

from drivesentinel.api.server import app  # noqa: E402
from drivesentinel.config import settings  # noqa: E402
from drivesentinel.simulator import Fleet  # noqa: E402
from drivesentinel.stages import detect, normalize, route, score  # noqa: E402

T = settings.topics


def test_stages_chain_through_the_right_topics():
    fleet = Fleet(6, seed=7, start_ts=0.0)
    seen = {T.clean: 0, T.events: 0, T.scores: 0, T.alerts: 0}
    for _ in range(int(10 * 60 / 0.2)):
        for raw in fleet.step(0.2):
            for topic, key, clean in normalize.handle(T.raw, raw):
                seen[topic] += 1
                assert key == clean["vehicle_id"]
                for _, _, score_msg in score.handle(T.clean, clean):
                    seen[T.scores] += 1
                    list(route.handle(T.scores, score_msg))
                for topic2, _, event in detect.handle(T.clean, clean):
                    seen[topic2] += 1
                    for _, _, score_msg in score.handle(T.events, event):
                        seen[T.scores] += 1
                        for topic3, _, _ in route.handle(T.scores, score_msg):
                            seen[topic3] += 1
                    for topic3, _, _ in route.handle(T.events, event):
                        seen[topic3] += 1
    assert all(count > 0 for count in seen.values()), seen


def test_topics_carry_the_team_prefix():
    assert all(t.startswith(settings.topic_prefix + ".") for t in T.all())


def test_api_health_and_dashboard():
    client = TestClient(app)  # no "with": the Kafka consumer thread doesn't start
    assert client.get("/api/health").json()["mode"] == "live"
    page = client.get("/")
    assert page.status_code == 200 and "DriveSentinel" in page.text
