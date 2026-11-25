// line protocol -> the row shape the backend sends over /ws (backend/src/influx.js + store.js).
// InfluxDB keeps a tag as a string and a field as a number, and store.js builds its series key from
// the tags below. A tag that some measurement writes as a field too is parsed as a number, because
// InfluxDB does not allow a series with both types of that key (checkFieldNameConflict in conf.go).
// The backend reads tags and fields of a row together, so the frontend sees the same shape.
'use strict';

const KEY_TAGS = ['side', 'k', 'axis', 'point', 'src'];
const NUMERIC_TAGS = { mddp_carrier: ['k'], hall_tray: ['k'] };

function parseRows(out) {
  const rows = [];
  for (const l of String(out || '').split('\n')) {
    if (!l) continue;
    const sp = l.lastIndexOf(' ');
    const [head, fieldText] = l.slice(0, sp).split(' ');
    const [name, ...tagParts] = head.split(',');
    const row = { m: name, t: +l.slice(sp + 1) };
    const fields = new Set(fieldText.split(',').map((f) => f.slice(0, f.indexOf('='))));
    for (const tp of tagParts) {
      const i = tp.indexOf('=');
      const k = tp.slice(0, i), v = tp.slice(i + 1);
      // a tag a measurement writes as a field too (calul_flow.k) is the field value: a number
      if (k === 'machine' || fields.has(k)) continue;
      row[k] = (NUMERIC_TAGS[name] || []).includes(k) ? +v : v;
    }
    for (const tp of fieldText.split(',')) {
      const i = tp.indexOf('=');
      row[tp.slice(0, i)] = +tp.slice(i + 1).replace(/i$/, '');
    }
    rows.push(row);
  }
  return rows;
}

/** the series key store.js uses: measurement + '|' + its tag values; a number is a field and stays
 *  out of the key, so one measurement with such a field stays one series */
const keyOf = (r) =>
  r.m + '|' + KEY_TAGS.map((t) => r[t]).filter((v) => v !== undefined && v !== '' && typeof v !== 'number').join('/');

/** rows grouped by that key, which is the shape of a /ws snapshot message */
function byKey(rows) {
  const out = {};
  for (const r of rows) (out[keyOf(r)] = out[keyOf(r)] || []).push(r);
  return out;
}

module.exports = { parseRows, keyOf, byKey, KEY_TAGS };
