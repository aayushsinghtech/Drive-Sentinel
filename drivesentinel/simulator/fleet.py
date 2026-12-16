"""A fleet of simulated vehicles that steps forward in fixed time slices."""

from __future__ import annotations

import random
import time

from .drivers import PERSONAS, ROSTER
from .vehicle import Vehicle


class Fleet:
    def __init__(self, size: int = 12, seed: int = 7, start_ts: float | None = None):
        self.ts = time.time() if start_ts is None else start_ts
        self.vehicles = []
        for i in range(size):
            name, persona = ROSTER[i % len(ROSTER)]
            self.vehicles.append(Vehicle(i, name, PERSONAS[persona], random.Random(seed * 1000 + i)))

    def step(self, dt: float) -> list[dict]:
        """Advance every vehicle by dt seconds and return one raw reading each."""
        self.ts += dt
        return [v.step(dt, self.ts) for v in self.vehicles]

    def persona_of(self, driver_id: str) -> str:
        return next(v.persona.name for v in self.vehicles if v.driver_id == driver_id)
