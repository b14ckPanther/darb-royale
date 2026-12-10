/** Static district layout: lots, roads and named anchor points. Units are metres; +Z is south (the waterfront). */
export interface Lot {
  id: number;
  x0: number; x1: number; z0: number; z1: number;
  cx: number; cz: number;
}

const lot = (id: number, x0: number, x1: number, z0: number, z1: number): Lot => ({ id, x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 });

export const ROAD_HALF = 5.5;
export const ROADS_X = [-48, 48]; // north-south streets (centre lines)
export const ROADS_Z = [-52, 18, 75]; // east-west streets
export const ISLAND = { x0: -125, x1: 125, z0: -125, z1: 96 };

const XR: [number, number][] = [[-121, -53.5], [-42.5, 42.5], [53.5, 121]];
const ZR: [number, number][] = [[-121, -57.5], [-46.5, 12.5], [23.5, 69.5]];

/** 3x3 lots, row by row from the north-west. One lot (south-west, on the harbour) is the open plaza. */
export const LOTS: Lot[] = [];
for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) LOTS.push(lot(r * 3 + c, XR[c][0], XR[c][1], ZR[r][0], ZR[r][1]));
export const PLAZA = LOTS[6];
/**
 * Lots in project order: Darb City (centre), YellowShifts (west), Darb Kinton (south-east, on the waterfront),
 * Darb Juryoku (north-west), Darb Ki (east), Darb Budokai (north), Darb Sennin (south), Darb Scouter (north-east).
 */
export const PROJECT_LOTS: Lot[] = [LOTS[4], LOTS[3], LOTS[8], LOTS[0], LOTS[5], LOTS[1], LOTS[7], LOTS[2]];
/** Promenade strip between the harbour road and the quay edge. */
export const PROMENADE = { x0: -121, x1: 121, z0: 80.5, z1: 96 };
