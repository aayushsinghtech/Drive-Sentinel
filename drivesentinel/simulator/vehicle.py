"""One simulated vehicle driving around the city grid.

The physics is deliberately simple: speed follows a target with limited
acceleration, drivers brake along a curve before turning, and lateral g
comes from v^2 / r in the corner. The persona decides how hard they push.
"""

from __future__ import annotations

import math
import random

from . import city
from .drivers import Persona

G = 9.81
TURN_RADIUS_M = 20.0
GLITCH_RATE = 0.002  # share of readings with a sensor fault, for the normalize stage to catch


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


class Vehicle:
    def __init__(self, index: int, driver_name: str, persona: Persona, rng: random.Random):
        self.vehicle_id = f"VH-{index + 1:02d}"
        self.driver_id = f"DRV-{index + 1:03d}"
        self.driver_name = driver_name
        self.persona = persona
        self.rng = rng

        self.a = (rng.randrange(city.COLS), rng.randrange(city.ROWS))
        self.b = rng.choice(city.neighbours(self.a))
        self.next = self._pick_next()
        self.pos = rng.uniform(0, city.BLOCK_M * 0.7)
        self.v = city.speed_limit_kmh(self.a, self.b) / 3.6 * 0.6
        self.accel = 0.0
        self.lat_g = 0.0
        self.lane_offset = 0.0
        self.headway = persona.headway_mean
        self.drive_min = persona.start_drive_min + rng.uniform(0, 8)
        self.odometer = rng.uniform(4_000, 60_000)
        self.phase = rng.uniform(0, 2 * math.pi)
        self.t = 0.0

        self.turn_timer = 0.0
        self.turn_sign = 0
        self.hazard_timer = 0.0
        self.phone_timer = 0.0
        self.drowsy_timer = 0.0

    # --- route -----------------------------------------------------------------------------
    def _pick_next(self) -> city.Node:
        options = [n for n in city.neighbours(self.b) if n != self.a]
        return self.rng.choice(options) if options else self.a

    def _turn_sign(self) -> int:
        d1 = (self.b[0] - self.a[0], self.b[1] - self.a[1])
        d2 = (self.next[0] - self.b[0], self.next[1] - self.b[1])
        cross = d1[0] * d2[1] - d1[1] * d2[0]
        return (cross > 0) - (cross < 0)  # +1 left, -1 right, 0 straight

    # --- physics ---------------------------------------------------------------------------
    def step(self, dt: float, ts: float) -> dict:
        p, rng = self.persona, self.rng
        self.t += dt

        phone = self.phone_timer > 0
        limit = city.speed_limit_kmh(self.a, self.b)
        cruise = limit / 3.6 * p.speed_factor * (1 + 0.05 * math.sin(self.t / 23 + self.phase))
        if phone:
            cruise *= 0.85

        desired = cruise
        to_go = city.BLOCK_M - self.pos
        sign = self._turn_sign()
        if sign != 0:  # brake along a curve so we reach turn speed at the corner
            desired = min(cruise, math.sqrt(p.turn_speed ** 2 + 2 * p.brake_decel * max(to_go - 3, 0)))
        if self.turn_timer > 0:  # hold corner speed until the turn is done
            desired = min(desired, p.turn_speed)

        if self.hazard_timer <= 0 and rng.random() < p.hazard_rate * dt:
            self.hazard_timer = rng.uniform(0.8, 1.6)  # something ahead: stop now
        if self.hazard_timer > 0:
            self.hazard_timer -= dt
            desired, max_decel = 0.0, p.hazard_decel
        else:
            max_decel = p.brake_decel * 1.1

        self.accel = _clamp((desired - self.v) / 0.5, -max_decel, p.max_accel) + rng.gauss(0, 0.12)
        self.v = max(0.0, self.v + self.accel * dt)
        if self.v == 0.0:
            self.accel = max(self.accel, 0.0)
        self.pos += self.v * dt
        self.odometer += self.v * dt / 1000
        self.drive_min += dt / 60

        if self.pos >= city.BLOCK_M:  # through the intersection
            self.pos -= city.BLOCK_M
            if sign != 0:
                self.turn_timer = min(3.0, (math.pi / 2 * TURN_RADIUS_M) / max(self.v, 2.0))
                self.turn_sign = sign
            self.a, self.b = self.b, self.next
            self.next = self._pick_next()

        if self.turn_timer > 0:
            self.turn_timer -= dt
            self.lat_g = self.turn_sign * self.v ** 2 / TURN_RADIUS_M / G
        else:
            self.lat_g = rng.gauss(0, 0.015)

        # Phone pick-ups and drowsy spells
        if self.phone_timer <= 0 and rng.random() < p.phone_rate * dt:
            self.phone_timer = rng.uniform(4, 15)
        self.phone_timer = max(0.0, self.phone_timer - dt)
        if self.drowsy_timer <= 0 and rng.random() < p.drowsy_rate * dt:
            self.drowsy_timer = rng.uniform(6, 10)

        if self.drowsy_timer > 0:  # slow, wide drifts across the lane
            self.drowsy_timer -= dt
            target = 0.85 * math.sin(2 * math.pi * self.t / 3.2)
            self.lane_offset += (target - self.lane_offset) * min(1.0, dt * 3)
        else:
            sd = 0.3 if phone else 0.12
            self.lane_offset += -self.lane_offset * dt * 0.8 + rng.gauss(0, sd) * math.sqrt(dt)

        mean_gap = p.headway_mean * (0.7 if phone else 1.0)
        self.headway += (mean_gap - self.headway) * dt / 8 + rng.gauss(0, 0.25) * math.sqrt(dt)
        self.headway = _clamp(self.headway, 0.4, 6.0)

        return self._reading(ts, limit, phone)

    def _reading(self, ts: float, limit: float, phone: bool) -> dict:
        ax, ay = city.node_xy(self.a)
        bx, by = city.node_xy(self.b)
        f = self.pos / city.BLOCK_M
        lat, lon = city.to_latlon(ax + (bx - ax) * f, ay + (by - ay) * f)
        gear = min(5, 1 + int(self.v / 5.5))
        reading = {
            "vehicle_id": self.vehicle_id,
            "driver_id": self.driver_id,
            "driver_name": self.driver_name,
            "ts": round(ts, 2),
            "lat": lat,
            "lon": lon,
            "heading_deg": round(math.degrees(math.atan2(bx - ax, by - ay)) % 360, 1),
            "speed_kmh": round(self.v * 3.6, 2),
            "speed_limit_kmh": limit,
            "accel_long_g": round(self.accel / G, 3),
            "accel_lat_g": round(self.lat_g, 3),
            "throttle_pct": round(_clamp(self.accel / self.persona.max_accel * 100, 0, 100), 1),
            "brake_pct": round(_clamp(-self.accel / 6.5 * 100, 0, 100), 1),
            "rpm": round(850 + self.v * 3.6 * 95 / gear),
            "lane_offset_m": round(self.lane_offset, 3),
            "headway_s": round(self.headway, 2),
            "phone_in_use": phone,
            "seatbelt": True,
            "drive_minutes": round(self.drive_min, 2),
            "odometer_km": round(self.odometer, 3),
        }
        if self.rng.random() < GLITCH_RATE:  # a faulty sensor reading
            key, bad = self.rng.choice([("speed_kmh", -12.0), ("lat", None), ("accel_long_g", 9.9)])
            reading[key] = bad
        return reading
