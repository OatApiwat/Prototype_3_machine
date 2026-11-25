// Geometry and state codes of the CALUL_037 machine-flow scene.
// Prototype: "Machine Flow Simulation – IAI / Kuka / Festo". The layout follows the robot model of
// nodered/sim/calul.js: the IAI conveyor feeds the Load position, the KUKA places pairs of strips on
// the 12 rows of the HA tray, the bottom camera inspects the back strip of every pair and the Festo
// empties a full tray onto the belt that runs to HA. Every position is in the robot's own mm frame
// (x = east, y = north) and is drawn as seen from above.
export const BUF = { x: 150, y: -400 };            // Load position of the prototype = the buffer (P3)
export const IAI_Y = -500;                         // the IAI conveyor that feeds the Load position
export const IAI_START = BUF.x - 230;              // where a New strip enters from In coming
export const IAI_RUN = 155;                        // mm the IAI slides it to the Load position
export const KB = { x: 0, y: 0 };                  // KUKA base
export const PAD_R = 120;                          // mm, each nozzle sits this far from the flange centre
export const XC = 540, ROW_P = 60, ROW_Y0 = -330;  // HA tray centre line and its 12 rows
export const rowY = (k) => ROW_Y0 + ROW_P * k;
export const BC = { x: XC - 150, y: ROW_Y0 + 60 }; // the bottom camera sits on the second row of the tray
export const FESTO_X = 700, HA_X = 830;            // Festo column and the exit toward HA
export const BELT_IN = 640, BELT_OUT = 940;        // the belt the Festo loads onto, from left of the column to HA
export const beltX = (u) => BELT_IN + u * (BELT_OUT - BELT_IN);  // a carrier that is u of the way to HA
// machine-state codes written by nodered/sim/calul.js (stateAt)
export const ROBOT_ST = ['Idle', 'To buffer', 'Picking', 'Carrying', 'Placing front', 'Placing back', 'Returning'];
export const IAI_ST = ['empty', 'feeding', 'at Load position', 'taken by the KUKA'];
export const FESTO_ST = ['idle', 'picking', 'placing'];

// the 9 steps the cell runs, in order (the 16 steps of the prototype, mapped onto this cell)
export const STEPS = [
  'IAI conveyor feeds a New strip from In coming to the Load position',
  'Front + back nozzles pick the two strips at the Load position',
  'KUKA carries them to the tray and places the front strip on its row',
  'Back nozzle places the strip on the Bottom camera inspection',
  'Bottom camera scans the strip from below, all 20 pieces',
  'The scanned strip is placed on its row of the HA tray',
  'Tray full with 12 carriers: the set moves on to the Festo line',
  'Festo robot picks the carriers and places them in the belt slots',
  'The belt keeps moving slowly toward HA',
];
export const HOT = {
  1: ['incoming', 'loadpos'],
  2: ['loadpos'],
  3: ['tray'],
  4: ['botcam'],
  5: ['botcam'],
  6: ['botcam', 'tray'],
  7: ['tray'],
  8: ['festo', 'belt'],
  9: ['belt', 'ha'],
};

// which step is running, from the machine state of the current sample
export function stepOf(st) {
  if (!st) return 0;
  if (st.fs === 1) return 8;
  if (st.fs === 2) return 9;
  if (st.cs === 1) return 5;
  if (st.shift > 0 && st.shift < 599) return 7;
  if (st.st === 6) return 6;                    // back at the pick point, the scanned strip is on its row
  if (st.st === 5) return 4;
  if (st.st === 4 || st.st === 3) return 3;
  if (st.st === 2) return 2;
  if (st.st === 1) return st.iai === 1 || st.iai === 2 ? 1 : 2;
  return 0;
}

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
