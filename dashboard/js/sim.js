/* In-browser fleet simulator: a port of drivesentinel/simulator/vehicle.py.
 * Physics runs every animation frame; a telemetry reading is emitted at
 * 10 Hz per vehicle, like a real telematics unit.
 */
(function () {
  const G = 9.81;
  const TURN_RADIUS_M = 20;
  const EMIT_HZ = 10;
  const { cols, rows, blockM } = DS.city;

  // Small seeded random generator, so every page load tells the same story.
  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  class Rng {
    constructor(seed) { this.next = mulberry32(seed); }
    random() { return this.next(); }
    uniform(a, b) { return a + (b - a) * this.next(); }
    int(n) { return Math.floor(this.next() * n); }
    choice(list) { return list[this.int(list.length)]; }
    gauss(mu, sd) {
      const u = 1 - this.next(), v = this.next();
      return mu + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    }
  }

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const neighbours = ([c, r]) =>
    [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]].filter(([x, y]) => x >= 0 && x < cols && y >= 0 && y < rows);
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];

  class Vehicle {
    constructor(index, driverName, personaName, rng) {
      this.vehicleId = `VH-${String(index + 1).padStart(2, '0')}`;
      this.driverId = `DRV-${String(index + 1).padStart(3, '0')}`;
      this.driverName = driverName;
      this.personaName = personaName;
      this.p = DS.personas[personaName];
      this.rng = rng;

      this.a = [rng.int(cols), rng.int(rows)];
      this.b = rng.choice(neighbours(this.a));
      this.next = this.pickNext();
      this.pos = rng.uniform(0, blockM * 0.7);
      this.v = (DS.speedLimit(this.a, this.b) / 3.6) * 0.6;
      this.accel = 0; this.latG = 0; this.laneOffset = 0;
      this.headway = this.p.headwayMean;
      this.driveMin = this.p.startDriveMin + rng.uniform(0, 8);
      this.odometer = rng.uniform(4000, 60000);
      this.phase = rng.uniform(0, Math.PI * 2);
      this.t = 0;
      this.turnTimer = 0; this.turnSign = 0;
      this.hazardTimer = 0; this.hazardDecel = this.p.hazardDecel;
      this.phoneTimer = 0; this.drowsyTimer = 0; this.boostTimer = 0;
      this.emitTimer = rng.uniform(0, 1 / EMIT_HZ);
    }

    pickNext() {
      const options = neighbours(this.b).filter((n) => !same(n, this.a));
      return options.length ? this.rng.choice(options) : this.a;
    }

    upcomingTurn() {
      const d1 = [this.b[0] - this.a[0], this.b[1] - this.a[1]];
      const d2 = [this.next[0] - this.b[0], this.next[1] - this.b[1]];
      return Math.sign(d1[0] * d2[1] - d1[1] * d2[0]);
    }

    /** Scenario buttons on the dashboard call this to act out a behaviour on demand. */
    inject(kind) {
      if (kind === 'brake') { this.hazardTimer = 1.4; this.hazardDecel = 6.6; }
      if (kind === 'phone') this.phoneTimer = 13;
      if (kind === 'drowsy') this.drowsyTimer = 9;
      if (kind === 'speed') this.boostTimer = 14;
    }

    /** Advance by dt seconds. Returns a raw reading when one is due, else null. */
    step(dt, ts) {
      const p = this.p, rng = this.rng;
      this.t += dt;
      const phone = this.phoneTimer > 0;
      const limit = DS.speedLimit(this.a, this.b);
      let cruise = (limit / 3.6) * p.speedFactor * (1 + 0.05 * Math.sin(this.t / 23 + this.phase));
      if (this.boostTimer > 0) { this.boostTimer -= dt; cruise = (limit / 3.6) * 1.42; }
      if (phone) cruise *= 0.85;

      let desired = cruise;
      const toGo = blockM - this.pos;
      const sign = this.upcomingTurn();
      if (sign !== 0) desired = Math.min(cruise, Math.sqrt(p.turnSpeed ** 2 + 2 * p.brakeDecel * Math.max(toGo - 3, 0)));
      if (this.turnTimer > 0) desired = Math.min(desired, p.turnSpeed);

      if (this.hazardTimer <= 0 && rng.random() < p.hazardRate * dt) {
        this.hazardTimer = rng.uniform(0.8, 1.6);
        this.hazardDecel = p.hazardDecel;
      }
      let maxDecel = p.brakeDecel * 1.1;
      if (this.hazardTimer > 0) { this.hazardTimer -= dt; desired = 0; maxDecel = this.hazardDecel; }

      this.accel = clamp((desired - this.v) / 0.5, -maxDecel, p.maxAccel) + rng.gauss(0, 0.12);
      this.v = Math.max(0, this.v + this.accel * dt);
      if (this.v === 0) this.accel = Math.max(this.accel, 0);
      this.pos += this.v * dt;
      this.odometer += (this.v * dt) / 1000;
      this.driveMin += dt / 60;

      if (this.pos >= blockM) {
        this.pos -= blockM;
        if (sign !== 0) {
          this.turnTimer = Math.min(3, ((Math.PI / 2) * TURN_RADIUS_M) / Math.max(this.v, 2));
          this.turnSign = sign;
        }
        this.a = this.b; this.b = this.next; this.next = this.pickNext();
      }

      if (this.turnTimer > 0) { this.turnTimer -= dt; this.latG = (this.turnSign * this.v ** 2) / TURN_RADIUS_M / G; }
      else this.latG = rng.gauss(0, 0.015);

      if (this.phoneTimer <= 0 && rng.random() < p.phoneRate * dt) this.phoneTimer = rng.uniform(4, 15);
      this.phoneTimer = Math.max(0, this.phoneTimer - dt);
      if (this.drowsyTimer <= 0 && rng.random() < p.drowsyRate * dt) this.drowsyTimer = rng.uniform(6, 10);

      if (this.drowsyTimer > 0) {
        this.drowsyTimer -= dt;
        const target = 0.85 * Math.sin((2 * Math.PI * this.t) / 3.2);
        this.laneOffset += (target - this.laneOffset) * Math.min(1, dt * 3);
      } else {
        const sd = phone ? 0.3 : 0.12;
        this.laneOffset += -this.laneOffset * dt * 0.8 + rng.gauss(0, sd) * Math.sqrt(dt);
      }

      const meanGap = p.headwayMean * (phone ? 0.7 : 1);
      this.headway = clamp(this.headway + ((meanGap - this.headway) * dt) / 8 + rng.gauss(0, 0.25) * Math.sqrt(dt), 0.4, 6);

      this.emitTimer -= dt;
      if (this.emitTimer > 0) return null;
      this.emitTimer += 1 / EMIT_HZ;
      return this.reading(ts, limit, phone);
    }

    /** World position in metres, plus heading, for the map. */
    pose() {
      const f = this.pos / blockM;
      const ax = this.a[0] * blockM, ay = this.a[1] * blockM;
      const bx = this.b[0] * blockM, by = this.b[1] * blockM;
      return { x: ax + (bx - ax) * f, y: ay + (by - ay) * f, heading: Math.atan2(bx - ax, by - ay) };
    }

    reading(ts, limit, phone) {
      const { x, y, heading } = this.pose();
      const [lat, lon] = DS.toLatLon(x, y);
      const gear = Math.min(5, 1 + Math.floor(this.v / 5.5));
      const r = {
        vehicle_id: this.vehicleId, driver_id: this.driverId, driver_name: this.driverName,
        ts, lat, lon,
        heading_deg: ((heading * 180) / Math.PI + 360) % 360,
        speed_kmh: this.v * 3.6, speed_limit_kmh: limit,
        accel_long_g: this.accel / G, accel_lat_g: this.latG,
        throttle_pct: clamp((this.accel / this.p.maxAccel) * 100, 0, 100),
        brake_pct: clamp((-this.accel / 6.5) * 100, 0, 100),
        rpm: 850 + (this.v * 3.6 * 95) / gear,
        lane_offset_m: this.laneOffset, headway_s: this.headway,
        phone_in_use: phone, seatbelt: true,
        drive_minutes: this.driveMin, odometer_km: this.odometer,
      };
      if (this.rng.random() < 0.002) { // a faulty sensor reading, for the normalize stage to catch
        const [key, bad] = this.rng.choice([['speed_kmh', -12], ['lat', null], ['accel_long_g', 9.9]]);
        r[key] = bad;
      }
      return r;
    }
  }

  class Fleet {
    constructor(size = 16, seed = 7) {
      this.ts = Date.now() / 1000;
      this.simSeconds = 0;
      this.vehicles = [];
      for (let i = 0; i < size; i++) {
        const [name, persona] = DS.roster[i % DS.roster.length];
        this.vehicles.push(new Vehicle(i, name, persona, new Rng(seed * 1000 + i)));
      }
    }

    /** Advance the whole fleet; returns the readings emitted during this step. */
    step(dt) {
      this.ts += dt;
      this.simSeconds += dt;
      const out = [];
      for (const v of this.vehicles) {
        const r = v.step(dt, this.ts);
        if (r) out.push(r);
      }
      return out;
    }

    byId(id) { return this.vehicles.find((v) => v.vehicleId === id); }
  }

  DS.Fleet = Fleet;
  DS.Rng = Rng;
})();
