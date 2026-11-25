import React, { useEffect, useRef, useState } from 'react';
import { nowRender, sample } from '../../lib/store.js';
import {
  BUF, XC, ROW_Y0, rowY, PAD_R, KB, IAI_Y, IAI_START, IAI_RUN, FESTO_X, HA_X, BC, BELT_OUT, beltX,
  ROBOT_ST, IAI_ST, FESTO_ST, STEPS, HOT, stepOf,
} from './calulScene.js';

// 2D machine-flow animation of CALUL_037, built on the prototype
// "Machine Flow Simulation – IAI / Kuka / Festo". Nothing here runs on its own clock: every pose, strip and
// station state is sampled from the same InfluxDB rows the sensor graphs use (calul_robot pose/vacuum and the
// calul_flow machine state), so picture and data cannot drift apart. mode = '2d' is a top view in the robot
// frame, '3d' tilts the same picture in perspective (drag to rotate).
const F = (v, d = 1) => (typeof v === 'number' ? v.toFixed(d) : '--');
const clamp01 = (v) => Math.max(0, Math.min(1, v));

// a strip with its 20 pieces; the pieces light up one by one while the bottom camera inspects
const Strip = ({ x, y, type, hold, scan }) => (
  <g transform={`translate(${F(x, 2)} ${F(y, 2)})`}>
    <rect x={-22} y={-5.5} width={44} height={11} rx={2} className={'sbody ' + type} />
    {Array.from({ length: 20 }, (_, i) => (
      <rect key={i} x={-20.8 + i * 2.1} y={-3.5} width={1.7} height={7} rx={0.4} className={i / 20 < (scan ?? 1) ? 'sPiece on' : 'sPiece'} />
    ))}
    {hold && <rect x={-22} y={-5.5} width={44} height={11} rx={2} className="sHold" />}
  </g>
);

const ln = (a, b) => ({ x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
// the two nozzles sit PAD_R to both sides of the flange, perpendicular to the arm direction
function tipsOf(x, y) {
  const l = Math.hypot(x, y) || 1;
  const px = -y / l, py = x / l;
  return { F: [x + PAD_R * px, y + PAD_R * py], B: [x - PAD_R * px, y - PAD_R * py] };
}

const START_AZ = 26; // the view angle the picture starts at (drag to turn it)

// everything the picture needs from the store at one moment
function readCell(t) {
  const K = 'calul_robot|', FW = 'calul_flow|';
  const st = {
    st: sample(FW, 'st', t, true),
    iai: sample(FW, 'iai', t, true),
    iaiu: sample(FW, 'iaiu', t),
    cs: sample(FW, 'bcam', t, true),
    cp: sample(FW, 'bcp', t),
    fs: sample(FW, 'festo', t, true),
    fk: sample(FW, 'fkk', t, true),
    row: sample(FW, 'row', t, true),
    k: sample(FW, 'k', t, true),
    // the set of 12 on the belt: bl is its number, b0..b11 how far each row is toward HA (0..1)
    bl: sample(FW, 'bl', t, true),
    rows: Array.from({ length: 12 }, (_, r) => {
      const u = sample(FW, 'b' + r, t);
      return u === null || u < 0 ? null : u;
    }),
    m0: sample(FW, 'm0', t, true),
    o0: sample(FW, 'o0', t),
    shift: sample(FW, 'shift', t),
    ready: sample(FW, 'ready', t, true),
    picked: sample(FW, 'picked', t, true),
    sent: sample(FW, 'sent', t, true),
    cycle: sample(K, 'cycle', t, true),
  };
  return {
    tcp: [sample(K, 'x', t), sample(K, 'y', t)],
    elbow: [sample(K, 'j2x', t), sample(K, 'j2y', t)],
    vf: sample('calul_vac|', 'front', t) ?? 0,
    vb: sample('calul_vac|', 'back', t) ?? 0,
    st,
  };
}

// ---- projection: robot frame mm -> SVG of a 620x320 picture of the whole cell ----
const SCENE = { x0: -330, y0: -560, x1: 1020, y1: 470 };
function makeProjection(mode, azDeg) {
  const d3 = mode === '3d';
  const az = (azDeg * Math.PI) / 180;
  const tilt = d3 ? 0.42 : 0;
  const flat = (x, y) => [x * Math.cos(az) - y * Math.sin(az), (x * Math.sin(az) + y * Math.cos(az)) * tilt + y * (1 - tilt)];
  // the machine keeps its size, but turning it makes it wider than the picture, so it is scaled down
  // and centred again: the cell never leaves the viewBox at any angle
  const p = [
    [SCENE.x0, SCENE.y0],
    [SCENE.x0, SCENE.y1],
    [SCENE.x1, SCENE.y0],
    [SCENE.x1, SCENE.y1],
  ].map(([x, y]) => flat(x, y));
  const [minX, maxX] = [Math.min(...p.map((q) => q[0])), Math.max(...p.map((q) => q[0]))];
  const [minY, maxY] = [Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[1]))];
  const MM = Math.min(596 / (maxX - minX), 296 / (maxY - minY));
  const CX = 310 - ((minX + maxX) / 2) * MM;
  const CY = 160 + ((minY + maxY) / 2) * MM;
  const sc = (x, y) => {
    const [X, Y] = flat(x, y);
    return [CX + X * MM, CY - Y * MM];
  };
  const pt = (x, y) => sc(x, y).map((v) => +v.toFixed(1));
  const poly = (pts) => pts.map((q) => pt(q[0], q[1]).join(',')).join(' ');
  return { d3, pt, rect: (x0, y0, x1, y1) => poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) };
}

