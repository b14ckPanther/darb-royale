/**
 * YOUR PROJECTS — the single place where names, colors and image paths live.
 *
 * Every building on Darb Island is one entry in PROJECTS, in order (1–8). An entry feeds that building's lit sign,
 * interior screens and plaques, the street billboards and banners, the accent lighting around its lot, the street
 * named after it, its loot cache, and all game text (start screen, minimap, zone announcements, kill feed).
 *
 * Images live in `public/projects/<id>/` and are produced by `node scripts/build-project-art.mjs` from the logos and
 * screenshots in your project folders. Change text or colors here, re-run that script, and the whole district follows.
 * (This file is also read by that script, so keep it plain data: no imports.)
 */

export type ProjectStatus = 'live' | 'pilot' | 'in-progress' | 'planned';

export interface ProjectImages {
  /** Square mark on a transparent background (HUD, totems, cache plates). */
  logo: string;
  /** Wide lit sign: mark + name. */
  sign: string;
  /** What it is, my role, and the "in progress" line. */
  plaque: string;
  /** Street billboard (2:1). */
  billboard: string;
  /** Wall poster (2:3). */
  poster: string;
  /** Tall street banner. */
  banner: string;
  /** Screens shown inside the building, most important first (16:10). */
  screens: string[];
  /** Brand artwork for murals, where the project has some. */
  art?: string;
}

export interface ProjectConfig {
  /** Folder name under public/projects/ and the building file src/world/buildings/<id>.ts */
  id: string;
  name: string;
  /** Short name for tight HUD spots. */
  short: string;
  tagline: string;
  /** Plaque text: what the project is. */
  what: string;
  /** Plaque text: my role. */
  role: string;
  status: ProjectStatus;
  /** Small line on the plaque for anything that is not finished; taken from the project's README. */
  statusLine?: string;
  /** What the building is on the island. */
  building: string;
  /** Brand colors used as accent lighting around the building (base stays Darb green + gold). */
  accent: number;
  accent2: number;
  /** The street named after this project. */
  street: string;
  /** The loot cache inside the building. `weapon` is the gilded weapon it always holds. */
  cache: { name: string; weapon: 'carbine' | 'scatter' | 'lance' | 'smg' | 'launcher' };
  images: ProjectImages;
  /** Projects that live as rooms inside this building. */
  rooms?: RoomConfig[];
}

export interface RoomConfig {
  id: string;
  name: string;
  tagline: string;
  what: string;
  role: string;
  status: ProjectStatus;
  statusLine?: string;
  accent: number;
  accent2: number;
  images: ProjectImages;
}

const images = (id: string, screens: number, art = true): ProjectImages => ({
  logo: `projects/${id}/logo.png`,
  sign: `projects/${id}/sign.jpg`,
  plaque: `projects/${id}/plaque.jpg`,
  billboard: `projects/${id}/billboard.jpg`,
  poster: `projects/${id}/poster.jpg`,
  banner: `projects/${id}/banner.jpg`,
  screens: Array.from({ length: screens }, (_, i) => `projects/${id}/screen-${i + 1}.jpg`),
  ...(art ? { art: `projects/${id}/art.jpg` } : {}),
});

/** Name of the island shown on the start screen. */
export const WORLD_NAME = 'Darb Island';

/** Darb's own base palette (kept as the district's base). */
export const DARB = { forest: 0x0e3527, deep: 0x03110c, gold: 0xd9a54c, goldPale: 0xfbe7bd, ivory: 0xfbf7ec };

