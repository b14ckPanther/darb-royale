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

/** 3x3 lots; index 4 (centre) is the plaza, the other eight hold the project buildings. */
export const LOTS: Lot[] = [];
for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) LOTS.push(lot(r * 3 + c, XR[c][0], XR[c][1], ZR[r][0], ZR[r][1]));
export const PLAZA = LOTS[4];
/** Lots in project order (Project 1..8). */
export const PROJECT_LOTS: Lot[] = [LOTS[0], LOTS[1], LOTS[2], LOTS[3], LOTS[5], LOTS[6], LOTS[7], LOTS[8]];
/** Promenade strip between the harbour road and the quay edge. */
export const PROMENADE = { x0: -121, x1: 121, z0: 80.5, z1: 96 };
