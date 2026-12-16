/* DriveSentinel dashboard: shared constants.
 * These mirror the Python pipeline so demo mode behaves like the real thing:
 *   city grid    -> drivesentinel/simulator/city.py
 *   personas     -> drivesentinel/simulator/drivers.py
 *   thresholds   -> drivesentinel/core/rules.py
 *   scoring      -> drivesentinel/core/scoring.py
 */
window.DS = window.DS || {};

DS.city = {
  cols: 8,
  rows: 6,
  blockM: 400,
  origin: [12.96, 77.58],
  arterialRow: 2,
  arterialCol: 3,
};

DS.personas = {
  //            speed  accel brake turn  hazard decel headway phone  drowsy startMin
  calm:       { speedFactor: 0.92, maxAccel: 1.6, brakeDecel: 1.8, turnSpeed: 5.5, hazardRate: 0.004, hazardDecel: 3.0, headwayMean: 2.6, phoneRate: 0.0005, drowsyRate: 0.0, startDriveMin: 40 },
  aggressive: { speedFactor: 1.25, maxAccel: 3.25, brakeDecel: 3.3, turnSpeed: 9.2, hazardRate: 0.01, hazardDecel: 6.2, headwayMean: 1.5, phoneRate: 0.002, drowsyRate: 0.0, startDriveMin: 70 },
  tired:      { speedFactor: 0.95, maxAccel: 1.8, brakeDecel: 2.2, turnSpeed: 6.5, hazardRate: 0.004, hazardDecel: 4.0, headwayMean: 2.0, phoneRate: 0.001, drowsyRate: 0.012, startDriveMin: 228 },
  distracted: { speedFactor: 1.0, maxAccel: 2.2, brakeDecel: 2.6, turnSpeed: 6.8, hazardRate: 0.005, hazardDecel: 4.6, headwayMean: 1.8, phoneRate: 0.012, drowsyRate: 0.0, startDriveMin: 95 },
};

DS.roster = [
  ['Aarav Mehta', 'calm'], ['Sofia Alvarez', 'aggressive'], ['Kenji Tanaka', 'tired'],
  ['Priya Nair', 'distracted'], ["Liam O'Connor", 'calm'], ['Zara Hussain', 'calm'],
  ['Mateo Rossi', 'aggressive'], ['Ananya Iyer', 'calm'], ['Noah Fischer', 'distracted'],
  ['Chloe Martin', 'calm'], ['Ravi Kapoor', 'tired'], ['Emma Larsen', 'calm'],
  ['Omar Haddad', 'aggressive'], ['Isla Thompson', 'calm'], ['Diego Santos', 'distracted'],
  ['Mei Lin', 'calm'],
];

DS.thresholds = {
  harshBrakeG: -0.40, harshBrakeCriticalG: -0.55,
  harshAccelG: 0.35, harshAccelHighG: 0.50,
  cornerG: 0.40, cornerHighG: 0.55,
  speedingRatio: 1.10, speedingCriticalRatio: 1.30, speedingHoldS: 3,
  tailgateHeadwayS: 1.0, tailgateMinKmh: 30, tailgateHoldS: 2,
  phoneMinKmh: 10, phoneHoldS: 3, phoneCriticalS: 10,
  weaveOffsetM: 0.6, weaveCount: 3, weaveWindowS: 60,
  longDriveMin: 240,
};

DS.cooldownS = {
  harsh_braking: 8, harsh_acceleration: 8, sharp_cornering: 8, speeding: 45,
  tailgating: 30, phone_distraction: 30, fatigue: 60,
};

DS.scoring = {
  halfLifeS: 180,
  riskScale: 100,
  penalty: { medium: 2, high: 4, critical: 8 },
  weight: {
    harsh_braking: 1.0, harsh_acceleration: 0.8, sharp_cornering: 0.8, speeding: 1.2,
    tailgating: 1.0, phone_distraction: 1.5, fatigue: 1.3,
  },
};

DS.ruleInfo = {
  harsh_braking:      { label: 'Harsh braking',      alert: 'Emergency braking',  icon: 'brake' },
  harsh_acceleration: { label: 'Harsh acceleration', alert: 'Harsh acceleration', icon: 'accel' },
  sharp_cornering:    { label: 'Sharp cornering',    alert: 'Sharp cornering',    icon: 'corner' },
  speeding:           { label: 'Speeding',           alert: 'Dangerous speeding', icon: 'speed' },
  tailgating:         { label: 'Tailgating',         alert: 'Tailgating',         icon: 'tailgate' },
  phone_distraction:  { label: 'Phone distraction',  alert: 'Phone distraction',  icon: 'phone' },
  fatigue:            { label: 'Fatigue',            alert: 'Drowsy driving',     icon: 'fatigue' },
};

DS.colors = {
  safe: '#34d399', watch: '#fbbf24', at_risk: '#fb7185',
  medium: '#fbbf24', high: '#fb923c', critical: '#f43f5e',
  cyan: '#22d3ee', violet: '#a78bfa', grid: '#0f1a2e',
};

DS.bandFor = (score) => (score >= 85 ? 'safe' : score >= 65 ? 'watch' : 'at_risk');

DS.speedLimit = (a, b) => {
  const { cols, rows, arterialRow, arterialCol } = DS.city;
  const horizontal = a[1] === b[1];
  const line = horizontal ? a[1] : a[0];
  const edge = horizontal ? rows - 1 : cols - 1;
  if (line === 0 || line === edge) return 70;
  if ((horizontal && line === arterialRow) || (!horizontal && line === arterialCol)) return 60;
  return 40;
};

DS.fromLatLon = (lat, lon) => {
  const [lat0, lon0] = DS.city.origin;
  return [(lon - lon0) * 111320 * Math.cos((lat0 * Math.PI) / 180), (lat - lat0) * 111320];
};

DS.toLatLon = (x, y) => {
  const [lat0, lon0] = DS.city.origin;
  return [lat0 + y / 111320, lon0 + x / (111320 * Math.cos((lat0 * Math.PI) / 180))];
};
