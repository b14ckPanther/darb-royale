/**
 * YOUR PROJECTS — edit this file to rename the buildings.
 *
 * Each entry is one building on Darb Island. `name` is what appears on the lit sign, the minimap,
 * the zone announcements and the kill feed locations. `tagline` is the small line under the sign.
 * Order matters: it maps to the lot/architecture listed in the comment on each line.
 */
export interface ProjectConfig {
  name: string;
  tagline: string;
}

export const PROJECTS: ProjectConfig[] = [
  { name: 'Project 1', tagline: 'Glass atrium HQ' }, //        north-west lot  — glass office atrium
  { name: 'Project 2', tagline: 'Domed rotunda' }, //          north lot       — circular hall with a dome
  { name: 'Project 3', tagline: 'Sawtooth warehouse' }, //     north-east lot  — industrial shed with catwalks
  { name: 'Project 4', tagline: 'Arcade market' }, //          west lot        — arched souq around a courtyard
  { name: 'Project 5', tagline: 'Concrete lab' }, //           east lot        — brutalist lab with a roof terrace
  { name: 'Project 6', tagline: 'Harbour boathouse' }, //      south-west lot  — timber and glass boathouse on the quay
  { name: 'Project 7', tagline: 'Terraced ziggurat' }, //      south lot       — stepped terraces up to a roof garden
  { name: 'Project 8', tagline: 'Twin data vaults' }, //       south-east lot  — two blocks joined by a skybridge
];

/** Name of the island shown on the start screen. */
export const WORLD_NAME = 'Darb Island';
