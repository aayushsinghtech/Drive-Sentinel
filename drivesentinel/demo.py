"""Run the whole pipeline in your terminal, no Kafka needed.

    python -m drivesentinel.demo                  # live view, 10x real time
    python -m drivesentinel.demo --speed 30       # faster
    python -m drivesentinel.demo --minutes 15 --report   # simulate 15 minutes, print a summary
"""

from __future__ import annotations

import argparse
import sys
import time
from collections import Counter, deque

from rich.console import Console, Group
from rich.live import Live
from rich.panel import Panel
from rich.table import Table
from rich.text import Text

from .pipeline import Pipeline
from .simulator import Fleet

DT = 0.2
SEVERITY_STYLE = {"medium": "yellow", "high": "dark_orange", "critical": "bold red"}
BAND_STYLE = {"safe": "green", "watch": "yellow", "at_risk": "red"}


def score_bar(score: float, width: int = 20) -> Text:
    filled = round(score / 100 * width)
    style = "green" if score >= 85 else "yellow" if score >= 65 else "red"
    return Text("█" * filled, style=style) + Text("░" * (width - filled), style="grey30")


def render(fleet: Fleet, pipe: Pipeline, feed: deque, alerts: deque, sim_s: float):
    board = Table(expand=True, box=None, header_style="bold cyan")
    for col in ("Driver", "Vehicle", "Persona", "Score", "", "Band", "Events"):
        board.add_column(col)
    for s in pipe.leaderboard(fleet.ts):
        board.add_row(s.driver_name, s.vehicle_id, fleet.persona_of(s.driver_id), f"{s.score:5.1f}",
                      score_bar(s.score), Text(s.band.replace("_", " "), style=BAND_STYLE[s.band]),
                      str(s.events_total))

    events = Table(expand=True, box=None, show_header=False)
    for e in feed:
        events.add_row(Text(f"{e.severity:<8}", style=SEVERITY_STYLE[e.severity]), e.vehicle_id, e.message)

    alert_lines = Group(*[Text(f"⚠ {a.title}: {a.detail}", style="bold red") for a in alerts]) if alerts \
        else Text("No alerts yet", style="grey50")

    c = pipe.counts
    stats = Text.assemble(
        ("DriveSentinel ", "bold cyan"), ("· Motion Forge · ", "grey50"),
        f"sim time {int(sim_s // 60):02d}:{int(sim_s % 60):02d}   ",
        f"readings {c['raw']:,}   dropped {c['dropped']}   events {c['events']}   alerts {c['alerts']}",
    )
    return Group(
        Panel(stats, border_style="cyan"),
        Panel(board, title="Driver safety leaderboard", border_style="cyan"),
        Panel(events, title="Live risk events", border_style="magenta"),
        Panel(alert_lines, title="Fleet manager alerts", border_style="red"),
    )


def live(vehicles: int, speed: float, seed: int) -> None:
    fleet, pipe = Fleet(vehicles, seed=seed), Pipeline()
    feed, alerts = deque(maxlen=8), deque(maxlen=4)
    sim_s, frame = 0.0, 0.25
    with Live(render(fleet, pipe, feed, alerts, sim_s), refresh_per_second=4, screen=False) as view:
        try:
            while True:
                for _ in range(max(1, round(speed * frame / DT))):
                    sim_s += DT
                    for raw in fleet.step(DT):
                        result = pipe.process(raw)
                        feed.extendleft(result.events)
                        alerts.extendleft(result.alerts)
                view.update(render(fleet, pipe, feed, alerts, sim_s))
                time.sleep(frame)
        except KeyboardInterrupt:
            pass


def report(vehicles: int, minutes: float, seed: int) -> None:
    fleet, pipe = Fleet(vehicles, seed=seed), Pipeline()
    by_rule, by_severity = Counter(), Counter()
    feed, alerts = deque(maxlen=8), deque(maxlen=4)
    for _ in range(int(minutes * 60 / DT)):
        for raw in fleet.step(DT):
            result = pipe.process(raw)
            feed.extendleft(result.events)
            alerts.extendleft(result.alerts)
            for e in result.events:
                by_rule[e.rule] += 1
                by_severity[e.severity] += 1
    console = Console()
    console.print(render(fleet, pipe, feed, alerts, minutes * 60))
    console.print("Events by rule:", dict(by_rule.most_common()))
    console.print("Events by severity:", dict(by_severity))


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):  # older Windows consoles default to cp1252
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="DriveSentinel in-memory demo")
    parser.add_argument("--vehicles", type=int, default=12)
    parser.add_argument("--speed", type=float, default=10.0, help="simulation speed vs real time")
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--minutes", type=float, default=15.0, help="simulated minutes for --report")
    parser.add_argument("--report", action="store_true", help="run as fast as possible and print a summary")
    args = parser.parse_args()
    if args.report:
        report(args.vehicles, args.minutes, args.seed)
    else:
        live(args.vehicles, args.speed, args.seed)


if __name__ == "__main__":
    main()
