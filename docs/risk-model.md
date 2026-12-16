# Risk model

## The seven rules

Thresholds live in [`drivesentinel/core/rules.py`](../drivesentinel/core/rules.py).
1 g = 9.81 m/s².

| Rule | Fires when | Severity | Cooldown |
|---|---|---|---|
| Harsh braking | deceleration of 0.40 g or more | high; critical at 0.55 g | 8 s |
| Harsh acceleration | acceleration of 0.35 g or more | medium; high at 0.50 g | 8 s |
| Sharp cornering | lateral g of 0.40 or more | medium; high at 0.55 g | 8 s |
| Speeding | over 110% of the limit for 3 s | high; critical at 130% | 45 s |
| Tailgating | under a 1.0 s gap at 30 km/h or more, for 2 s | high | 30 s |
| Phone distraction | phone in use while moving, for 3 s | high; critical at 10 s | 30 s |
| Fatigue | 3 lane drifts (0.6 m off centre) within a minute, or 4 h without a break | medium for a long drive; high for drifting; critical for both | 60 s |

A more severe event always gets through a cooldown, so escalation is never hidden.

The g-force thresholds sit in the range commonly used by telematics and
usage-based insurance programmes. They're a starting point to tune against real
data, not a standard.

## The score

Each event costs points: **2** for medium, **4** for high and **8** for critical,
multiplied by a weight for how dangerous the behaviour is:

| Rule | Weight |
|---|---|
| Phone distraction | 1.5 |
| Fatigue | 1.3 |
| Speeding | 1.2 |
| Harsh braking, tailgating | 1.0 |
| Harsh acceleration, sharp cornering | 0.8 |

Penalties fade with a 3-minute half-life, and the score bends them into 0 to 100:

```
risk  = Σ penalty × weight × 0.5 ^ (age / 180 s)
score = 100 × e^(−risk / 100)
```

| Score | Band | Meaning |
|---|---|---|
| 85 to 100 | safe | nothing to do |
| 65 to 84 | watch | worth a look |
| under 65 | at risk | the fleet manager gets an alert |

## The simulated drivers

The simulator acts out four personas. Their habits are in
[`drivesentinel/simulator/drivers.py`](../drivesentinel/simulator/drivers.py).

| Persona | Habits | Typical score after 15 min |
|---|---|---|
| Calm | drives under the limit, brakes early, slow through corners | 95 to 100 |
| Tired | already 3.8 h into a shift; drowsy spells drift across the lane | 65 to 75 |
| Distracted | picks up the phone often, follows a bit close | 55 to 75 |
| Aggressive | 25% over the limit, brakes late, fast corners, tailgates | 35 to 45 |

`tests/test_pipeline.py` checks this ordering on every run, so a change to a
rule that blurs the difference between careful and risky drivers fails CI.