export const PROJECTS: ProjectConfig[] = [
  {
    id: 'darb-city',
    name: 'Darb City',
    short: 'Darb City',
    tagline: 'Every business, in every city, town and village, one search away.',
    what: 'A local business directory for Israel. Describe what you need in Hebrew, Arabic or English and Darb finds the business, shows it on a map of the whole region and tells you if it is open now. 13,000+ real businesses across 1,138 places.',
    role: 'Founder · product engineering · experience architecture',
    status: 'live',
    building: 'Central tower',
    accent: 0xd9a54c,
    accent2: 0xfbe7bd,
    street: 'Darb City Boulevard',
    cache: { name: 'Darb City vault', weapon: 'carbine' },
    images: images('darb-city', 3),
  },
  {
    id: 'yellowshifts',
    name: 'YellowShifts',
    short: 'YellowShifts',
    tagline: 'Workforce management for fuel stations.',
    what: 'Weekly scheduling, NFC attendance and hours reporting for fuel-station teams. Workers clock in by tapping an NFC tag at the counter; managers build schedules and export hours reports.',
    role: 'Product engineering · mobile systems · workforce operations',
    status: 'pilot',
    statusLine: 'In progress: in pilot at a working station; native worker app in progress',
    building: 'Fuel station',
    accent: 0xfcbc00,
    accent2: 0xd10040,
    street: 'YellowShifts Pier',
    cache: { name: 'YellowShifts shift locker', weapon: 'smg' },
    images: images('yellowshifts', 3, false),
  },
  {
    id: 'darb-kinton',
    name: 'Darb Kinton',
    short: 'Kinton',
    tagline: 'Only your devices can open it.',
    what: 'Send files, links and clipboard text between any of your devices, or to a friend\'s browser with nothing installed. One self-hosted Go binary, end-to-end encrypted, peer to peer.',
    role: 'Owner · concept, architecture and plan',
    status: 'planned',
    statusLine: 'In progress: planning package, no code yet',
    building: 'Waterfront relay station',
    accent: 0x5ad1e6,
    accent2: 0xd9a54c,
    street: 'Kinton Promenade',
    cache: { name: 'Kinton relay case', weapon: 'smg' },
    images: images('darb-kinton', 3),
  },
  {
    id: 'darb-juryoku',
    name: 'Darb Juryoku',
    short: 'Juryoku',
    tagline: 'Sit back into the golden outline.',
    what: 'A webcam app that runs in the browser while you code. It tracks your neck and shoulders, learns your own good and bad posture, and nudges you when you slouch. Everything stays on your device.',
    role: 'Owner · product, design and engineering',
    status: 'in-progress',
    statusLine: 'In progress: phases 0–3 done (28%); live camera and pose pipeline next',
    building: 'Posture training gym',
    accent: 0x9d8cff,
    accent2: 0xd9a54c,
    street: 'Juryoku Street',
    cache: { name: 'Juryoku gravity crate', weapon: 'scatter' },
    images: images('darb-juryoku', 3),
  },
  {
    id: 'darb-ki',
    name: 'Darb Ki',
    short: 'Ki',
    tagline: 'Feel them coming.',
    what: 'Defensive security research. Honeypot sensors in several regions record real attacks, a model sorts each session into bots, crypto-miners and humans, and a live 3D globe shows them arriving.',
    role: 'Owner · concept, architecture and plan',
    status: 'planned',
    statusLine: 'In progress: planning package, nothing built yet',
    building: 'Security bunker',
    accent: 0xff7a3d,
    accent2: 0x7fe0b4,
    street: 'Ki Pier',
    cache: { name: 'Ki watchtower strongbox', weapon: 'launcher' },
    images: images('darb-ki', 3),
  },
  {
    id: 'darb-budokai',
    name: 'Darb Budokai',
    short: 'Budokai',
    tagline: 'The RPG your real life powers.',
    what: 'A game world driven by what you actually do: good posture refills stamina, a code review is a boss fight, a study session teaches a spell. Each night the day plays back as a battle log on a 3D world map.',
    role: 'Owner · product, design system and prototype',
    status: 'in-progress',
    statusLine: 'In progress: 27%, clickable prototype done; core domain and rules engine next',
    building: 'Tournament arena',
    accent: 0xe0645c,
    accent2: 0xffd27a,
    street: 'Budokai Avenue',
    cache: { name: 'Budokai champion\'s chest', weapon: 'scatter' },
    images: images('darb-budokai', 4),
    rooms: [
      {
        id: 'darb-capsule',
        name: 'Darb Capsule',
        tagline: 'Your character, in your pocket.',
        what: 'The mobile companion to Darb Budokai: character sheet and today\'s quests on the phone, offline habit check-ins, and a home-screen widget whose health and stamina follow your real day.',
        role: 'Owner · concept and plan',
        status: 'planned',
        statusLine: 'In progress: planning package, awaiting review; nothing built yet',
        accent: 0x3fb37a,
        accent2: 0xff9a3c,
        images: images('darb-capsule', 2),
      },
      {
        id: 'darb-genki',
        name: 'Darb Genki',
        tagline: 'Every service lends its light.',
        what: 'Runs Darb Budokai\'s services on Kubernetes with Helm, traces every request with OpenTelemetry, and breaks things on purpose with chaos drills. Its Mesh Map draws each request as a point of light on the roads between services.',
        role: 'Owner · concept and plan',
        status: 'planned',
        statusLine: 'In progress: planning package, nothing built yet',
        accent: 0xfff1cc,
        accent2: 0xd9a54c,
        images: images('darb-genki', 2),
      },
    ],
  },
  {
    id: 'darb-sennin',
    name: 'Darb Sennin',
    short: 'Sennin',
    tagline: 'Honest review. Praise only when it is earned.',
    what: 'Solve problems in real code or rough pseudo code. A .NET backend runs it in a sandbox against hidden tests, and a strict reviewer says plainly what is wrong, slow or incomplete, with the evidence for every grade.',
    role: 'Owner · product, design system and prototype',
    status: 'in-progress',
    statusLine: 'In progress: phases 0–3 done; clickable prototype of every screen on demo data',
    building: 'Training academy',
    accent: 0xfbf7ec,
    accent2: 0xd9a54c,
    street: 'Sennin Way',
    cache: { name: 'Sennin examiner\'s case', weapon: 'lance' },
    images: images('darb-sennin', 4),
  },
  {
    id: 'darb-scouter',
    name: 'Darb Scouter',
    short: 'Scouter',
    tagline: 'Reads every new junior software job in Israel each morning and tells me honestly how well I fit.',
    what: 'Scans job boards every morning, checks each post against my CV and gives it a match score out of 10,000, with a quote from the post behind every point. Its first live scan read 1,294 listings.',
    role: 'Built end to end for my own job search',
    status: 'live',
    statusLine: 'In progress: runs every day; evals and semantic skill matching still open',
    building: 'Radar tower',
    accent: 0x8dffb6,
    accent2: 0xffb547,
    street: 'Scouter Road',
    cache: { name: 'Scouter lock-on case', weapon: 'lance' },
    images: images('darb-scouter', 3, false),
  },
];

/** Streets of the district, each named after a project (see `street` above). Keys are used by the map builder. */
export const STREETS = {
  northSouthWest: 'Juryoku Street',
  northSouthEast: 'Scouter Road',
  eastWestNorth: 'Budokai Avenue',
  eastWestMiddle: 'Darb City Boulevard',
  eastWestSouth: 'Sennin Way',
  promenade: 'Kinton Promenade',
  pierWest: 'YellowShifts Pier',
  pierEast: 'Ki Pier',
} as const;

/** The open square on the harbour (the one lot without a project building). */
export const PLAZA_NAME = 'Darb Plaza';

export const projectById = (id: string) => PROJECTS.find((p) => p.id === id);
