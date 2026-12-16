/* In-browser pipeline: a port of drivesentinel/core (normalize, rules, scoring, alerts).
 * In live mode these stages run on Kafka instead and this file is not used.
 */
(function () {
  const T = DS.thresholds;
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);

  // Stage 1: normalize
  function normalize(raw) {
    for (const k of ['vehicle_id', 'driver_id', 'ts', 'lat', 'lon', 'speed_kmh', 'speed_limit_kmh', 'accel_long_g', 'accel_lat_g']) {
      if (raw[k] === undefined || raw[k] === null) return null;
    }
    const ranges = { speed_kmh: [0, 250], accel_long_g: [-1.5, 1.5], accel_lat_g: [-1.5, 1.5], lat: [-90, 90], lon: [-180, 180] };
    for (const [k, [lo, hi]] of Object.entries(ranges)) {
      if (!finite(raw[k]) || raw[k] < lo || raw[k] > hi) return null;
    }
    return { ...raw, headway_s: Math.min(Math.max(raw.headway_s ?? 10, 0), 10) };
  }

  // Stage 2: detect risk events
  class RiskDetector {
    constructor() { this.state = new Map(); }

    detect(r) {
      let s = this.state.get(r.vehicle_id);
      if (!s) {
        s = { speedingSince: null, tailgateSince: null, phoneSince: null, phoneEscalated: false, wasOff: false, weaves: [], lastFired: {} };
        this.state.set(r.vehicle_id, s);
      }
      const found = [];
      const add = (rule, severity, message, value, threshold) => found.push({ rule, severity, message, value, threshold });

      if (r.accel_long_g <= T.harshBrakeG) {
        add('harsh_braking', r.accel_long_g <= T.harshBrakeCriticalG ? 'critical' : 'high',
          `Harsh braking at ${Math.abs(r.accel_long_g).toFixed(2)} g`, r.accel_long_g, T.harshBrakeG);
      }
      if (r.accel_long_g >= T.harshAccelG) {
        add('harsh_acceleration', r.accel_long_g >= T.harshAccelHighG ? 'high' : 'medium',
          `Harsh acceleration at ${r.accel_long_g.toFixed(2)} g`, r.accel_long_g, T.harshAccelG);
      }
      const lat = Math.abs(r.accel_lat_g);
      if (lat >= T.cornerG) {
        add('sharp_cornering', lat >= T.cornerHighG ? 'high' : 'medium', `Sharp cornering at ${lat.toFixed(2)} g`, lat, T.cornerG);
      }

      const ratio = r.speed_limit_kmh > 0 ? r.speed_kmh / r.speed_limit_kmh : 0;
      if (ratio > T.speedingRatio) {
        s.speedingSince ??= r.ts;
        if (r.ts - s.speedingSince >= T.speedingHoldS) {
          add('speeding', ratio >= T.speedingCriticalRatio ? 'critical' : 'high',
            `Speeding: ${r.speed_kmh.toFixed(0)} km/h in a ${r.speed_limit_kmh} zone`, r.speed_kmh, r.speed_limit_kmh);
        }
      } else s.speedingSince = null;

      if (r.headway_s < T.tailgateHeadwayS && r.speed_kmh >= T.tailgateMinKmh) {
        s.tailgateSince ??= r.ts;
        if (r.ts - s.tailgateSince >= T.tailgateHoldS) {
          add('tailgating', 'high', `Tailgating: ${r.headway_s.toFixed(1)} s gap at ${r.speed_kmh.toFixed(0)} km/h`, r.headway_s, T.tailgateHeadwayS);
        }
      } else s.tailgateSince = null;

      if (r.phone_in_use && r.speed_kmh >= T.phoneMinKmh) {
        s.phoneSince ??= r.ts;
        const held = r.ts - s.phoneSince;
        if (held >= T.phoneCriticalS && !s.phoneEscalated) {
          s.phoneEscalated = true;
          add('phone_distraction', 'critical', `Phone in use for ${held.toFixed(0)} s while driving`, held, T.phoneCriticalS);
        } else if (held >= T.phoneHoldS) {
          add('phone_distraction', 'high', `Phone in use for ${held.toFixed(0)} s while driving`, held, T.phoneHoldS);
        }
      } else { s.phoneSince = null; s.phoneEscalated = false; }

      const off = Math.abs(r.lane_offset_m) >= T.weaveOffsetM;
      if (off && !s.wasOff) s.weaves.push(r.ts);
      s.wasOff = off;
      while (s.weaves.length && r.ts - s.weaves[0] > T.weaveWindowS) s.weaves.shift();
      const longDrive = r.drive_minutes >= T.longDriveMin;
      if (s.weaves.length >= T.weaveCount) {
        add('fatigue', longDrive ? 'critical' : 'high', `Drowsy driving: ${s.weaves.length} lane drifts in a minute`, s.weaves.length, T.weaveCount);
      } else if (longDrive) {
        add('fatigue', 'medium', `${(r.drive_minutes / 60).toFixed(1)} h without a break`, r.drive_minutes, T.longDriveMin);
      }

      const rank = { medium: 1, high: 2, critical: 3 };
      const events = [];
      for (const f of found) {
        const last = s.lastFired[f.rule];
        // Cooling down, unless things just got worse.
        if (last && r.ts - last.ts < DS.cooldownS[f.rule] && rank[f.severity] <= rank[last.severity]) continue;
        s.lastFired[f.rule] = { ts: r.ts, severity: f.severity };
        events.push({
          event_id: `${r.vehicle_id}-${f.rule}-${Math.floor(r.ts * 10)}`, ts: r.ts,
          vehicle_id: r.vehicle_id, driver_id: r.driver_id, driver_name: r.driver_name,
          ...f, lat: r.lat, lon: r.lon, speed_kmh: r.speed_kmh,
        });
      }
      return events;
    }
  }

  // Stage 3: driver scores
  class DriverScorer {
    constructor() { this.drivers = new Map(); }

    touch(id, name, vehicleId) {
      if (!this.drivers.has(id)) this.drivers.set(id, { name, vehicleId, penalties: [], counts: {} });
    }

    addEvent(e) {
      this.touch(e.driver_id, e.driver_name, e.vehicle_id);
      const d = this.drivers.get(e.driver_id);
      const S = DS.scoring;
      d.penalties.push([e.ts, (S.penalty[e.severity] ?? 2) * (S.weight[e.rule] ?? 1)]);
      d.counts[e.rule] = (d.counts[e.rule] || 0) + 1;
      return this.score(e.driver_id, e.ts);
    }

    score(id, now) {
      const d = this.drivers.get(id);
      const S = DS.scoring;
      d.penalties = d.penalties.filter(([ts]) => now - ts < S.halfLifeS * 8);
      const risk = d.penalties.reduce((sum, [ts, p]) => sum + p * 0.5 ** (Math.max(now - ts, 0) / S.halfLifeS), 0);
      const score = Math.round(1000 * Math.exp(-risk / S.riskScale)) / 10;
      const total = Object.values(d.counts).reduce((a, b) => a + b, 0);
      return { driver_id: id, driver_name: d.name, vehicle_id: d.vehicleId, ts: now, score, band: DS.bandFor(score), events_total: total, events_by_rule: { ...d.counts } };
    }
  }

  // Stage 4: alert routing
  class AlertRouter {
    constructor() { this.last = new Map(); this.band = new Map(); }

    allow(vehicle, reason, ts) {
      const key = `${vehicle}|${reason}`;
      const last = this.last.get(key);
      if (last !== undefined && ts - last < 30) return false;
      this.last.set(key, ts);
      return true;
    }

    fromEvent(e) {
      if (e.severity !== 'critical' || !this.allow(e.vehicle_id, e.rule, e.ts)) return null;
      return {
        alert_id: `alert-${e.event_id}`, ts: e.ts, kind: 'critical_event', severity: 'critical',
        vehicle_id: e.vehicle_id, driver_id: e.driver_id, driver_name: e.driver_name,
        title: `${DS.ruleInfo[e.rule].alert} · ${e.vehicle_id}`, detail: e.message, lat: e.lat, lon: e.lon, rule: e.rule,
      };
    }

    fromScore(s, lat, lon) {
      const prev = this.band.get(s.driver_id);
      this.band.set(s.driver_id, s.band);
      if (s.band !== 'at_risk' || prev === 'at_risk' || !this.allow(s.vehicle_id, 'at_risk', s.ts)) return null;
      return {
        alert_id: `alert-${s.driver_id}-risk-${Math.floor(s.ts)}`, ts: s.ts, kind: 'driver_at_risk', severity: 'high',
        vehicle_id: s.vehicle_id, driver_id: s.driver_id, driver_name: s.driver_name,
        title: `${s.driver_name} is now at risk`, detail: `Safety score fell to ${s.score.toFixed(0)} after ${s.events_total} risk events`, lat, lon,
      };
    }
  }

  // The four stages chained together, with per-topic message counters for the pipeline view.
  class Pipeline {
    constructor() {
      this.detector = new RiskDetector();
      this.scorer = new DriverScorer();
      this.router = new AlertRouter();
      this.counts = { raw: 0, clean: 0, dropped: 0, events: 0, scores: 0, alerts: 0 };
    }

    process(raw) {
      this.counts.raw++;
      const r = normalize(raw);
      if (!r) { this.counts.dropped++; return { telemetry: null, events: [], scores: [], alerts: [] }; }
      this.counts.clean++;
      this.scorer.touch(r.driver_id, r.driver_name, r.vehicle_id);
      const out = { telemetry: r, events: [], scores: [], alerts: [] };
      for (const e of this.detector.detect(r)) {
        const s = this.scorer.addEvent(e);
        out.events.push(e);
        out.scores.push(s);
        for (const a of [this.router.fromEvent(e), this.router.fromScore(s, e.lat, e.lon)]) if (a) out.alerts.push(a);
      }
      this.counts.events += out.events.length;
      this.counts.scores += out.scores.length;
      this.counts.alerts += out.alerts.length;
      return out;
    }

    scoreOf(id, now) { return this.scorer.drivers.has(id) ? this.scorer.score(id, now) : null; }
  }

  DS.Pipeline = Pipeline;
  DS.normalize = normalize;
})();
