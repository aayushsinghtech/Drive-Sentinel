<p align="center">
  <img src="docs/assets/banner.svg" alt="DriveSentinel: real-time driver behavior and safety intelligence" width="100%">
</p>

<p align="center">
  <a href="https://github.com/aayushsinghtech/Drive-Sentinel/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/aayushsinghtech/Drive-Sentinel/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Python 3.11" src="https://img.shields.io/badge/python-3.11-3776AB?logo=python&logoColor=white">
  <img alt="Kafka" src="https://img.shields.io/badge/streaming-Kafka%20%2F%20Condense-231F20?logo=apachekafka&logoColor=white">
  <img alt="FastAPI" src="https://img.shields.io/badge/api-FastAPI-009688?logo=fastapi&logoColor=white">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-22d3ee">
</p>

<p align="center">
  <a href="https://aayushsinghtech.github.io/Drive-Sentinel/dashboard/"><b>Open the live demo</b></a>
  &nbsp;·&nbsp; <a href="#quick-start">Run it locally</a>
  &nbsp;·&nbsp; <a href="docs/architecture.md">Architecture</a>
  &nbsp;·&nbsp; <a href="docs/risk-model.md">Risk model</a>
</p>

---

## The problem

Fleet operators usually learn that a driver is risky **after** something goes
wrong: a crash, a complaint, an insurance claim. The warning signs were in the
vehicle data all along (hard stops, speeding, phone use, drowsy lane drifting),
but nobody was looking at it while it was happening.

## What DriveSentinel does

DriveSentinel watches a fleet's telemetry **as it streams in** and, within moments:

- **detects** seven kinds of risky driving, from harsh braking to drowsy weaving
- **scores** every driver from 0 to 100 on how they're driving *right now*
- **alerts** the fleet manager the moment something critical happens, or a driver slides into the at-risk band

It's built for a **fleet safety manager** at a logistics, ride-hailing or school-bus operator.

<p align="center">
  <a href="https://aayushsinghtech.github.io/Drive-Sentinel/dashboard/"><img src="docs/assets/dashboard.png" alt="DriveSentinel dashboard: live city map, alerts, risk event stream. Click to open the live demo" width="100%"></a>
  <br><sub>Click the screenshot to open the live demo</sub>
</p>

<details>
<summary><b>See the full dashboard</b>: streaming pipeline, driver scores and vehicle inspector</summary>
<br>
<img src="docs/assets/dashboard-full.png" alt="Full DriveSentinel dashboard" width="100%">
</details>

## How it works

<p align="center">
  <img src="docs/assets/architecture.svg" alt="Architecture: fleet telemetry flows through four Condense pipeline stages to a FastAPI gateway, live dashboard and alert webhook" width="100%">
</p>

| Stage | Reads | Writes | What it does |
|---|---|---|---|
| **Simulator** | – | `telemetry.raw` | 16 synthetic vehicles at 10 Hz: GPS, speed, g-forces, lane position, headway, phone use |
| **1 · Normalize** | `telemetry.raw` | `telemetry.clean` | Validates every reading and drops sensor faults (about 0.2% are deliberately corrupted) |
| **2 · Detect risk** | `telemetry.clean` | `driver.events` | Runs 7 stateful rules per vehicle, with hold times and cooldowns |
| **3 · Score drivers** | `driver.events` | `driver.scores` | Turns events into a live 0 to 100 score with a 3-minute half-life |
| **4 · Route alerts** | `driver.events`, `driver.scores` | `driver.alerts` | Raises critical events and at-risk drivers, and calls an optional webhook |
| **API + dashboard** | all outputs | WebSocket | Streams everything to the browser: map, scores, alerts, vehicle inspector |

All topics and consumer groups use the team prefix, for example `motion-forge.driver.events`.
More detail in [docs/architecture.md](docs/architecture.md).

## The seven risk rules

| | Rule | Fires when |
|---|---|---|
| 🛑 | Harsh braking | ≥ 0.40 g deceleration (critical at 0.55 g) |
| 🚀 | Harsh acceleration | ≥ 0.35 g |
| ↪️ | Sharp cornering | ≥ 0.40 g lateral |
| 🏎️ | Speeding | > 110% of the limit for 3 s (critical at 130%) |
| 🚗 | Tailgating | < 1.0 s gap above 30 km/h for 2 s |
| 📱 | Phone distraction | phone in use while moving for 3 s (critical at 10 s) |
| 😴 | Fatigue | 3 lane drifts in a minute, or 4 h without a break |

How the score works and how the thresholds were chosen: [docs/risk-model.md](docs/risk-model.md).

## Quick start

