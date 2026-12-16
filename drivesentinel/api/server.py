"""API gateway: bridges the pipeline's output topics to the dashboard.

A background thread reads telemetry.clean, driver.events, driver.scores and
driver.alerts, keeps the latest state in memory and pushes every message to
connected browsers over a WebSocket. It also serves the dashboard itself.

    uvicorn drivesentinel.api.server:app --port 8000
    open http://localhost:8000
"""

from __future__ import annotations

import asyncio
import json
import logging
import threading
import uuid
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles

from ..config import settings

T = settings.topics
DASHBOARD_DIR = Path(__file__).resolve().parents[2] / "dashboard"
KIND_BY_TOPIC = {T.clean: "telemetry", T.events: "event", T.scores: "score", T.alerts: "alert"}

log = logging.getLogger("drivesentinel.api")
scores: dict[str, dict] = {}
recent_events: deque = deque(maxlen=100)
recent_alerts: deque = deque(maxlen=50)
clients: set[WebSocket] = set()


def consume_forever(loop: asyncio.AbstractEventLoop, queue: asyncio.Queue, stop: threading.Event) -> None:
    from ..stages.kafka_io import make_consumer

    # A unique group per API instance, so every instance sees every message.
    consumer = make_consumer(f"api-{uuid.uuid4().hex[:8]}", list(KIND_BY_TOPIC), offset_reset="latest")
    try:
        while not stop.is_set():
            msg = consumer.poll(0.5)
            if msg is None or msg.error():
                continue
            kind = KIND_BY_TOPIC.get(msg.topic())
            data = json.loads(msg.value())
            if kind == "score":
                scores[data["driver_id"]] = data
            elif kind == "event":
                recent_events.appendleft(data)
            elif kind == "alert":
                recent_alerts.appendleft(data)
            loop.call_soon_threadsafe(queue.put_nowait, json.dumps({"type": kind, "data": data}))
    finally:
        consumer.close()


async def broadcast(queue: asyncio.Queue) -> None:
    while True:
        payload = await queue.get()
        for ws in list(clients):
            try:
                await ws.send_text(payload)
            except Exception:  # browser went away
                clients.discard(ws)


@asynccontextmanager
async def lifespan(app: FastAPI):
    queue: asyncio.Queue = asyncio.Queue(maxsize=10_000)
    stop = threading.Event()
    thread = threading.Thread(target=consume_forever, args=(asyncio.get_running_loop(), queue, stop), daemon=True)
    thread.start()
    task = asyncio.create_task(broadcast(queue))
    yield
    stop.set()
    task.cancel()


app = FastAPI(title="DriveSentinel API", version="0.1.0", lifespan=lifespan)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "mode": "live", "topics": T.all()}


@app.get("/api/drivers")
def drivers() -> list[dict]:
    return sorted(scores.values(), key=lambda s: s["score"])


@app.get("/api/events")
def events() -> list[dict]:
    return list(recent_events)


@app.get("/api/alerts")
def alerts() -> list[dict]:
    return list(recent_alerts)


@app.websocket("/ws")
async def websocket(ws: WebSocket) -> None:
    await ws.accept()
    clients.add(ws)
    await ws.send_text(json.dumps({"type": "snapshot", "data": {"scores": list(scores.values()),
                                                                "alerts": list(recent_alerts)}}))
    try:
        while True:
            await ws.receive_text()  # keep the socket open; the browser never sends anything
    except WebSocketDisconnect:
        clients.discard(ws)


# The dashboard: same files as the GitHub Pages demo, switched to live mode.
app.mount("/", StaticFiles(directory=DASHBOARD_DIR, html=True), name="dashboard")
