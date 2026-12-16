/* DriveSentinel dashboard: wires the data source to the map and panels.
 *
 * Two data sources, same UI:
 *   demo  the fleet simulator and pipeline run right here in the browser (GitHub Pages)
 *   live  served by the FastAPI gateway; data arrives over a WebSocket from Kafka
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const ICONS = {
    brake: '<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/><path d="M12 8v5M12 16.5v.01"/>',
    accel: '<path d="M6 18 18 6M9 6h9v9"/>',
    corner: '<path d="M6 20v-7a7 7 0 0 1 7-7h6"/><path d="m16 3 3 3-3 3"/>',
    speed: '<path d="M4.5 17a8.5 8.5 0 1 1 15 0"/><path d="m12 15 4.5-5"/>',
    tailgate: '<rect x="2.5" y="9" width="8" height="6" rx="2"/><rect x="13.5" y="9" width="8" height="6" rx="2"/><path d="M11 12h2"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18h2"/>',
    fatigue: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.01"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    car: '<path d="M5 16V11l2-5h10l2 5v5"/><path d="M3 16h18v3H3z"/><circle cx="7.5" cy="13" r=".8"/><circle cx="16.5" cy="13" r=".8"/>',
    filter: '<path d="M3 5h18l-7 8v6l-4-2v-4z"/>',
    radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12 19 5"/>',
    gauge: '<path d="M4.5 17a8.5 8.5 0 1 1 15 0"/><path d="m12 15 4.5-5"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
    play: '<path d="M7 4v16l13-8z" fill="currentColor"/>',
    pause: '<path d="M7 4h3v16H7zM14 4h3v16h-3z" fill="currentColor"/>',
  };
  const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  const initials = (name) => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  const fmt = new Intl.NumberFormat('en-US');
  const RULES = Object.keys(DS.ruleInfo);

  const state = {
    mode: 'demo',
    fleet: null,
    pipeline: null,
    speed: 2,
    paused: false,
    selected: 'VH-02',
    now: 0,             // stream time (epoch seconds)
    vehicles: new Map(),
    events: [],
    alerts: [],
    eventTimes: [],
    rateHistory: [],
    criticalCount: 0,
    counts: { raw: 0, clean: 0, dropped: 0, events: 0, scores: 0, alerts: 0 },
    rates: {},
    warming: false,
  };

  // ---------- vehicle view models ----------------------------------------------------------------
  function viewFor(id, name, persona, driverId) {
    let v = state.vehicles.get(id);
    if (!v) {
      v = { id, name, persona, driverId, x: 0, y: 0, tx: null, ty: null, heading: 0, speed: 0, limit: 40, accLong: 0, accLat: 0,
        laneOffset: 0, headway: 3, phone: false, driveMin: 0, rpm: 0, score: 100, band: 'safe', counts: {}, history: [],
        gHistory: [], lastSample: 0, alertUntil: 0, scoreLog: [] };
      state.vehicles.set(id, v);
    }
    return v;
  }

  function sample(v, ts) {
    if (ts - v.lastSample < 0.25) return;
    v.lastSample = ts;
    v.history.push({ speed: v.speed, accel: v.accLong });
    if (v.history.length > 240) v.history.shift();
    v.gHistory.push({ lat: v.accLat, long: v.accLong });
    if (v.gHistory.length > 36) v.gHistory.shift();
  }

  // ---------- pipeline output handlers (same for demo and live) ------------------------------
  function onEvent(e) {
    state.events.unshift(e);
    if (state.events.length > 120) state.events.pop();
    state.eventTimes.push(e.ts);
    const v = state.vehicles.get(e.vehicle_id);
    if (v) {
      v.counts[e.rule] = (v.counts[e.rule] || 0) + 1;
      if (e.severity !== 'medium') v.alertUntil = performance.now() + 2600;
    }
    const [x, y] = DS.fromLatLon(e.lat, e.lon);
    map.addEvent(e, x, y);
    pushFeed(e);
  }

  function onScore(s) {
    const v = [...state.vehicles.values()].find((x) => x.driverId === s.driver_id) || state.vehicles.get(s.vehicle_id);
    if (!v) return;
    v.score = s.score; v.band = s.band;
    if (s.events_by_rule) v.counts = { ...s.events_by_rule };
  }

  function onAlert(a) {
    state.alerts.unshift(a);
    if (state.alerts.length > 50) state.alerts.pop();
    if (a.kind === 'critical_event') state.criticalCount++;
    renderAlerts();
    if (!state.warming) toast(a);
  }

  // ---------- demo mode ------------------------------------------------------------------------
  function startDemo() {
    state.mode = 'demo';
    state.fleet = new DS.Fleet(16, 7);
    state.pipeline = new DS.Pipeline();
    for (const veh of state.fleet.vehicles) viewFor(veh.vehicleId, veh.driverName, veh.personaName, veh.driverId);
    // Warm up for a few simulated minutes so the dashboard opens mid-shift, not empty.
    state.warming = true;
    for (let t = 0; t < 150; t += 0.1) stepDemo(0.1);
    state.warming = false;
    map.pulses = []; // keep the warm-up hotspots, drop its pulse animations
    refreshScores();
  }

  function stepDemo(dt) {
    const fleet = state.fleet;
    for (const raw of fleet.step(dt)) {
      const out = state.pipeline.process(raw);
      out.events.forEach(onEvent);
      out.scores.forEach(onScore);
      out.alerts.forEach(onAlert);
    }
    state.now = fleet.ts;
    for (const veh of fleet.vehicles) {
      const v = state.vehicles.get(veh.vehicleId);
      const pose = veh.pose();
      Object.assign(v, {
        x: pose.x, y: pose.y, heading: pose.heading, speed: veh.v * 3.6, limit: DS.speedLimit(veh.a, veh.b),
        accLong: veh.accel / 9.81, accLat: veh.latG, laneOffset: veh.laneOffset, headway: veh.headway,
        phone: veh.phoneTimer > 0, driveMin: veh.driveMin, rpm: 850 + (veh.v * 3.6 * 95) / Math.min(5, 1 + Math.floor(veh.v / 5.5)),
      });
      sample(v, fleet.ts);
    }
    Object.assign(state.counts, state.pipeline.counts);
  }

  function refreshScores() {
    if (state.mode !== 'demo') return;
    for (const v of state.vehicles.values()) {
      const s = state.pipeline.scoreOf(v.driverId, state.now);
      if (s) onScore(s);
    }
  }

  // ---------- live mode ------------------------------------------------------------------------
  async function detectLive() {
    if (!location.protocol.startsWith('http') || location.hostname.endsWith('github.io')) return false; // static hosting: demo only
    if (new URLSearchParams(location.search).has('demo')) return false;
    try {
      const res = await fetch('api/health', { cache: 'no-store' });
      return res.ok && (await res.json()).mode === 'live';
    } catch { return false; }
  }

  function startLive() {
    state.mode = 'live';
    $('modePill').classList.add('live');
    $('modeText').textContent = 'Live · Kafka pipeline';
    $('clockLabel').textContent = 'STREAM';
    $('scenarios').style.display = 'none';
    $('speedSeg').style.display = 'none';
    $('playBtn').style.display = 'none';
    $('pipeNote').innerHTML = 'Messages arriving from Kafka over a WebSocket · prefix <code>motion-forge</code>';
    connect(1000);
  }

  function connect(delay) {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${location.pathname.replace(/[^/]*$/, '')}ws`);
    ws.onmessage = (msg) => {
      const { type, data } = JSON.parse(msg.data);
      if (type === 'telemetry') onTelemetry(data);
      else if (type === 'event') { state.counts.events++; onEvent(data); }
      else if (type === 'score') { state.counts.scores++; onScore(data); }
      else if (type === 'alert') { state.counts.alerts++; onAlert(data); }
      else if (type === 'snapshot') { data.alerts.reverse().forEach((a) => { state.warming = true; onAlert(a); state.warming = false; }); }
    };
    ws.onopen = () => { delay = 1000; };
    ws.onclose = () => setTimeout(() => connect(Math.min(delay * 2, 10000)), delay);
  }

  function onTelemetry(r) {
    state.counts.raw++; state.counts.clean++;
    state.now = Math.max(state.now, r.ts);
    const v = viewFor(r.vehicle_id, r.driver_name, null, r.driver_id);
    const [x, y] = DS.fromLatLon(r.lat, r.lon);
    if (v.tx === null) { v.x = x; v.y = y; }
    Object.assign(v, {
      tx: x, ty: y, heading: (r.heading_deg * Math.PI) / 180, speed: r.speed_kmh, limit: r.speed_limit_kmh,
      accLong: r.accel_long_g, accLat: r.accel_lat_g, laneOffset: r.lane_offset_m, headway: r.headway_s,
      phone: r.phone_in_use, driveMin: r.drive_minutes, rpm: r.rpm,
    });
    sample(v, r.ts);
    if (!state.vehicles.has(state.selected) || (v.id === state.selected && $('iName').textContent === '–')) select(v.id);
  }

  // ---------- DOM: feed, alerts, toasts --------------------------------------------------------
  const ago = (ts) => {
    const s = Math.max(0, state.now - ts);
    return s < 2 ? 'now' : s < 60 ? `${Math.floor(s)}s` : `${Math.floor(s / 60)}m`;
  };

  function pushFeed(e) {
    if (state.warming) return;
    const feed = $('feed');
    const el = document.createElement('div');
    el.className = `ev ${e.severity}`;
    el.innerHTML = `<div class="ev-icon">${icon(DS.ruleInfo[e.rule].icon)}</div>
      <div><div class="ev-title">${DS.ruleInfo[e.rule].label}<span class="sev ${e.severity}">${e.severity}</span></div>
      <div class="ev-msg"></div></div><div class="ev-time" data-ts="${e.ts}">now</div>`;
    el.querySelector('.ev-msg').textContent = `${e.vehicle_id} · ${e.driver_name} · ${e.message}`;
    el.onclick = () => select(e.vehicle_id);
    feed.prepend(el);
    while (feed.children.length > 30) feed.lastChild.remove();
  }

  function fillFeedFromHistory() {
    const feed = $('feed');
    feed.innerHTML = '';
    state.events.slice(0, 18).reverse().forEach(pushFeed);
  }

  function alertIcon(a) { return icon(a.kind === 'driver_at_risk' ? 'user' : DS.ruleInfo[a.rule]?.icon || 'alert'); }

  function renderAlerts() {
    const box = $('alerts');
    $('alertCount').textContent = state.alerts.length;
    if (!state.alerts.length) { box.innerHTML = '<div class="empty">No alerts. Critical events and at-risk drivers appear here.</div>'; return; }
    box.innerHTML = '';
    for (const a of state.alerts.slice(0, 4)) {
      const el = document.createElement('div');
      el.className = `alert ${a.kind === 'driver_at_risk' ? 'risk' : ''}`;
      el.innerHTML = `<div class="alert-icon">${alertIcon(a)}</div><div><div class="alert-title"></div><div class="alert-detail"></div></div><div class="alert-time" data-ts="${a.ts}">${ago(a.ts)}</div>`;
      el.querySelector('.alert-title').textContent = a.title;
      el.querySelector('.alert-detail').textContent = `${a.driver_name} · ${a.detail}`;
      el.onclick = () => select(a.vehicle_id);
      box.appendChild(el);
    }
  }

  function toast(a) {
    const box = $('toasts');
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<div class="alert-icon">${alertIcon(a)}</div><div><div class="alert-title"></div><div class="alert-detail"></div></div>`;
    el.querySelector('.alert-title').textContent = a.title;
    el.querySelector('.alert-detail').textContent = `${a.driver_name} · ${a.detail}`;
    el.onclick = () => select(a.vehicle_id);
    box.prepend(el);
    while (box.children.length > 2) box.lastChild.remove();
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, 4200);
  }

  // ---------- DOM: pipeline strip ----------------------------------------------------------------
  const STAGES = [
    { key: 'raw', name: 'Fleet telemetry', icon: 'car', topic: 'telemetry.raw', step: 'SOURCE' },
    { key: 'clean', name: 'Normalize', icon: 'filter', topic: 'telemetry.clean', step: 'STAGE 1' },
    { key: 'events', name: 'Detect risk', icon: 'radar', topic: 'driver.events', step: 'STAGE 2' },
    { key: 'scores', name: 'Score drivers', icon: 'gauge', topic: 'driver.scores', step: 'STAGE 3' },
    { key: 'alerts', name: 'Route alerts', icon: 'bell', topic: 'driver.alerts', step: 'STAGE 4' },
  ];

  function buildPipeline() {
    const root = $('pipeline');
    root.innerHTML = STAGES.map((s, i) => `${i ? `<div class="wire" id="w-${s.key}"><span></span><span></span><span></span></div>` : ''}
      <div class="stage"><div class="stage-top">${icon(s.icon)}${s.name}<span class="stage-step">${s.step}</span></div>
      <div class="stage-topic">motion-forge.${s.topic}</div>
      <div class="stage-count" id="c-${s.key}">0</div><div class="stage-rate" id="r-${s.key}">–</div></div>`).join('');
  }

  let lastCounts = { ...state.counts }, lastRateAt = performance.now();
  function updateRates() {
    const t = performance.now(), dt = (t - lastRateAt) / 1000;
    for (const k of Object.keys(state.counts)) state.rates[k] = (state.counts[k] - (lastCounts[k] || 0)) / dt;
    lastCounts = { ...state.counts }; lastRateAt = t;
  }

  function renderPipeline() {
    for (const s of STAGES) {
      $(`c-${s.key}`).textContent = fmt.format(state.counts[s.key]);
      const rate = state.rates[s.key] || 0;
      let text = `<b>${rate >= 10 ? Math.round(rate) : rate.toFixed(1)}</b> msg/s`;
      if (s.key === 'clean' && state.mode === 'demo') text += ` · ${state.counts.dropped} dropped`;
      $(`r-${s.key}`).innerHTML = text;
      const wire = document.getElementById(`w-${s.key}`);
      if (wire) {
        wire.classList.toggle('idle', rate < 0.05 || state.paused);
        wire.style.setProperty('--dur', `${Math.max(0.5, Math.min(3, 3 / Math.log2(2 + rate)))}s`);
      }
    }
  }

  // ---------- DOM: KPIs ----------------------------------------------------------------------------
  function renderKpis() {
    const list = [...state.vehicles.values()];
    $('kVehicles').textContent = list.length;
    const avg = list.length ? list.reduce((a, v) => a + v.score, 0) / list.length : 100;
    $('kScore').textContent = avg.toFixed(1);
    $('kScore').style.color = DS.colors[DS.bandFor(avg)];
    const bands = { safe: 0, watch: 0, at_risk: 0 };
    list.forEach((v) => bands[v.band]++);
    $('kScoreFoot').textContent = `${bands.safe} safe · ${bands.watch} watch · ${bands.at_risk} at risk`;
    DS.widgets.ring($('kScoreRing'), avg, DS.colors[DS.bandFor(avg)], 6);

    state.eventTimes = state.eventTimes.filter((t) => state.now - t <= 60);
    $('kRate').textContent = state.eventTimes.length;
    $('kAlerts').textContent = state.criticalCount;
    $('kAlertsFoot').textContent = `${bands.at_risk} driver${bands.at_risk === 1 ? '' : 's'} at risk right now`;
    $('kReadings').textContent = fmt.format(state.counts.raw);
    $('kThroughput').textContent = `${Math.round(state.rates.raw || 0)} msg/s · ${state.counts.dropped} faulty dropped`;
  }

  let lastRateSample = 0;
  function sampleRate() {
    if (state.now - lastRateSample < 5) return;
    lastRateSample = state.now;
    state.rateHistory.push(state.eventTimes.filter((t) => state.now - t <= 60).length);
    if (state.rateHistory.length > 40) state.rateHistory.shift();
    DS.widgets.spark($('kRateSpark'), state.rateHistory, DS.colors.violet);
  }

  // ---------- DOM: drivers ---------------------------------------------------------------------
  const rowEls = new Map();
  function renderDrivers() {
    const box = $('drivers');
    const list = [...state.vehicles.values()].sort((a, b) => a.score - b.score);
    box.style.height = `${list.length * 48}px`;
    list.forEach((v, i) => {
      let el = rowEls.get(v.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'driver';
        el.innerHTML = `<div class="rank"></div><div class="avatar"></div><div><div class="d-name"></div><div class="d-meta"></div></div>
          <div class="bar"><div></div></div><div class="d-score"></div><div class="trend"></div>`;
        el.onclick = () => select(v.id);
        el.querySelector('.avatar').textContent = initials(v.name);
        el.querySelector('.d-name').textContent = v.name;
        el.querySelector('.d-meta').innerHTML = `${v.id}${v.persona ? ` <span class="persona ${v.persona}">${v.persona}</span>` : ''}`;
        box.appendChild(el);
        rowEls.set(v.id, el);
      }
      const color = DS.colors[v.band];
      el.style.top = `${i * 48}px`;
      el.style.setProperty('--band', color);
      el.classList.toggle('selected', v.id === state.selected);
      el.querySelector('.rank').textContent = i + 1;
      const fill = el.querySelector('.bar > div');
      fill.style.width = `${v.score}%`; fill.style.background = color; fill.style.color = color;
      const sc = el.querySelector('.d-score');
      sc.textContent = v.score.toFixed(0); sc.style.color = color;
      v.scoreLog.push(v.score);
      if (v.scoreLog.length > 20) v.scoreLog.shift();
      const delta = v.score - v.scoreLog[0];
      const tr = el.querySelector('.trend');
      tr.className = `trend ${delta > 1 ? 'up' : delta < -1 ? 'down' : 'flat'}`;
      tr.textContent = delta > 1 ? '▲' : delta < -1 ? '▼' : '•';
    });
  }

  // ---------- DOM: inspector -------------------------------------------------------------------
  function select(id) {
    if (!state.vehicles.has(id)) return;
    state.selected = id;
    renderInspectorStatic();
    renderDrivers();
  }

  function renderInspectorStatic() {
    const v = state.vehicles.get(state.selected);
    if (!v) return;
    $('iAvatar').textContent = initials(v.name);
    $('iName').textContent = v.name;
    $('iMeta').innerHTML = `<span>${v.id}</span><span>·</span><span>${v.driverId}</span>${v.persona ? `<span class="persona ${v.persona}">${v.persona} driver</span>` : ''}`;
  }

  function renderInspector() {
    const v = state.vehicles.get(state.selected);
    if (!v) return;
    const color = DS.colors[v.band];
    $('iAvatar').style.setProperty('--band', color);
    DS.widgets.ring($('iRing'), v.score, color, 6);
    $('iScore').textContent = v.score.toFixed(0);
    $('iScore').style.color = color;

    const T = DS.thresholds;
    const over = v.speed / v.limit;
    const sigs = [
      ['Limit', `${v.limit} km/h`, over > T.speedingRatio ? 'bad' : ''],
      ['Headway', `${v.headway.toFixed(1)} s`, v.headway < T.tailgateHeadwayS && v.speed > T.tailgateMinKmh ? 'bad' : v.headway < 1.5 ? 'warn' : ''],
      ['Lane offset', `${v.laneOffset >= 0 ? '+' : ''}${v.laneOffset.toFixed(2)} m`, Math.abs(v.laneOffset) >= T.weaveOffsetM ? 'bad' : Math.abs(v.laneOffset) > 0.35 ? 'warn' : ''],
      ['Phone', v.phone ? 'In use' : 'Idle', v.phone ? 'bad' : ''],
      ['Long g', `${v.accLong >= 0 ? '+' : ''}${v.accLong.toFixed(2)}`, v.accLong <= T.harshBrakeG || v.accLong >= T.harshAccelG ? 'bad' : ''],
      ['Lateral g', `${Math.abs(v.accLat).toFixed(2)}`, Math.abs(v.accLat) >= T.cornerG ? 'bad' : ''],
      ['Driving for', `${(v.driveMin / 60).toFixed(1)} h`, v.driveMin >= T.longDriveMin ? 'bad' : v.driveMin >= 180 ? 'warn' : ''],
      ['Engine', `${fmt.format(Math.round(v.rpm))} rpm`, ''],
    ];
    $('signals').innerHTML = sigs.map(([l, val, cls]) => `<div class="sig ${cls}"><div class="sig-label">${l}</div><div class="sig-value">${val}</div></div>`).join('');

    const maxCount = Math.max(1, ...RULES.map((r) => v.counts[r] || 0));
    $('ruleBars').innerHTML = RULES.map((r) => `<div class="rb"><div class="rb-col"><div style="height:${((v.counts[r] || 0) / maxCount) * 100}%"></div></div>
      <div class="rb-n">${v.counts[r] || 0}</div><div class="rb-l">${DS.ruleInfo[r].label}</div></div>`).join('');
  }

  function renderInstruments() {
    const v = state.vehicles.get(state.selected);
    if (!v) return;
    DS.widgets.gauge($('gauge'), v.speed, v.limit, 120);
    DS.widgets.gforce($('gforce'), v.gHistory);
    DS.widgets.chart($('chart'), [
      { values: v.history.map((h) => h.speed), color: DS.colors.cyan, min: 0, max: 110, fill: true, capacity: 240, limit: v.limit },
      { values: v.history.map((h) => h.accel), color: DS.colors.violet, min: -0.8, max: 0.8, capacity: 240, zero: 0 },
    ]);
  }

  function renderClock() {
    let s;
    if (state.mode === 'demo') s = Math.floor(state.fleet.simSeconds);
    else { const d = new Date(state.now * 1000); $('clock').textContent = d.toLocaleTimeString(); return; }
    const hh = String(Math.floor(s / 3600)).padStart(2, '0'), mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0'), ss = String(s % 60).padStart(2, '0');
    $('clock').textContent = `${hh}:${mm}:${ss}`;
  }

  function refreshTimes() {
    document.querySelectorAll('[data-ts]').forEach((el) => { el.textContent = ago(Number(el.dataset.ts)); });
  }

  // ---------- controls ---------------------------------------------------------------------------
  function setPaused(p) {
    state.paused = p;
    $('playBtn').innerHTML = icon(p ? 'play' : 'pause');
    $('playBtn').title = p ? 'Resume (space)' : 'Pause (space)';
  }

  function bindControls() {
    $('playBtn').onclick = () => setPaused(!state.paused);
    document.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && state.mode === 'demo' && e.target === document.body) { e.preventDefault(); setPaused(!state.paused); }
    });
    $('speedSeg').querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        state.speed = Number(b.dataset.speed);
        $('speedSeg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      };
    });
    $('heatBtn').onclick = () => { map.hotspots = !map.hotspots; $('heatBtn').classList.toggle('on', map.hotspots); };
    $('scenarios').querySelectorAll('button').forEach((b) => {
      b.onclick = () => { const veh = state.fleet?.byId(state.selected); if (veh) veh.inject(b.dataset.s); };
    });
  }

  // ---------- main loop --------------------------------------------------------------------------
  let last = performance.now(), slowTick = 0, rateTick = 0, scoreTick = 0;
  function frame(t) {
    const dtReal = Math.min(0.1, (t - last) / 1000);
    last = t;
    if (state.mode === 'demo' && !state.paused) {
      let simDt = dtReal * state.speed;
      while (simDt > 1e-6) { const d = Math.min(simDt, 0.05); simDt -= d; stepDemo(d); }
    } else if (state.mode === 'live') {
      const k = Math.min(1, dtReal * 6);
      for (const v of state.vehicles.values()) if (v.tx !== null) { v.x += (v.tx - v.x) * k; v.y += (v.ty - v.y) * k; }
    }

    const nowPerf = performance.now();
    const views = [...state.vehicles.values()].map((v) => ({ ...v, alerting: v.alertUntil > nowPerf }));
    map.render(views, state.selected, nowPerf);
    renderInstruments();

    if (t - slowTick > 250) {
      slowTick = t;
      renderKpis(); renderInspector(); renderPipeline(); renderClock(); sampleRate();
    }
    if (t - scoreTick > 1000) { scoreTick = t; refreshScores(); renderDrivers(); refreshTimes(); }
    if (t - rateTick > 1000) { rateTick = t; updateRates(); }
    requestAnimationFrame(frame);
  }

  // ---------- boot -------------------------------------------------------------------------------
  const map = new DS.MapView($('map'), { onSelect: select });

  async function boot() {
    buildPipeline();
    bindControls();
    setPaused(false);
    if (await detectLive()) startLive();
    else { startDemo(); fillFeedFromHistory(); }
    lastCounts = { ...state.counts }; // rates start after the warm-up
    renderAlerts();
    renderInspectorStatic();
    renderDrivers();
    requestAnimationFrame(frame);
  }

  boot();
})();
