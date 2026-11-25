// Live stand-in for Node-RED + InfluxDB + backend, for developing the dashboards and the CALUL flow
// animation without a database: the simulator rows of nodered/sim go to the browser over /ws exactly
// like the backend sends them.
//
//   node tools/sim-server.js                      # :3001, what the vite proxy of the frontend points at
//   npm --prefix frontend run dev                 # the dashboard on :5173
//
// Like the Node-RED tab of a machine, one clock per machine is kept in a flow context and every signal
// flow of that machine reads it. The clock starts 10 minutes in the past so the picture is not empty, but
// the first snapshot only sends the last BACKFILL_MS of it - the whole history is 1.5 million rows, far
// too much for one message. Every TICK_MS the new samples of all signals are pushed as a batch message,
// which is the interval the Node-RED Influx writer uses. `ws` is a dependency of the backend, so it is
// required from there.
'use strict';
const path = require('path');
const http = require('http');
const { WebSocketServer } = require(path.join(__dirname, '..', 'backend', 'node_modules', 'ws'));
const sim = require(path.join(__dirname, '..', 'nodered', 'sim', 'index.js'));
const { parseRows, byKey } = require(path.join(__dirname, '..', 'nodered', 'sim', 'lineprotocol.js'));

const PORT = +process.env.PORT || 3001;
const TICK_MS = 250;
const RENDER_DELAY_MS = 9000; // what the backend sends as renderDelayMs
const HISTORY_MS = 10 * 60 * 1000; // how far the clock of a machine reaches back
const BACKFILL_MS = 30000; // what the first snapshot sends: the store shows 30 s and trims the rest

// machine -> the flow context of its tab (clock) and the node context of every signal flow
const MACHINES = new Map();
function machineState(name, now) {
  let m = MACHINES.get(name);
  if (!m) {
    m = {
      flow: { clock: { base: now - HISTORY_MS } },
      nodes: new Map(sim.SIGNALS[name].map((s) => [s, {}])),
    };
    const flowCtx = { get: (k) => m.flow[k], set: (k, v) => (m.flow[k] = v) };
    m.pull = (sig, now) => {
      const store = m.nodes.get(sig);
      const ctx = { get: (k) => store[k], set: (k, v) => (store[k] = v) };
      return parseRows(sim.signal(name, sig, ctx, flowCtx, now));
    };
    MACHINES.set(name, m);
  }
  return m;
}

/** every sample of `machine` since `since`, as /ws rows; like Node-RED the last 50 ms stay back */
function pull(machine, since, now) {
  const m = machineState(machine, now);
  const rows = [];
  for (const sig of sim.SIGNALS[machine]) for (const r of m.pull(sig, now)) if (r.t > since) rows.push(r);
  return rows;
}

const server = http.createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  if (req.url.startsWith('/api/config'))
    return res.end(JSON.stringify({ pollMs: TICK_MS, renderDelayMs: RENDER_DELAY_MS, cacheSec: 600, cacheFastSec: 125 }));
  res.statusCode = 404;
  res.end('{"error":"not found"}');
});
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  const now = Date.now();
  const rows = [];
  for (const m of Object.keys(sim.SIGNALS)) for (const r of pull(m, now - BACKFILL_MS, now)) rows.push(r);
  ws.send(JSON.stringify({ type: 'snapshot', serverNow: now, data: byKey(rows) }));
  console.log(`snapshot: ${rows.length} rows`);
});

setInterval(() => {
  if (!wss.clients.size) return;
  const now = Date.now();
  const rows = [];
  for (const m of Object.keys(sim.SIGNALS)) for (const r of pull(m, now - TICK_MS - 2000, now)) rows.push(r);
  const msg = JSON.stringify({ type: 'batch', serverNow: now, data: byKey(rows) });
  for (const ws of wss.clients) if (ws.readyState === 1) ws.send(msg);
}, TICK_MS);

server.listen(PORT, () =>
  console.log(`sim server on http://localhost:${PORT} (machines: ${Object.keys(sim.SIGNALS).join(', ')})`)
);
