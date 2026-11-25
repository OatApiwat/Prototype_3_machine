import { storeGet, storeSet } from './safeStorage.js';
// Live data store. Everything comes from the backend (which reads InfluxDB); nothing is generated here.
const KEEP_MS = 125000;
const series = new Map(); // key -> rows sorted by t
const listeners = new Set();
export const state = { connected: false, offset: 0, delay: 8000, lastRowT: 0, rows: 0 };

// A series key is measurement + '|' + the tag values InfluxDB returns. A number under one of these
// names is a field instead, and the backend sends fields and tags on the same row, so it does not
// split a series (the strip counter k of the CALUL machine flow is such a field).
const keyOf = (r) =>
  r.m + '|' + [r.side, r.k, r.axis, r.point, r.src].filter((v) => v !== undefined && v !== '' && typeof v !== 'number').join('/');
function merge(rows) {
  for (const r of rows) {
    const k = keyOf(r);
    let a = series.get(k);
    if (!a) {
      a = [];
      series.set(k, a);
    }
    if (!a.length || r.t > a[a.length - 1].t) a.push(r);
    else if (r.t < a[0].t)
      a.unshift(r); // out-of-order (rare): insert, keep sorted below
    else {
      a.push(r);
      a.sort((x, y) => x.t - y.t);
    }
    if (r.t > state.lastRowT) state.lastRowT = r.t;
  }
  state.rows += rows.length;
  const cut = state.lastRowT - KEEP_MS;
  for (const [key, a] of series) {
    if (key.startsWith('calul_fault|')) continue; // the fault log keeps its whole history
    let i = 0;
    while (i < a.length && a[i].t < cut) i++;
    if (i > 0) a.splice(0, i);
  }
}
/** Age (ms) of the newest row of a machine's measurements (key prefix such as 'mddp_'); Infinity when none. */
export function dataAge(prefix) {
  let last = 0;
  for (const [key, a] of series)
    if (key.startsWith(prefix) && a.length && a[a.length - 1].t > last) last = a[a.length - 1].t;
  return last ? Date.now() + state.offset - last : Infinity;
}
export const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const notify = () => listeners.forEach((f) => f());
// dev only: scripts/shot-flow.mjs feeds rows and reads samples through these without InfluxDB
if (import.meta.env.DEV) {
  window.__store = { merge, notify, state, series };
  window.__sample = sample;
}

const spcTab = {};
export const ui = {
  pausedAt: null,
  tab: 'portal',
  hoverT: null,
  hoverFrozen: null,
  get spc() {
    return !!spcTab[this.tab];
  },
};
export const setTab = (t) => {
  ui.tab = t;
  notify();
};
export const nowRender = () =>
  ui.pausedAt !== null
    ? ui.pausedAt
    : ui.hoverFrozen != null
      ? ui.hoverFrozen
      : Date.now() + state.offset - state.delay;
export const setPaused = (p) => {
  ui.pausedAt = p ? Date.now() + state.offset - state.delay : null;
  notify();
};
export const setSpc = (v) => {
  spcTab[ui.tab] = v;
  try {
    storeSet('ui.spc.' + ui.tab, v ? '1' : '0');
  } catch (e) {
    /* ignore */
  }
  notify();
};
for (const t of ['mddp', 'calul', 'hall']) {
  try {
    spcTab[t] = storeGet('ui.spc.' + t) === '1';
  } catch (e) {
    /* ignore */
  }
}

export function rowsOf(key) {
  return series.get(key) || [];
}
export function keysWith(prefix) {
  return [...series.keys()].filter((k) => k.startsWith(prefix));
}

function lowerBound(a, t) {
  let lo = 0,
    hi = a.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m].t < t) lo = m + 1;
    else hi = m;
  }
  return lo;
}
// value of a field at time t: linear interpolation between the two stored samples (or step for discrete fields)
export function sample(key, field, t, step = false) {
  const a = series.get(key);
  if (!a || !a.length) return null;
  const i = lowerBound(a, t);
  if (i === 0) return a[0].t - t > 1500 ? null : (a[0][field] ?? null);
  if (i >= a.length) return t - a[a.length - 1].t > 1500 ? null : (a[a.length - 1][field] ?? null);
  const p = a[i - 1],
    q = a[i];
  if (q.t - p.t > 1500) return null; // gap in the data: do not invent values
  if (step || typeof p[field] !== 'number' || typeof q[field] !== 'number') return p[field] ?? null;
  return p[field] + (q[field] - p[field]) * ((t - p.t) / (q.t - p.t || 1));
}
export function range(key, t0, t1) {
  const a = series.get(key) || [];
  const i = lowerBound(a, t0);
  const out = [];
  for (let j = i; j < a.length && a[j].t <= t1; j++) out.push(a[j]);
  return out;
}

let ws,
  retry = 0;
export function start() {
  fetch('/api/config')
    .then((r) => r.json())
    .then((c) => {
      state.delay = c.renderDelayMs;
    })
    .catch(() => {});
  const open = () => {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    ws.onopen = () => {
      state.connected = true;
      retry = 0;
      notify();
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'snapshot') {
        // the snapshot is a complete replacement only when it covers every stream; a partial one (a
        // script that feeds one machine) is merged like a batch, so the rest of the store survives
        if (msg.all !== false) {
          series.clear();
          state.lastRowT = 0;
        }
        state.offset = msg.serverNow - Date.now();
      }
      for (const rows of Object.values(msg.data)) merge(rows);
      notify();
    };
    ws.onclose = () => {
      state.connected = false;
      notify();
      setTimeout(open, Math.min(10000, 500 * 2 ** retry++));
    }; // reconnect: new snapshot backfills the gap from the backend cache
    ws.onerror = () => ws.close();
  };
  open();
}