### 1. In your browser, nothing to install

Open the **[live demo](https://aayushsinghtech.github.io/Drive-Sentinel/dashboard/)**, or open
`dashboard/index.html` straight from a clone. The simulator and all four stages
run in the page. Click any vehicle, then use **Act out a scenario** to make it
slam the brakes, take a phone call or doze off, and watch the pipeline react.

### 2. In your terminal, no Kafka needed

```bash
pip install -r requirements.txt
python -m drivesentinel.demo                          # live leaderboard + event feed, 10x speed
python -m drivesentinel.demo --report --minutes 15    # simulate 15 minutes and summarise
```

### 3. The full streaming pipeline (Docker)

```bash
docker compose up --build
# open http://localhost:8000
```

This starts a local Kafka-compatible broker (Redpanda), creates the five topics,
and runs the simulator, the four stage apps and the API as separate services.
The dashboard detects the API and switches to **Live · Kafka pipeline** mode.

To run against Condense or another managed Kafka cluster instead, copy
`.env.example` to `.env`, fill in your broker and credentials, and run each
component on its own. See [docs/condense.md](docs/condense.md).

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `KAFKA_BOOTSTRAP_SERVERS` | `localhost:19092` | broker list |
| `KAFKA_SECURITY_PROTOCOL` | `PLAINTEXT` | `SASL_SSL` for managed clusters |
| `KAFKA_SASL_MECHANISM` / `_USERNAME` / `_PASSWORD` | – | credentials, from your environment only |
| `TOPIC_PREFIX` | `motion-forge` | prefix for every topic and consumer group |
| `SIM_VEHICLES` / `SIM_HZ` / `SIM_SEED` | `12` / `5` / `7` | simulator size, rate and seed |
| `ALERT_WEBHOOK_URL` | – | optional URL that receives every alert as JSON |

## Project structure

```
Drive-Sentinel/
├── drivesentinel/
│   ├── core/            pure pipeline logic, no I/O
│   │   ├── models.py        message shapes for each topic
│   │   ├── normalize.py     stage 1: validate and clean
│   │   ├── rules.py         stage 2: the seven risk rules
│   │   ├── scoring.py       stage 3: live driver score
│   │   └── alerts.py        stage 4: alert routing
│   ├── simulator/       synthetic city, vehicles and driver personas
│   ├── stages/          one small Kafka app per stage
│   ├── api/             FastAPI gateway: Kafka to WebSocket
│   ├── pipeline.py      all four stages chained in memory
│   └── demo.py          terminal demo
├── dashboard/           the web dashboard (plain HTML, CSS and canvas, no build step)
├── tests/               rules, scoring, end-to-end and JS/Python parity tests
├── docs/                architecture, risk model, Condense notes
├── docker-compose.yml   the whole pipeline in one command
└── .github/workflows/   CI (tests on every push)
```

## Tests

```bash
pip install -r requirements-dev.txt
pytest
```

30 tests cover every rule and severity, cooldowns and escalation, score decay
and bands, alert de-duplication, the Kafka stage handlers, the API, and an
end-to-end run that checks calm drivers score well above aggressive ones. A
parity test feeds the same readings to the Python pipeline and to the
dashboard's JavaScript port and requires identical events.

## Tech stack

**Streaming:** Kafka protocol (Condense; Redpanda locally) via `confluent-kafka`
· **Backend:** Python 3.11, FastAPI, WebSockets · **Frontend:** vanilla JS,
HTML canvas, CSS · **Tooling:** pytest, Docker Compose, GitHub Actions, GitHub Pages

## Limitations and next steps

Being honest about what this is:

- **All data is synthetic.** The vehicles, drivers, city and sensor signals come
  from the simulator. No real person's data is used.
- **Signals are simplified.** Real telematics would get headway from radar,
  phone use from the phone or a camera, and lane position from a lane camera.
- **Thresholds are untuned.** They follow common telematics practice, but
  should be calibrated per vehicle type against real labelled trips.
- **State lives in memory.** A production deployment would checkpoint detector
  and score state so it survives restarts.

Next: road-type-aware thresholds, trip-level reports and coaching tips for drivers,
anomaly detection on top of the fixed rules, and persisting history for trend reports.

## About

Built by team **Motion Forge** for **Configure 2026**, an online mobility
hackathon run by Condense (Zeliot) and Bosch Mobility Platforms and Solutions,
in the **Driver Behavior and Safety** track. This project is not affiliated
with or endorsed by those organisations.

This showcase repository was written with help from an AI coding assistant
(Claude Code). Every component was run and tested before being committed.

## License

[MIT](LICENSE)
