// Runs the dashboard's JS pipeline on readings from stdin (JSON lines) and prints
// the events it detects as JSON lines. Used by tests/test_js_parity.py.
const fs = require('fs');
const path = require('path');

global.window = global;
for (const file of ['config.js', 'pipeline.js']) {
  eval(fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'js', file), 'utf8'));
}

const pipe = new DS.Pipeline();
const lines = fs.readFileSync(0, 'utf8').split('\n').filter(Boolean);
const out = [];
for (const line of lines) {
  for (const e of pipe.process(JSON.parse(line)).events) out.push(JSON.stringify([e.ts, e.vehicle_id, e.rule, e.severity]));
}
process.stdout.write(out.join('\n'));
