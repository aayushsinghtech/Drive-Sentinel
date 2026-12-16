"""Stage 4 app: driver.events + driver.scores -> driver.alerts (+ optional webhook)

Set ALERT_WEBHOOK_URL to also POST each alert as JSON, for example to a
Slack or Teams incoming webhook in a test workspace.

    python -m drivesentinel.stages.route
"""

import json
import logging
import urllib.request

from ..config import settings
from ..core import AlertRouter, DriverScore, RiskEvent
from .kafka_io import run_stage

T = settings.topics
log = logging.getLogger("drivesentinel")
router = AlertRouter()
last_seen: dict[str, tuple[float, float]] = {}  # driver_id -> (lat, lon)


def notify(alert: dict) -> None:
    if not settings.alert_webhook_url:
        return
    req = urllib.request.Request(settings.alert_webhook_url, data=json.dumps(alert).encode(),
                                 headers={"Content-Type": "application/json"}, method="POST")
    try:
        urllib.request.urlopen(req, timeout=3).close()
    except OSError as err:  # never let a webhook outage stop the stream
        log.warning("webhook failed: %s", err)


def handle(topic: str, value: dict):
    if topic == T.events:
        event = RiskEvent.from_dict(value)
        last_seen[event.driver_id] = (event.lat, event.lon)
        alert = router.from_event(event)
    else:
        score = DriverScore(**value)
        alert = router.from_score(score, *last_seen.get(score.driver_id, (0.0, 0.0)))
    if alert:
        notify(alert.to_dict())
        yield T.alerts, alert.vehicle_id, alert.to_dict()


if __name__ == "__main__":
    run_stage("route", [T.events, T.scores], handle)
