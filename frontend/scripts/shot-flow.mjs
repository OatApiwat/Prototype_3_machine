// Renders the CALUL_037 machine-flow animation with real simulator rows and writes PNG screenshots,
// so the picture can be checked frame by frame without InfluxDB, Node-RED and the backend.
//
//   npx vite                     # the page
//   node scripts/shot-flow.mjs   # then: shots/flow-0.png ... flow-3.png
//
// Needs playwright and its chromium browser (npm i -D playwright; npx playwright install chromium).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '..', 'shots');
mkdirSync(OUT, { recursive: true });

// The pictures are taken at fixed distances behind the last row, so the same steps of the cell are
// drawn on every run: what changes between two runs is only the wall clock of the simulator. The
// render clock of the store is moved by hand (see the loop), so waiting for a shot costs no rows.
const SHOTS = 4;
const GAP_MS = 6000;
const HOLD_MS = 20000; // how far behind the last row the first picture is
const until = Date.now() - HOLD_MS;

// the simulator runs in CommonJS, so the rows are generated in a child process
const payload = execFileSync(process.execPath, [path.join(here, '..', '..', 'nodered', 'sim', 'shot_rows.js')], {
  env: { ...process.env, SHOT_UNTIL: String(until) },
  maxBuffer: 64 << 20,
}).toString();

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
await page.addInitScript(() => {
  window.__errors = [];
  window.addEventListener('error', (e) => window.__errors.push(String(e.message).slice(0, 200)));
  window.addEventListener('unhandledrejection', (e) => window.__errors.push('promise: ' + String(e.reason).slice(0, 200)));
  window.fetch = (u) =>
    String(u).includes('/api/config')
      ? Promise.resolve({ json: () => Promise.resolve({ renderDelayMs: 0 }) })
      : Promise.reject(new Error('offline'));
  localStorage.setItem('calul.mode', '2d');
  localStorage.setItem('calul.arm', '0');
  // The store keeps one WebSocket open for its snapshots; this fake one stays open and lets the
  // script push a message straight into the message handler of the store
  window.WebSocket = class {
    constructor() {
      window.WebSocket.live = this;
      this.readyState = 1;
      setTimeout(() => this.onopen && this.onopen(), 0);
    }
    send() {}
    close() {}
    addEventListener() {}
  };
  window.pushSnapshot = (data) => {
    if (window.WebSocket.live?.onmessage) window.WebSocket.live.onmessage({ data });
  };
});

await page.goto((process.env.URL || 'http://localhost:5173/') + '#/m/calul/sensor');
await page.waitForSelector('svg.flow');

// The rows go to the store as a snapshot message over its own WebSocket, so the message shape of the
// backend is used too. all = false keeps the streams the page has no rows for.
const fed = await page.evaluate((p) => {
  const msg = JSON.parse(p);
  msg.all = false;
  window.pushSnapshot(JSON.stringify(msg));
  const store = window.__store;
  store.state.offset = msg.serverNow - Date.now();
  store.notify();
  const flow = store.series.get('calul_flow|') || [];
  return { rows: store.state.rows, keys: [...store.series.keys()], flowN: flow.length, lastFlow: flow.slice(-1)[0] };
}, payload);
console.log('merged:', JSON.stringify(fed).slice(0, 300));

let lastInfo = '';
for (let i = 0; i < SHOTS; i++) {
  // state.delay is what puts the sampled time on screen: nowRender() = wall clock + offset - delay
  await page.evaluate(([u, d]) => {
    window.__store.state.delay = Date.now() + window.__store.state.offset - (u - d);
    window.__store.notify();
  }, [until, i * GAP_MS]);
  await page.screenshot({ path: path.join(OUT, `flow-${i}.png`) });
  const info = (await page.textContent('.flowInfo')) || '';
  console.log(
    `shot ${i}: t-${(i * GAP_MS) / 1000}s${info === lastInfo ? ' (same as previous)' : ''} · ${info} · ` +
      `${(await page.textContent('.flowStatus')) || ''}`
  );
  lastInfo = info;
  const errors = await page.evaluate(() => window.__errors);
  if (errors.length) console.log('errors:', errors);
}
console.log('no data:', (await page.textContent('svg.flow')).includes('No data'));
await browser.close();
console.log('shots in', OUT);