// stations in the robot frame (x1/y1 is the corner with the smaller coordinates); the last entry puts
// the name beside a long station, where it is read along the machine instead of over the working area
const STATION = {
  gomddp: [560, 40, 640, 110, 'load to MDDP', [600, 26]],
  topcam: [470, 60, 540, 120, 'top camera', [505, 44]],
  tray: [XC - 22, ROW_Y0 - 32, XC + 22, rowY(11) + 32, 'HA tray', [XC - 52, 0], 1],
  festo: [FESTO_X - 20, -360, FESTO_X + 20, 360, 'Festo', [FESTO_X + 1, 175], 1],
  // the belt of the picture is wider than the tray it is loaded from: the set of 12 rides it out to HA,
  // its head going first. It has to hold the carriers in view until the last one of the set is placed by
  // the Festo (6 s per pair), so a carrier crosses the whole belt in eleven times the tray pitch.
  belt: [FESTO_X + 20, -360, BELT_OUT + 10, 360, 'belt to HA', [FESTO_X + 48, 0], 1],
  ha: [HA_X + 50, -360, HA_X + 130, 360, 'to HA', [HA_X + 90, 0], 1],
  loadpos: [BUF.x - 75, BUF.y - 35, BUF.x + 75, BUF.y + 35, 'Load position'],
  incoming: [BUF.x - 75, IAI_Y - 25, BUF.x + 75, IAI_Y + 25, 'In coming'],
  botcam: [BC.x - 60, BC.y - 26, BC.x + 12, BC.y + 26, 'bottom camera', [BC.x - 24, BC.y - 42]],
};

