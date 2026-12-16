# Architecture

DriveSentinel is a streaming pipeline: telemetry goes in one end, and risk
events, live driver scores and alerts come out the other. Each stage is a
small program that reads one Kafka topic and writes the next.

![Architecture](assets/architecture.svg)

## Topics

Every Kafka resource carries the team prefix (`TOPIC_PREFIX`, default
`motion-forge`), as the hackathon's shared-cluster ACLs required.

| Topic | Key | Written by | Read by | Message |
|---|---|---|---|---|
| `motion-forge.telemetry.raw` | vehicle_id | simulator | normalize | raw reading, may be faulty |
| `motion-forge.telemetry.clean` | vehicle_id | normalize | detect, score, api | `Telemetry` |
| `motion-forge.driver.events` | vehicle_id | detect | score, route, api | `RiskEvent` |
| `motion-forge.driver.scores` | driver_id | score | route, api | `DriverScore` |
| `motion-forge.driver.alerts` | vehicle_id | route | api, webhook | `Alert` |

Message shapes live in [`drivesentinel/core/models.py`](../drivesentinel/core/models.py).

## One reading, end to end

```json
{
  "vehicle_id": "VH-02", "driver_id": "DRV-002", "driver_name": "Sofia Alvarez",
  "ts": 1764412800.2, "lat": 12.968, "lon": 77.593, "heading_deg": 90.0,
  "speed_kmh": 47.6, "speed_limit_kmh": 40, "accel_long_g": -0.63, "accel_lat_g": 0.01,
  "throttle_pct": 0, "brake_pct": 95.1, "rpm": 1980, "lane_offset_m": 0.05,
  "headway_s": 0.9, "phone_in_use": false, "seatbelt": true,
  "drive_minutes": 74.2, "odometer_km": 31877.4
}
```

1. **Normalize** checks the ranges and passes it on to `telemetry.clean`.
2. **Detect** sees `accel_long_g <= -0.55` and emits a `harsh_braking` event with severity `critical`.
3. **Score** turns that into an 8-point penalty and publishes Sofia's new score.
4. **Route** sees a critical event and publishes an alert (and calls the webhook, if set).
5. **API** pushes all of it to the dashboard over a WebSocket. A red pulse appears on the map, the alert toast slides in, and Sofia's row drops down the score list.

## Design choices

**Pure logic, thin Kafka shell.** Everything that matters (validation, rules,
scoring, routing) lives in `drivesentinel/core` with no I/O at all. The Kafka
apps in `drivesentinel/stages` are each about 20 lines that call into it. That
makes the logic easy to unit test and lets the same code run in memory
(`python -m drivesentinel.demo`) or on a cluster.

**Keyed by vehicle.** Detection keeps state per vehicle (how long they've been
speeding, recent lane drifts, cooldowns). Keying messages by `vehicle_id`
sends a vehicle's readings to the same partition in order, so each consumer
instance owns a fixed set of vehicles and the stage scales out by adding
partitions.

**Debounce, then cool down.** Speeding, tailgating and phone use only count
once they've lasted a few seconds, so a single noisy reading doesn't raise an
event. After an event fires, the same rule stays quiet for that vehicle for a
while, unless the situation gets worse (a 3-second phone glance escalates to
critical at 10 seconds).

**A score that forgets.** Penalties fade with a 3-minute half-life. The score
tells a fleet manager how someone is driving *right now*, and a driver who
calms down can see it recover. See [risk-model.md](risk-model.md).

**Built for a shared cluster.** The librdkafka clients reconnect with backoff,
producers retry when their local queue is full, and stages shut down cleanly on
SIGTERM. A webhook outage is logged and never stops the stream.

**One dashboard, two data sources.** When the dashboard is served by the API
it switches to live mode and reads the WebSocket. Opened anywhere else
(GitHub Pages, or straight from disk) it runs a JavaScript port of the
simulator and the four stages in the browser. A test feeds identical readings
to both versions and checks they produce the same events
([`tests/test_js_parity.py`](../tests/test_js_parity.py)).
