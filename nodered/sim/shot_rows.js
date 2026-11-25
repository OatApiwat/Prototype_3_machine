const { signal } = require('./index.js');
const { parseRows, byKey } = require('./lineprotocol.js');

// Row feed for the CALUL_037 screenshots (frontend/scripts/shot-flow.mjs). The machine clock is
// started 25 minutes before the last row, so the animation is already in the middle of the cell when
// the pictures are taken: sets are complete, the belt is moving and the Festo works.
// SHOT_UNTIL (ms) = time of the last row, SHOT_DT (ms) = one call of a signal flow, like Node-RED.
const until = +(process.env.SHOT_UNTIL || Date.now() - 10000);
const DT = +(process.env.SHOT_DT || 1000);

const rows = [];
for (const sig of ['vac', 'robot', 'flow', 'tray']) {
  const m = {};
  const ctx = { get: (k) => m[k], set: (k, v) => (m[k] = v) };
  const mm = { clock: { base: until - 25 * 60 * 1000 } };
  const fl = { get: (k) => mm[k], set: (k, v) => (mm[k] = v) };
  for (let t = mm.clock.base; t <= until; t += DT) {
    const batch = parseRows(signal('CALUL_037', sig, ctx, fl, t));
    for (const row of batch) if (row.t > until - 120000) rows.push(row); // the window the page shows
  }
}

process.stdout.write(JSON.stringify({ type: 'snapshot', serverNow: Date.now(), until, data: byKey(rows) }));