export default function CalulFlow2D({ mode = '2d' }) {
  const wrap = useRef(null);
  const view = useRef({ az: START_AZ, drag: null });
  // the store keeps the newest props (like Graph.jsx) and the rAF loop writes them into this state,
  // so the picture follows the render clock of the store without a timer of its own
  const props = useRef({ mode });
  useEffect(() => {
    props.current = { mode };
  });
  const [frame, setFrame] = useState(() => ({ t: nowRender(), az: START_AZ, ...readCell(nowRender()) }));
  useEffect(() => {
    let raf,
      last = null;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = nowRender(),
        az = view.current.az;
      // paused, or the mouse rests on a graph: the render clock stands still, so nothing is redrawn
      if (t === last && az === lastAz) return;
      last = t;
      lastAz = az;
      setFrame({ t, az, ...readCell(t), ...props.current });
    };
    let lastAz = view.current.az;
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const down = (e) => {
      view.current.drag = { x: e.clientX, az: view.current.az };
    };
    const move = (e) => {
      const d = view.current.drag;
      if (d) view.current.az = d.az - (e.clientX - d.x) * 0.4;
    };
    const up = () => {
      view.current.drag = null;
    };
    el.addEventListener('mousedown', down);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      el.removeEventListener('mousedown', down);
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, []);

  const { tcp, elbow, vf, vb, st } = frame;
  const S = st.st ?? 0;
  const noData = tcp[0] === null;
  const heldF = vf < -50 && S >= 2 && S <= 4;      // the new strip of the pair
  const heldB = vb < -50 && S >= 2 && S <= 5;      // the work-in-progress strip of the pair
  const tips = noData ? null : tipsOf(tcp[0], tcp[1]);
  const { d3, pt, rect } = makeProjection(frame.mode || mode, frame.az);

  const label = (x, y, text, cls) => {
    const p = pt(x, y);
    return (
      <text x={p[0]} y={p[1]} className={'lbl' + (cls ? ' ' + cls : '')}>
        {text}
      </text>
    );
  };

  const step = stepOf(noData ? null : st);
  const hot = new Set(HOT[step] || []);
  const station = (id) => {
    const s = STATION[id];
    const [lx, ly] = s[5] || [(s[0] + s[2]) / 2, (s[1] + s[3]) / 2];
    return (
      <g key={id}>
        <polygon points={rect(s[0], s[1], s[2], s[3])} className={'st' + (hot.has(id) ? ' hot' : '')} />
        {label(lx, ly, s[4], s[6] ? 'lblV' : '')}
      </g>
    );
  };

  const placedRows = Array.from({ length: 12 }, (_, r) => r).filter((r) => (st.m0 ?? 0) & (1 << r));
  const onBelt = st.rows.filter((u) => u !== null).length;
  const rowCur = st.row ?? 0;
  const bcRow = rowCur + 1;                     // the back strip of the pair is inspected
  const festoRow = (st.fk ?? 0) + 1;            // the row pair the Festo is emptying
  const festoAt = st.fs === 1 ? -105 : st.fs === 2 ? 150 : 0;
  const pairRow = st.k === 0 ? rowCur : rowCur + 1;   // the row the KUKA works on now
  const info =
    `Cycle ${st.cycle ?? '--'} · ${ROBOT_ST[S] || 'No data'} · row ${rowCur + 1}/12 · set ${Math.floor(((st.cycle ?? 1) - 1) / 6) + 1}` +
    ` · belt ${onBelt}/12 · to HA ${F(st.sent, 0)}`;

  const stripAt = (x, y, type, o = {}) => {
    const p = pt(x, y);
    return <Strip x={p[0]} y={p[1]} type={type} hold={o.hold} scan={o.scan} key={o.key} />;
  };
  const nozzleStrip = (n, hold) => {
    if (!tips || !hold) return null;
    const p = pt(tips[n][0], tips[n][1]);
    return <Strip x={p[0]} y={p[1]} type={n === 'F' ? 'new' : 'wip'} hold />;
  };

  return (
    <div ref={wrap} style={{ position: 'relative', cursor: d3 ? 'grab' : 'default' }}>
      <svg viewBox="0 0 620 320" style={{ width: '100%', height: 'auto', display: 'block' }} className="flow">
        <polygon points={rect(SCENE.x0, SCENE.y0, SCENE.x1, SCENE.y1)} className="frame" />
        {Object.keys(STATION).map((id) => station(id))}

        {/* the 12 rows of the HA tray, filled from the placed-plate mask of the current set */}
        {Array.from({ length: 12 }, (_, r) => {
          const y = rowY(r);
          const on = placedRows.includes(r);
          return (
            <g key={r}>
              <polygon points={rect(XC - 26, y - 11, XC + 26, y + 11)} className={'row' + (on ? ' on' : '')} />
              {on && <polygon points={rect(XC - 23, y - 8, XC + 23, y + 8)} className="rowFill" />}
              {label(XC, y + 3, String(r + 1), 'rowNo')}
            </g>
          );
        })}
        {/* the pair the KUKA is placing: the front strip on its row, the back one on the row behind it */}
        {S >= 4 && S <= 5 && (
          <polygon points={rect(XC - 26, rowY(pairRow) - 11, XC + 26, rowY(pairRow) + 11)} className="row cur" />
        )}
        {/* the belt to HA: the carriers of the set that has moved on ride it toward HA, each at its own
            distance (b0..b11 of calul_flow). The front row of a pair is placed first, so it sits closer
            to HA. A carrier fades out where the belt hands it over. */}
        {Array.from({ length: 12 }, (_, i) => {
          const y = rowY(i);
          const u = st.rows[i];
          return (
            <g key={i}>
              <polygon points={rect(FESTO_X + 20, y - 11, BELT_OUT + 10, y + 11)} className={'slot' + (u !== null ? ' on' : '')} />
              {u !== null && (
                <polygon
                  points={rect(beltX(u) - 24, y - 8, beltX(u) + 24, y + 8)}
                  className="beltCar"
                  opacity={+clamp01(1 - (u - 0.9) / 0.1).toFixed(2)}
                />
              )}
              {label(FESTO_X + 40, y + 3, String(i + 1), 'rowNo')}
            </g>
          );
        })}

        {/* the 12 carriers of the set that left the tray, riding the sideways shift out to the Festo
            line and into the belt slots; one row per pair, the front strip of the pair in front. The
            Festo works on the pair it is just lifting, so the picture takes it out of the set then. */}
        {(st.shift ?? 0) > 0 &&
          Array.from({ length: 12 }, (_, r) => {
            const y = rowY(r);
            const taken = (st.fs ?? 0) > 0 && Math.abs(r - (st.fk ?? 0)) <= 1;
            if (taken) return null;
            return <polygon key={r} points={rect(XC + 34 + (st.shift ?? 0), y - 8, XC + 80 + (st.shift ?? 0), y + 8)} className="rowFill" />;
          })}

        {/* strips: on the IAI conveyor, under the bottom camera and in the two nozzles */}
        {st.iai >= 1 &&
          st.iai <= 2 &&
          stripAt(IAI_START + (st.iaiu ?? 0) * IAI_RUN, IAI_Y, st.iai === 1 ? 'new' : 'wip', { key: 'feed' })}
        {st.cs === 1 && stripAt(BC.x - 24, rowY(bcRow), 'wip', { scan: st.cp ?? 0, key: 'bcam' })}
        {nozzleStrip('F', heldF)}
        {nozzleStrip('B', heldB)}

        {/* the KUKA, drawn from the TCP and the elbow position stored in InfluxDB */}
        {!noData && tips && (
          <g>
            <line {...ln(pt(KB.x, KB.y), pt(elbow[0], elbow[1]))} className="arm1" />
            <line {...ln(pt(elbow[0], elbow[1]), pt(tcp[0], tcp[1]))} className="arm2" />
            <line {...ln(pt(tips.F[0], tips.F[1]), pt(tips.B[0], tips.B[1]))} className="bar" />
            {[['F', heldF], ['B', heldB]].map(([n, hold]) => {
              const p = pt(tips[n][0], tips[n][1]);
              return <circle key={n} cx={p[0]} cy={p[1]} r={4.5} className={'nozzle' + (hold ? ' on' : '')} />;
            })}
            <circle cx={pt(KB.x, KB.y)[0]} cy={pt(KB.x, KB.y)[1]} r={7} className="hub" />
            {label(KB.x, KB.y - 60, 'KUKA', 'sm')}
          </g>
        )}

        {/* the arms of IAI and Festo reach to the strip they work on */}
        <line {...ln(pt(IAI_START, IAI_Y), pt(BUF.x - 78, BUF.y))} className="iaiArm" opacity={st.iai ? 0.85 : 0.2} />
        <line
          {...ln(pt(FESTO_X, rowY(festoRow)), pt(FESTO_X + festoAt, rowY(festoRow)))}
          className="festoArm"
          opacity={st.fs ? 1 : 0.25}
        />

        {noData && label(430, 300, 'No data', 'big')}
      </svg>

      <div className="flowStatus">
        {ROBOT_ST[S] || 'No data'} · front vacuum {vf < -50 ? 'ON' : 'off'} · back vacuum {vb < -50 ? 'ON' : 'off'} · IAI strip{' '}
        {IAI_ST[st.iai ?? 0] || '--'} · Festo {FESTO_ST[st.fs ?? 0] || '--'} · picked {F(st.picked, 0)}
        {st.ready >= 1e5 ? ' · buffer queue available' : ` · buffer ${F(st.ready, 0)}`} · carriers on the belt{' '}
        {onBelt}/12
      </div>
      <div className="flowSteps">
        <div className="flowInfo">{info}</div>
        <ol>
          {STEPS.map((text, i) => {
            const n = i + 1, on = step === n;
            return (
              <li key={n} className={on ? 'active' : step > n ? 'done' : ''}>
                <b>{n}</b>
                <span>{text}</span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
