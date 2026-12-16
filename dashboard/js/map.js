/* Live city map on a <canvas>: night-time streets, glowing vehicles with trails,
 * pulses where risk events happen and a heat layer of risk hotspots.
 * The static city is drawn once to an offscreen canvas and reused every frame.
 */
(function () {
  const { cols, rows, blockM } = DS.city;
  const W_M = (cols - 1) * blockM;
  const H_M = (rows - 1) * blockM;
  const MARGIN_M = 170;

  const ROAD_PX = { 70: 15, 60: 12, 40: 8 };
  const STREET_NAMES = {
    h: { 0: 'Outer Ring Rd', 2: 'Central Ave', 4: 'Lake View Rd', 5: 'Outer Ring Rd' },
    v: { 0: 'Outer Ring Rd', 3: 'Market St', 6: 'Hill Rd', 7: 'Outer Ring Rd' },
  };

  class MapView {
    constructor(canvas, { onSelect } = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.onSelect = onSelect;
      this.pulses = [];
      this.trails = new Map();
      this.hotspots = true;
      this.heat = document.createElement('canvas');
      this.vehicles = [];
      this.hoverId = null;
      this.resize();
      new ResizeObserver(() => this.resize()).observe(canvas);
      canvas.addEventListener('click', (e) => this.handleClick(e));
      canvas.addEventListener('mousemove', (e) => this.handleMove(e));
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.dpr = dpr;
      this.w = rect.width; this.h = rect.height;
      this.canvas.width = rect.width * dpr;
      this.canvas.height = rect.height * dpr;
      const sx = rect.width / (W_M + 2 * MARGIN_M);
      const sy = rect.height / (H_M + 2 * MARGIN_M);
      this.scale = Math.min(sx, sy);
      this.ox = (rect.width - W_M * this.scale) / 2;
      this.oy = (rect.height - H_M * this.scale) / 2;
      const oldHeat = this.heat;
      this.heat = document.createElement('canvas');
      this.heat.width = this.canvas.width; this.heat.height = this.canvas.height;
      if (oldHeat.width) this.heat.getContext('2d').drawImage(oldHeat, 0, 0, this.heat.width, this.heat.height);
      this.trails.clear();
      this.buildStatic();
    }

    toScreen(x, y) { return [this.ox + x * this.scale, this.h - this.oy - y * this.scale]; }

    // ---- static city layer --------------------------------------------------------------------
    buildStatic() {
      const c = document.createElement('canvas');
      c.width = this.canvas.width; c.height = this.canvas.height;
      const g = c.getContext('2d');
      g.scale(this.dpr, this.dpr);

      const bg = g.createRadialGradient(this.w / 2, this.h / 2, 50, this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.75);
      bg.addColorStop(0, '#0a1222'); bg.addColorStop(1, '#04070e');
      g.fillStyle = bg; g.fillRect(0, 0, this.w, this.h);

      g.fillStyle = 'rgba(148, 163, 184, 0.06)'; // dot grid
      for (let x = 8; x < this.w; x += 22) for (let y = 8; y < this.h; y += 22) g.fillRect(x, y, 1, 1);

      const rng = new DS.Rng(42);
      const step = blockM * this.scale;

      // Outskirts: dim blocks and side streets beyond the simulated grid, so the map fills the panel.
      const cMin = Math.floor(-this.ox / step) - 1, cMax = Math.ceil((this.w - this.ox) / step) + 1;
      const rMin = Math.floor(-this.oy / step) - 1, rMax = Math.ceil((this.h - this.oy) / step) + 1;
      g.strokeStyle = '#0c1424'; g.lineWidth = 6;
      for (let c0 = cMin; c0 <= cMax; c0++) {
        const [x] = this.toScreen(c0 * blockM, 0);
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x, this.h); g.stroke();
      }
      for (let r0 = rMin; r0 <= rMax; r0++) {
        const [, y] = this.toScreen(0, r0 * blockM);
        g.beginPath(); g.moveTo(0, y); g.lineTo(this.w, y); g.stroke();
      }
      const blocks = [];
      for (let c0 = cMin; c0 < cMax; c0++) for (let r0 = rMin; r0 < rMax; r0++) {
        const core = c0 >= 0 && c0 < cols - 1 && r0 >= 0 && r0 < rows - 1;
        blocks.push([c0, r0, core]);
      }
      blocks.sort((a, b) => a[2] - b[2]); // outskirts first, then the core city on top

      for (const [c0, r0, core] of blocks) {
        {
          g.globalAlpha = core ? 1 : 0.42;
          const [x0, y1] = this.toScreen(c0 * blockM, r0 * blockM);
          const inset = 10;
          const bx = x0 + inset, by = y1 - step + inset, bw = step - inset * 2, bh = step - inset * 2;
          const park = core && ((c0 === 1 && r0 === 3) || (c0 === 5 && r0 === 1));
          const lake = core && c0 === 4 && r0 === 3;
          g.fillStyle = lake ? '#071a30' : park ? '#0a1f1b' : '#0c1526';
          roundRect(g, bx, by, bw, bh, 6); g.fill();
          g.strokeStyle = lake ? 'rgba(56,189,248,0.25)' : park ? 'rgba(52,211,153,0.15)' : 'rgba(148,163,184,0.07)';
          g.lineWidth = 1; g.stroke();
          if (lake) {
            g.fillStyle = 'rgba(56,189,248,0.08)';
            g.beginPath(); g.ellipse(bx + bw / 2, by + bh / 2, bw * 0.34, bh * 0.28, 0.3, 0, Math.PI * 2); g.fill();
            continue;
          }
          if (park) {
            for (let i = 0; i < 18; i++) {
              g.fillStyle = `rgba(52,211,153,${0.08 + rng.random() * 0.1})`;
              g.beginPath(); g.arc(bx + 8 + rng.random() * (bw - 16), by + 8 + rng.random() * (bh - 16), 2 + rng.random() * 4, 0, Math.PI * 2); g.fill();
            }
            continue;
          }
          // Buildings: a loose grid of lit rooftops.
          const n = 3;
          const cw = (bw - 8) / n, ch = (bh - 8) / n;
          for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
              if (rng.random() < 0.18) continue;
              const w = cw * (0.55 + rng.random() * 0.35), h = ch * (0.55 + rng.random() * 0.35);
              const x = bx + 4 + i * cw + (cw - w) / 2, y = by + 4 + j * ch + (ch - h) / 2;
              const hue = rng.random() < 0.15 ? '139,92,246' : '96,165,250';
              g.fillStyle = `rgba(${hue},${0.05 + rng.random() * 0.09})`;
              roundRect(g, x, y, w, h, 2); g.fill();
              if (rng.random() < 0.35) { // a few lit windows
                g.fillStyle = `rgba(253,224,71,${0.15 + rng.random() * 0.25})`;
                g.fillRect(x + w * rng.random() * 0.7, y + h * rng.random() * 0.7, 2, 2);
              }
            }
          }
        }
      }
      g.globalAlpha = 1;

      // Fade the outskirts into the dark.
      g.save();
      g.translate(this.w / 2, this.h / 2); g.scale(this.w / this.h, 1);
      const vig = g.createRadialGradient(0, 0, this.h * 0.42, 0, 0, this.h * 0.78);
      vig.addColorStop(0, 'rgba(4,7,14,0)'); vig.addColorStop(1, 'rgba(4,7,14,0.92)');
      g.fillStyle = vig; g.fillRect(-this.h, -this.h, this.h * 2, this.h * 2);
      g.restore();

      // Roads: dark asphalt, soft edge glow, centre lines on the bigger roads.
      const edges = [];
      for (let c0 = 0; c0 < cols; c0++) for (let r0 = 0; r0 < rows; r0++) {
        if (c0 + 1 < cols) edges.push([[c0, r0], [c0 + 1, r0]]);
        if (r0 + 1 < rows) edges.push([[c0, r0], [c0, r0 + 1]]);
      }
      for (const pass of ['glow', 'base', 'centre']) {
        for (const [a, b] of edges) {
          const limit = DS.speedLimit(a, b);
          const [x1, y1] = this.toScreen(a[0] * blockM, a[1] * blockM);
          const [x2, y2] = this.toScreen(b[0] * blockM, b[1] * blockM);
          const width = ROAD_PX[limit];
          g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2);
          g.lineCap = 'round';
          if (pass === 'glow') { g.strokeStyle = limit >= 60 ? 'rgba(34,211,238,0.07)' : 'rgba(148,163,184,0.04)'; g.lineWidth = width + 8; }
          if (pass === 'base') { g.strokeStyle = limit === 70 ? '#17223a' : limit === 60 ? '#141e33' : '#111a2c'; g.lineWidth = width; }
          if (pass === 'centre') {
            g.setLineDash(limit >= 60 ? [10, 8] : [4, 10]);
            g.strokeStyle = limit === 70 ? 'rgba(250,204,21,0.35)' : limit === 60 ? 'rgba(250,204,21,0.22)' : 'rgba(226,232,240,0.12)';
            g.lineWidth = 1;
          }
          g.stroke(); g.setLineDash([]);
        }
      }

      // Street names and speed-limit signs.
      g.font = '500 10px "JetBrains Mono", ui-monospace, monospace';
      g.fillStyle = 'rgba(148,163,184,0.45)';
      for (const [r0, name] of Object.entries(STREET_NAMES.h)) {
        const [x, y] = this.toScreen(blockM * 1.5, Number(r0) * blockM);
        g.fillText(name.toUpperCase(), x - 30, y - ROAD_PX[DS.speedLimit([1, +r0], [2, +r0])] / 2 - 5);
      }
      for (const [c0, name] of Object.entries(STREET_NAMES.v)) {
        if (c0 === '0' || c0 === '7') continue;
        const [x, y] = this.toScreen(Number(c0) * blockM, blockM * 4.5);
        g.save(); g.translate(x + 10, y); g.rotate(-Math.PI / 2); g.fillText(name.toUpperCase(), -30, 0); g.restore();
      }
      for (const [x, y, limit] of [[blockM * 0.5, 0, 70], [blockM * 3, blockM * 1.5, 60], [blockM * 5.5, blockM * 2, 60], [blockM * 2, blockM * 3.5, 40], [blockM * 6.5, blockM * 4, 40]]) {
        const [sx, sy] = this.toScreen(x, y);
        sign(g, sx + 16, sy - 16, limit);
      }
      this.staticLayer = c;
    }

    // ---- interaction ----------------------------------------------------------------------------
    pick(e) {
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      let best = null, bestD = 18;
      for (const v of this.vehicles) {
        const d = Math.hypot(v.sx - mx, v.sy - my);
        if (d < bestD) { best = v; bestD = d; }
      }
      return best;
    }
    handleClick(e) { const v = this.pick(e); if (v && this.onSelect) this.onSelect(v.id); }
    handleMove(e) { const v = this.pick(e); this.hoverId = v ? v.id : null; this.canvas.style.cursor = v ? 'pointer' : 'default'; }

    // ---- dynamic layer --------------------------------------------------------------------------
    addEvent(ev, x, y) {
      const color = DS.colors[ev.severity];
      const [sx, sy] = this.toScreen(x, y);
      this.pulses.push({ sx, sy, color, t0: performance.now(), severity: ev.severity, label: ev.severity === 'critical' ? DS.ruleInfo[ev.rule].label.toUpperCase() : null });
      if (this.pulses.length > 60) this.pulses.shift();
      // Heat: add a soft blob where the event happened.
      const h = this.heat.getContext('2d');
      const r = (ev.severity === 'critical' ? 40 : ev.severity === 'high' ? 32 : 26) * this.dpr;
      const grad = h.createRadialGradient(sx * this.dpr, sy * this.dpr, 0, sx * this.dpr, sy * this.dpr, r);
      const rgb = ev.severity === 'medium' ? '251,191,36' : '244,63,94';
      grad.addColorStop(0, `rgba(${rgb},0.13)`); grad.addColorStop(1, `rgba(${rgb},0)`);
      h.globalCompositeOperation = 'lighter';
      h.fillStyle = grad; h.fillRect(sx * this.dpr - r, sy * this.dpr - r, r * 2, r * 2);
    }

    clearHeat() { this.heat.getContext('2d').clearRect(0, 0, this.heat.width, this.heat.height); }

    render(vehicles, selectedId, now) {
      const g = this.ctx;
      if (!this.staticLayer) return;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(this.staticLayer, 0, 0);
      if (this.hotspots) { g.globalAlpha = 0.9; g.drawImage(this.heat, 0, 0); g.globalAlpha = 1; }
      g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      // Screen positions: drive on the left, so shift each car left of its direction of travel.
      this.vehicles = vehicles.map((v) => {
        let [sx, sy] = this.toScreen(v.x, v.y);
        const ang = v.heading; // 0 = north, clockwise
        const dx = Math.sin(ang), dy = -Math.cos(ang); // screen direction of travel
        const off = 4.5 + v.laneOffset * 3;
        sx += dy * off; sy += -dx * off; // left-hand normal
        return { ...v, sx, sy, dx, dy };
      });

      // Trails
      for (const v of this.vehicles) {
        let trail = this.trails.get(v.id);
        if (!trail) { trail = []; this.trails.set(v.id, trail); }
        const last = trail[trail.length - 1];
        if (!last || Math.hypot(last[0] - v.sx, last[1] - v.sy) > 3) trail.push([v.sx, v.sy]);
        if (last && Math.hypot(last[0] - v.sx, last[1] - v.sy) > 60) trail.length = 0; // teleport (live mode reconnect)
        if (trail.length > 28) trail.shift();
        const color = DS.colors[v.band];
        for (let i = 1; i < trail.length; i++) {
          g.strokeStyle = hexA(color, (i / trail.length) * 0.5);
          g.lineWidth = 1 + (i / trail.length) * 2;
          g.beginPath(); g.moveTo(trail[i - 1][0], trail[i - 1][1]); g.lineTo(trail[i][0], trail[i][1]); g.stroke();
        }
      }

      // Event pulses
      this.pulses = this.pulses.filter((p) => now - p.t0 < 2200);
      for (const p of this.pulses) {
        const t = (now - p.t0) / 2200;
        const rings = p.severity === 'critical' ? 2 : 1;
        for (let k = 0; k < rings; k++) {
          const tt = Math.min(1, t * 1.4 - k * 0.25);
          if (tt <= 0) continue;
          g.strokeStyle = hexA(p.color, (1 - tt) * 0.9);
          g.lineWidth = 2;
          g.beginPath(); g.arc(p.sx, p.sy, 6 + tt * (p.severity === 'critical' ? 46 : 30), 0, Math.PI * 2); g.stroke();
        }
        if (p.label) {
          g.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
          const w = g.measureText(p.label).width + 12;
          const y = p.sy - 22 - t * 24;
          g.globalAlpha = Math.min(1, (1 - t) * 1.6);
          g.fillStyle = 'rgba(15,5,10,0.85)'; roundRect(g, p.sx - w / 2, y - 12, w, 17, 4); g.fill();
          g.strokeStyle = p.color; g.lineWidth = 1; g.stroke();
          g.fillStyle = p.color; g.fillText(p.label, p.sx - w / 2 + 6, y);
          g.globalAlpha = 1;
        }
      }

      // Vehicles
      for (const v of this.vehicles) {
        const color = DS.colors[v.band];
        const angle = Math.atan2(v.dy, v.dx);
        g.save(); g.translate(v.sx, v.sy); g.rotate(angle);
        const beam = g.createLinearGradient(6, 0, 34, 0); // headlights
        beam.addColorStop(0, 'rgba(226,232,240,0.22)'); beam.addColorStop(1, 'rgba(226,232,240,0)');
        g.fillStyle = beam; g.beginPath(); g.moveTo(6, -2); g.lineTo(34, -9); g.lineTo(34, 9); g.lineTo(6, 2); g.closePath(); g.fill();
        g.shadowColor = color; g.shadowBlur = v.alerting ? 22 : 12;
        g.fillStyle = color; roundRect(g, -7, -3.5, 14, 7, 2.5); g.fill();
        g.shadowBlur = 0;
        g.fillStyle = 'rgba(4,7,14,0.55)'; roundRect(g, 1.5, -2.5, 3.5, 5, 1); g.fill(); // windscreen
        g.restore();

        if (v.alerting) { // pulsing halo while something is going wrong
          const k = (Math.sin(now / 140) + 1) / 2;
          g.strokeStyle = hexA(DS.colors.critical, 0.35 + k * 0.4); g.lineWidth = 1.5;
          g.beginPath(); g.arc(v.sx, v.sy, 13 + k * 3, 0, Math.PI * 2); g.stroke();
        }
        if (v.phone) { // violet blink for phone use
          g.fillStyle = hexA(DS.colors.violet, 0.5 + 0.5 * Math.sin(now / 120));
          g.beginPath(); g.arc(v.sx + 9, v.sy - 9, 3, 0, Math.PI * 2); g.fill();
        }
      }

      // Selected or hovered vehicle: rotating ring and a name tag
      for (const v of this.vehicles) {
        const selected = v.id === selectedId;
        if (!selected && v.id !== this.hoverId) continue;
        g.save(); g.translate(v.sx, v.sy); g.rotate(now / 900);
        g.setLineDash([4, 4]); g.strokeStyle = selected ? DS.colors.cyan : 'rgba(226,232,240,0.6)'; g.lineWidth = 1.5;
        g.beginPath(); g.arc(0, 0, 17, 0, Math.PI * 2); g.stroke();
        g.restore(); g.setLineDash([]);
        const text = `${v.id} · ${v.name}`;
        const sub = `${Math.round(v.speed)} km/h · score ${Math.round(v.score)}`;
        g.font = '600 11px Inter, system-ui, sans-serif';
        const w = Math.max(g.measureText(text).width, 110) + 18;
        let tx = v.sx + 22, ty = v.sy - 44;
        if (tx + w > this.w - 6) tx = v.sx - 22 - w;
        if (ty < 6) ty = v.sy + 22;
        g.fillStyle = 'rgba(8,13,26,0.9)'; roundRect(g, tx, ty, w, 36, 7); g.fill();
        g.strokeStyle = selected ? 'rgba(34,211,238,0.6)' : 'rgba(148,163,184,0.3)'; g.lineWidth = 1; g.stroke();
        g.fillStyle = '#e2e8f0'; g.fillText(text, tx + 9, ty + 15);
        g.font = '500 10px "JetBrains Mono", ui-monospace, monospace';
        g.fillStyle = DS.colors[v.band]; g.fillText(sub, tx + 9, ty + 29);
      }
    }
  }

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }

  function sign(g, x, y, limit) {
    g.fillStyle = '#f8fafc'; g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#ef4444'; g.lineWidth = 2.2; g.beginPath(); g.arc(x, y, 8, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#0f172a'; g.font = '700 8px Inter, system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText(String(limit), x, y + 3); g.textAlign = 'left';
  }

  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
  }

  DS.MapView = MapView;
  DS.hexA = hexA;
  DS.roundRect = roundRect;
})();
