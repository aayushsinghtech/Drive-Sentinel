"""Driver personas. Each one is a set of habits the simulator acts out.

All drivers are fictional. No real person's data is used anywhere.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Persona:
    name: str
    speed_factor: float      # cruise speed as a share of the limit
    max_accel: float         # m/s^2 when pulling away
    brake_decel: float       # m/s^2 when slowing for a turn
    turn_speed: float        # m/s through a corner
    hazard_rate: float       # sudden stops per second
    hazard_decel: float      # m/s^2 in a sudden stop
    headway_mean: float      # seconds behind the car ahead
    phone_rate: float        # phone pick-ups per second
    drowsy_rate: float       # drowsy spells per second
    start_drive_min: float   # how long they've already been driving


CALM = Persona("calm", 0.92, 1.6, 1.8, 5.5, 0.004, 3.0, 2.6, 0.0005, 0.0, 40)
AGGRESSIVE = Persona("aggressive", 1.25, 3.25, 3.3, 9.2, 0.01, 6.2, 1.5, 0.002, 0.0, 70)
TIRED = Persona("tired", 0.95, 1.8, 2.2, 6.5, 0.004, 4.0, 2.0, 0.001, 0.012, 228)
DISTRACTED = Persona("distracted", 1.0, 2.2, 2.6, 6.8, 0.005, 4.6, 1.8, 0.012, 0.0, 95)

PERSONAS = {p.name: p for p in (CALM, AGGRESSIVE, TIRED, DISTRACTED)}

# A fixed, fictional roster so every run tells the same story.
ROSTER = [
    ("Aarav Mehta", "calm"), ("Sofia Alvarez", "aggressive"), ("Kenji Tanaka", "tired"),
    ("Priya Nair", "distracted"), ("Liam O'Connor", "calm"), ("Zara Hussain", "calm"),
    ("Mateo Rossi", "aggressive"), ("Ananya Iyer", "calm"), ("Noah Fischer", "distracted"),
    ("Chloe Martin", "calm"), ("Ravi Kapoor", "tired"), ("Emma Larsen", "calm"),
    ("Omar Haddad", "aggressive"), ("Isla Thompson", "calm"), ("Diego Santos", "distracted"),
    ("Mei Lin", "calm"),
]
