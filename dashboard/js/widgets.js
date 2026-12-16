/* Small canvas instruments: speedometer, g-force circle, strip chart, score ring, sparkline. */
(function () {
  const hexA = (...a) => DS.hexA(...a);

  function setup(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, rect.width), h = Math.max(1, rect.height);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    return { g, w, h };
  }

  /** Speedometer with a red tick at the current speed limit. */
  function gauge(canvas, speed, limit, max = 120) {
    const { g, w, h } = setup(canvas);
    const cx = w / 2, cy = h * 0.58, r = Math.min(w, h * 1.3) * 0.4;
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
    const at = (v) => a0 + (a1 - a0) * Math.min(1, Math.max(0, v / max));

    g.lineCap = 'round';
    g.strokeStyle = 'rgba(148,163,184,0.12)'; g.lineWidth = 10;
    g.beginPath(); g.arc(cx, cy, r, a0, a1); g.stroke();

    const over = speed > limit * 1.1;
    const grad = g.createLinearGradient(cx - r, cy, cx + r, cy);
    grad.addColorStop(0, '#22d3ee'); grad.addColorStop(1, over ? '#f43f5e' : '#a78bfa');
    g.strokeStyle = grad; g.lineWidth = 10;
    g.shadowColor = over ? '#f43f5e' : '#22d3ee'; g.shadowBlur = 14;
    g.beginPath(); g.arc(cx, cy, r, a0, at(speed)); g.stroke();
    g.shadowBlur = 0;

    g.fillStyle = 'rgba(148,163,184,0.55)'; g.font = '500 9px "JetBrains Mono", monospace'; g.textAlign = 'center';
    for (let v = 0; v <= max; v += 20) {
      const a = at(v);
      g.fillText(String(v), cx + Math.cos(a) * (r - 20), cy + Math.sin(a) * (r - 20) + 3);
    }
    const la = at(limit); // speed limit tick
    g.strokeStyle = '#f43f5e'; g.lineWidth = 3; g.lineCap = 'butt';
    g.beginPath(); g.moveTo(cx + Math.cos(la) * (r - 8), cy + Math.sin(la) * (r - 8)); g.lineTo(cx + Math.cos(la) * (r + 9), cy + Math.sin(la) * (r + 9)); g.stroke();

    g.fillStyle = over ? '#fb7185' : '#f1f5f9'; g.font = '600 30px Inter, system-ui, sans-serif';
    g.fillText(String(Math.round(speed)), cx, cy + 8);
    g.fillStyle = 'rgba(148,163,184,0.8)'; g.font = '500 10px "JetBrains Mono", monospace';
    g.fillText(`KM/H · LIMIT ${limit}`, cx, cy + 26);
    g.textAlign = 'left';
  }

  /** G-force "friction circle": lateral g on x, longitudinal g on y, with a fading trail. */
  function gforce(canvas, history) {
    const { g, w, h } = setup(canvas);
    const cx = w / 2, cy = h / 2 + 4, R = Math.min(w, h) * 0.4, max = 0.7;
    for (const ring of [0.2, 0.4, 0.6]) {
      g.strokeStyle = ring === 0.4 ? 'rgba(244,63,94,0.45)' : 'rgba(148,163,184,0.14)';
      g.setLineDash(ring === 0.4 ? [4, 4] : []); g.lineWidth = 1;
      g.beginPath(); g.arc(cx, cy, (ring / max) * R, 0, Math.PI * 2); g.stroke();
    }
    g.setLineDash([]);
    g.strokeStyle = 'rgba(148,163,184,0.12)';
    g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
    g.fillStyle = 'rgba(148,163,184,0.6)'; g.font = '500 9px "JetBrains Mono", monospace'; g.textAlign = 'center';
    g.fillText('ACCEL', cx, cy - R - 6); g.fillText('BRAKE', cx, cy + R + 13);
    g.textAlign = 'left'; g.fillText('L', cx - R - 10, cy + 3); g.fillText('R', cx + R + 4, cy + 3);
    g.fillStyle = 'rgba(244,63,94,0.7)'; g.fillText('0.4g', cx + (0.4 / max) * R * 0.72 + 2, cy - (0.4 / max) * R * 0.72 - 2);

    const pt = (s) => [cx - (s.lat / max) * R, cy - (s.long / max) * R];
    history.forEach((s, i) => {
      const [x, y] = pt(s);
      g.fillStyle = hexA('#22d3ee', (i / history.length) * 0.5);
      g.beginPath(); g.arc(x, y, 1.6, 0, Math.PI * 2); g.fill();
    });
    const cur = history[history.length - 1];
    if (cur) {
      const [x, y] = pt(cur);
      const hot = Math.hypot(cur.lat, cur.long) >= 0.4;
      g.shadowColor = hot ? '#f43f5e' : '#22d3ee'; g.shadowBlur = 16;
      g.fillStyle = hot ? '#f43f5e' : '#67e8f9';
      g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
      g.fillStyle = '#e2e8f0'; g.font = '600 11px "JetBrains Mono", monospace'; g.textAlign = 'right';
      g.fillText(`${Math.hypot(cur.lat, cur.long).toFixed(2)} g`, w - 6, 14); g.textAlign = 'left';
    }
  }

  /** Strip chart of several series sharing a time axis. */
  function chart(canvas, series) {
    const { g, w, h } = setup(canvas);
    const pad = { l: 6, r: 6, t: 8, b: 8 };
    g.strokeStyle = 'rgba(148,163,184,0.08)'; g.lineWidth = 1;
    for (let i = 1; i < 4; i++) { const y = pad.t + ((h - pad.t - pad.b) * i) / 4; g.beginPath(); g.moveTo(pad.l, y); g.lineTo(w - pad.r, y); g.stroke(); }
    for (const s of series) {
      const n = s.values.length;
      if (n < 2) continue;
      const X = (i) => pad.l + ((w - pad.l - pad.r) * i) / (s.capacity - 1);
      const Y = (v) => h - pad.b - ((Math.min(s.max, Math.max(s.min, v)) - s.min) / (s.max - s.min)) * (h - pad.t - pad.b);
      const start = s.capacity - n;
      if (s.fill) {
        const grad = g.createLinearGradient(0, pad.t, 0, h);
        grad.addColorStop(0, hexA(s.color, 0.28)); grad.addColorStop(1, hexA(s.color, 0));
        g.fillStyle = grad; g.beginPath(); g.moveTo(X(start), h - pad.b);
        s.values.forEach((v, i) => g.lineTo(X(start + i), Y(v)));
        g.lineTo(X(start + n - 1), h - pad.b); g.closePath(); g.fill();
      }
      if (s.zero !== undefined) {
        g.strokeStyle = 'rgba(148,163,184,0.2)'; g.setLineDash([3, 4]);
        g.beginPath(); g.moveTo(pad.l, Y(s.zero)); g.lineTo(w - pad.r, Y(s.zero)); g.stroke(); g.setLineDash([]);
      }
      if (s.limit !== undefined) {
        g.strokeStyle = 'rgba(244,63,94,0.5)'; g.setLineDash([5, 4]);
        g.beginPath(); g.moveTo(pad.l, Y(s.limit)); g.lineTo(w - pad.r, Y(s.limit)); g.stroke(); g.setLineDash([]);
      }
      g.strokeStyle = s.color; g.lineWidth = 1.8; g.lineJoin = 'round';
      g.beginPath(); s.values.forEach((v, i) => (i ? g.lineTo(X(start + i), Y(v)) : g.moveTo(X(start + i), Y(v)))); g.stroke();
    }
  }

  /** Circular score ring. */
  function ring(canvas, score, color, thickness = 7) {
    const { g, w, h } = setup(canvas);
    const cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2 - thickness;
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(148,163,184,0.12)'; g.lineWidth = thickness;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = color; g.shadowColor = color; g.shadowBlur = 10;
    g.beginPath(); g.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * score) / 100); g.stroke();
    g.shadowBlur = 0;
  }

  /** Tiny line chart for KPI cards. */
  function spark(canvas, values, color) {
    const { g, w, h } = setup(canvas);
    if (values.length < 2) return;
    const max = Math.max(...values, 1);
    const X = (i) => (w * i) / (values.length - 1);
    const Y = (v) => h - 2 - (v / max) * (h - 6);
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, hexA(color, 0.35)); grad.addColorStop(1, hexA(color, 0));
    g.fillStyle = grad; g.beginPath(); g.moveTo(0, h);
    values.forEach((v, i) => g.lineTo(X(i), Y(v))); g.lineTo(w, h); g.closePath(); g.fill();
    g.strokeStyle = color; g.lineWidth = 1.6; g.beginPath();
    values.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.stroke();
  }

  DS.widgets = { gauge, gforce, chart, ring, spark };
})();
