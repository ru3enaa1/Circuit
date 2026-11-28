import type { CircuitInfo } from './api.ts';
import { movesFor, type CrewMove } from './crew-moves.ts';
import type { Layout, Point, StationPlace } from './layout.ts';
import { POSES, POSE_BOX, type Accent, type Pose } from './crew-poses.ts';
import type { RunView, StationView } from './projection.ts';
import { connectionsOf, overlaps, reachOf, sceneOf, type Box, type Reserved, type Scene } from './scene.ts';
import { TUBE_SCALE, toward } from './shape.ts';
import { crossesLine, orbitLines, type OrbitLine } from './side-panels.ts';
import { generator, seedOf } from './seed.ts';

export { generator, seedOf };

/**
 * The crew (docs/diseno.md §11, ADR-0021): a cast of two to four agents, fixed for the whole run.
 * Some stand on the rim of a station, its agents; the rest on the tubes, standing or sitting on them.
 * Where each one goes, and its poses, come once from the run's seed, the window and the tubes, which
 * do not change while the run goes on: an agent never moves from its place, it only changes its pose.
 * Its place is reserved in the scene before any node exists (sceneOf's `reserved`), so the nodes and
 * the texts keep off it from the first frame. Decoration only: the poses repeat what the stations
 * show, and the same run always puts the cast the same way (CLAUDE.md, «Reproducible»). Pure.
 */

export interface Home {
  readonly kind: 'station' | 'rail';
  /** Its station, or the two stations of its tube. */
  readonly on: readonly string[];
  /** Where it rests: on the bubble's rim, or on the tube's center line, in px. */
  readonly ground: Point;
  /** How far above the ground a standing pose has its feet: the tube's top edge; 0 on a rim. */
  readonly lift: number;
}

export interface Agent {
  /** The run and its number: the same while the run lasts, so React never mounts it anew. */
  readonly key: string;
  readonly home: Home;
  readonly scale: number;
  /** Its pose until the request reaches its station or crosses its tube. */
  readonly rest: Pose;
  /** Its pose from then on. */
  readonly work: Pose;
  /** The box of every pose it may take there: what nothing else may cover. */
  readonly box: Box;
}

/** The cast and what it reserves in the scene. */
export interface Cast extends Reserved {
  readonly agents: readonly Agent[];
}

export interface CrewFigure {
  readonly key: string;
  readonly pose: Pose;
  readonly ground: Point;
  readonly scale: number;
  /** The point of the pose's box that rests on the ground, the lift included. */
  readonly anchor: Point;
  /** The agent's box, the same in every pose. */
  readonly box: Box;
  readonly on: readonly string[];
  /** A pink prop drawn yellow, when the figure stands by a pink station (§11). */
  readonly pinkAsYellow: boolean;
  /** How it comes in, or goes out (ADR-0021). */
  readonly move: CrewMove;
}

/** A figure is as tall as the circuit's R: smaller than any station (§11). */
const HEIGHT_SCALE = 1;
/** From the top of the head to the feet, in the pose's box. */
const POSE_HEIGHT = 105;
/** The cover starts this far above the head's center: the head's radius and a hat. */
const COVER_TOP = 12;
/** Tubes steeper than this make no floor to stand on. */
const MAX_SLOPE = (40 * Math.PI) / 180;
/** Where along a tube an agent may stand, as a share of its length. */
const SPOTS = [0.3, 0.4, 0.5, 0.6, 0.7] as const;
const MIN_AGENTS = 2;
const MAX_AGENTS = 4;
/** On a bubble an agent stands on its upper half, every 15°: on top of its station, never under it. */
const POST_ANGLES = [-90, -75, -105, -60, -120, -45, -135, -30, -150].map((degrees) => (degrees * Math.PI) / 180);
/** A post this close to a tube or a line, in radians, leaves no room for the nodes beside them. */
const POST_CLEARANCE = (35 * Math.PI) / 180;
/** The most nodes a station opens: Clasificación's four, or Cierre's three results and its log, and one to spare. */
const MOST_NODES = 5;
/** Kept free around an agent, in px. */
const CLEARANCE = 4;
/** The corners the header and the clock take (§6), in px at any size; the dock takes the bottom band. */
const HEADER_HEIGHT = 200;
const HEADER_WIDTH = 410;
const CLOCK_WIDTH = 230;
const CLOCK_HEIGHT = 170;
const TOOLS_WIDTH = 230;
const TOOLS_HEIGHT = 130;
const NARROW_HEADER_HEIGHT = 160;
/** A figure this close to a pink station takes a yellow prop instead of a pink one (§11). */
const PINK_REACH_SCALE = 3;

/** How an agent rests on its station, and how it works there: B7's pose for that station, or the clipboard. */
const STATION_REST = ['sentado', 'siembra', 'firme'] as const;
const WORK_DEFAULT = 'portapapeles';
/** On the tubes, the poses of play: two of them for each agent, before and after the request passes. */
const RAIL_POSES = ['barre', 'se-asoma', 'empuja', 'cafe', 'mide', 'saluda', 'sentado'] as const;
/** In a stop, a failure or while the person decides, and to walk away: the same agent, standing firm. */
const FIRM = 'firme';

function poseOf(id: string): Pose {
  const pose = POSES.find((entry) => entry.id === id);
  if (pose === undefined) throw new Error(`No pose ${id}`);
  return pose;
}

function shuffled<T>(items: readonly T[], next: () => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(next() * (index + 1));
    [copy[index], copy[other]] = [copy[other] as T, copy[index] as T];
  }
  return copy;
}

/** In a stop, a failure or while the person decides, only serious poses (§11). */
export function seriousOnly(view: RunView): boolean {
  const waiting = view.stations.find((station) => station.id === view.waitingAt);
  return waiting?.decidedBy === 'person' || view.stations.some((station) => station.status === 'stopped' || station.status === 'failed');
}

function isPinkStation(station: StationView): boolean {
  return station.status === 'stopped' || station.status === 'failed' || (station.status === 'waiting' && station.decidedBy === 'person');
}

/** The page's own parts an agent must leave free: the header, the clock, the tools and the dock. */
function framesOf(layout: Layout): Box[] {
  const { width, height } = layout;
  const header = layout.narrow ? [{ x: width / 2, y: NARROW_HEADER_HEIGHT / 2, w: width, h: NARROW_HEADER_HEIGHT }] : [{ x: HEADER_WIDTH / 2, y: HEADER_HEIGHT / 2, w: HEADER_WIDTH, h: HEADER_HEIGHT }];
  return [
    ...header,
    { x: width - CLOCK_WIDTH / 2, y: CLOCK_HEIGHT / 2, w: CLOCK_WIDTH, h: CLOCK_HEIGHT },
    { x: TOOLS_WIDTH / 2, y: height - TOOLS_HEIGHT / 2, w: TOOLS_WIDTH, h: TOOLS_HEIGHT },
    { x: width / 2, y: height - layout.bottom / 2, w: width, h: layout.bottom },
  ];
}

/** Where a pose's box goes at a home: the point of the box that rests on the ground, and the box in px. */
export function placement(pose: Pose, home: Pick<Home, 'ground' | 'lift'>, scale: number): { readonly anchor: Point; readonly box: Box } {
  const ax = (pose.feet[0][0] + pose.feet[1][0]) / 2;
  // A sitting pose rests its seat on the ground; a standing one, its feet, `lift` above it.
  const ay = pose.seat ?? POSE_BOX.feet + home.lift / scale;
  const top = home.ground.y + ((pose.top ?? pose.head[1] - COVER_TOP) - ay) * scale;
  const bottom = home.ground.y + (POSE_BOX.feet - ay) * scale;
  const left = home.ground.x - ax * scale;
  // The whole width of the pose's box: a broom, a ball or a tape reaches to its sides.
  return { anchor: { x: ax, y: ay }, box: { x: left + (POSE_BOX.width / 2) * scale, y: (top + bottom) / 2, w: POSE_BOX.width * scale, h: bottom - top } };
}

function union(boxes: readonly Box[]): Box {
  const left = Math.min(...boxes.map((box) => box.x - box.w / 2));
  const right = Math.max(...boxes.map((box) => box.x + box.w / 2));
  const top = Math.min(...boxes.map((box) => box.y - box.h / 2));
  const bottom = Math.max(...boxes.map((box) => box.y + box.h / 2));
  return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top };
}

/** The angular distance between two directions, in [0, π]. */
function apart(a: number, b: number): number {
  const turn = Math.abs(a - b) % (2 * Math.PI);
  return turn > Math.PI ? 2 * Math.PI - turn : turn;
}

/** What every candidate place is checked against: fixed while the run goes on. */
interface Ground {
  readonly layout: Layout;
  readonly scene: Scene;
  readonly lines: readonly OrbitLine[];
  readonly fixed: readonly Box[];
  readonly connections: (angles: ReadonlyMap<string, number>) => ReadonlyMap<string, readonly number[]>;
}

const ballOf = (place: StationPlace): Box => ({ x: place.x, y: place.y, w: place.r * 2, h: place.r * 2 });

/** Whether a box is free: in the window, off the page's frames, the other agents, the stations and their nodes, and the lines. */
function isFree(box: Box, ground: Ground, taken: readonly Box[], angles: ReadonlyMap<string, number>, own: { readonly station?: string; readonly line?: OrbitLine }): boolean {
  const { layout, scene } = ground;
  if (box.x - box.w / 2 < 0 || box.x + box.w / 2 > layout.width || box.y - box.h / 2 < 0 || box.y + box.h / 2 > layout.height - layout.bottom) return false;
  if ([...ground.fixed, ...taken].some((other) => overlaps(box, other, CLEARANCE))) return false;
  const connections = ground.connections(angles);
  for (const entry of scene.stations) {
    const { place, station } = entry;
    if (station.id !== own.station && overlaps(box, ballOf(place), CLEARANCE)) return false;
    if (reachOf(place, layout, connections.get(station.id) ?? [], MOST_NODES).some((arm) => overlaps(box, arm, CLEARANCE))) return false;
  }
  // A line under a bubble is not drawn: only what shows of it counts.
  const hidden = (point: Point) => scene.stations.some(({ place }) => Math.hypot(point.x - place.x, point.y - place.y) < place.r);
  return ground.lines.every((line) => line === own.line || !crossesLine(box, line, CLEARANCE, hidden));
}

/** The candidate posts of a station: the upper half of its rim, away from its tubes and lines, the top first. */
function postsOf(connections: readonly number[]): number[] {
  return POST_ANGLES.filter((angle) => connections.every((connection) => apart(angle, connection) >= POST_CLEARANCE));
}

function stationAgent(station: StationView, ground: Ground, taken: readonly Box[], angles: Map<string, number>, next: () => number, scale: number): Agent | null {
  const entry = ground.scene.stations.find((each) => each.station.id === station.id);
  if (entry === undefined) return null;
  const rest = poseOf(STATION_REST[Math.floor(next() * STATION_REST.length)] ?? FIRM);
  const work = POSES.find((pose) => pose.near === station.id) ?? poseOf(WORK_DEFAULT);
  for (const angle of postsOf(ground.connections(angles).get(station.id) ?? [])) {
    const home: Home = { kind: 'station', on: [station.id], ground: toward(entry.place, angle, entry.place.r), lift: 0 };
    const box = union([rest, work, poseOf(FIRM)].map((pose) => placement(pose, home, scale).box));
    const withPost = new Map(angles).set(station.id, angle);
    if (!isFree(box, ground, taken, withPost, { station: station.id })) continue;
    angles.set(station.id, angle);
    return { key: '', home, scale, rest, work, box };
  }
  return null;
}

interface Spot {
  readonly home: Home;
  readonly line: OrbitLine;
}

/** The points of the tubes an agent can stand or sit on: not too steep, at fixed shares of their length. */
function spotsOf(ground: Ground): Spot[] {
  const half = (ground.layout.radius * TUBE_SCALE) / 2;
  return ground.scene.edges.flatMap((entry) => {
    if (entry.edge.kind !== 'main' && entry.edge.kind !== 'branch') return [];
    const line = ground.lines.find((each) => each.from === entry.from && each.to === entry.to);
    const angle = Math.atan2(entry.to.y - entry.from.y, entry.to.x - entry.from.x);
    const slope = Math.abs(Math.atan(Math.tan(angle)));
    if (slope > MAX_SLOPE || line === undefined) return [];
    return SPOTS.map((share) => {
      const center = { x: entry.from.x + (entry.to.x - entry.from.x) * share, y: entry.from.y + (entry.to.y - entry.from.y) * share };
      // The tube's top edge is higher than its center by half its width, along the vertical.
      return { line, home: { kind: 'rail' as const, on: [entry.edge.from, entry.edge.to], ground: center, lift: half / Math.cos(slope) } };
    });
  });
}

function railAgent(spots: readonly Spot[], poses: readonly [Pose, Pose], ground: Ground, taken: readonly Box[], angles: ReadonlyMap<string, number>, scale: number): Agent | null {
  const [rest, work] = poses;
  for (const spot of spots) {
    const box = union([rest, work, poseOf(FIRM)].map((pose) => placement(pose, spot.home, scale).box));
    if (isFree(box, ground, taken, angles, { line: spot.line })) return { key: '', home: spot.home, scale, rest, work, box };
  }
  return null;
}

/**
 * The run's cast, once: how many (two to four), how many on a station (at least one, and at least
 * one on the tubes), which stations, which tubes and which poses, all from the seed. A place that
 * leaves no room is passed over, so a small window may hold fewer.
 */
export function castFor(runId: number | null, view: RunView, layout: Layout, info: CircuitInfo): Cast {
  const runKey = String(runId ?? 'idle');
  const next = generator(seedOf(`circuit-cast-${runKey}`));
  const count = MIN_AGENTS + Math.floor(next() * (MAX_AGENTS - MIN_AGENTS + 1));
  const onStations = 1 + Math.floor(next() * (count - 1));
  const scene = sceneOf(view, layout, info);
  const stop = scene.edges.flatMap((entry) => (entry.stop === null ? [] : [{ x: entry.stop.center.x, y: entry.stop.center.y, w: entry.stop.r * 2, h: entry.stop.r * 2 }, entry.stop.label]));
  const ground: Ground = { layout, scene, lines: orbitLines(scene, layout), fixed: [...framesOf(layout), ...stop], connections: (angles) => connectionsOf(view, layout, { angles, boxes: [] }) };
  const scale = (layout.radius * HEIGHT_SCALE) / POSE_HEIGHT;
  const angles = new Map<string, number>();
  const agents: Agent[] = [];
  const taken = () => agents.map((agent) => agent.box);
  for (const station of shuffled(view.stations, next)) {
    if (agents.length === onStations) break;
    const agent = stationAgent(station, ground, taken(), angles, next, scale);
    if (agent !== null) agents.push(agent);
  }
  const spots = shuffled(spotsOf(ground), next);
  const railPoses = shuffled(RAIL_POSES, next).map(poseOf);
  for (let pair = 0; agents.length < count && pair * 2 + 1 < railPoses.length; pair++) {
    const agent = railAgent(spots, [railPoses[pair * 2] as Pose, railPoses[pair * 2 + 1] as Pose], ground, taken(), angles, scale);
    if (agent !== null) agents.push(agent);
  }
  // The relay leaves in this order, the last one by the slide: mixed, so a station agent may be last.
  const cast = shuffled(agents, next).map((agent, index) => ({ ...agent, key: `${runKey}-agente-${index + 1}` }));
  return { agents: cast, angles, boxes: cast.map((agent) => agent.box) };
}

/** The request is at the agent's station, or has crossed its tube. */
function reached(agent: Agent, view: RunView): boolean {
  if (agent.home.kind === 'station') {
    const station = view.stations.find((each) => each.id === agent.home.on[0]);
    return station !== undefined && station.status !== 'pending' && station.status !== 'skipped';
  }
  return view.edges.some((edge) => edge.from === agent.home.on[0] && edge.to === agent.home.on[1] && edge.taken);
}

/** The pose for this frame: rest or work; firm in a stop, a failure or while the person decides, and to walk away. */
export function poseFor(agent: Agent, view: RunView, walksAway: boolean): Pose {
  const pose = reached(agent, view) ? agent.work : agent.rest;
  if (seriousOnly(view) && pose.tone === 'juego') return poseOf(FIRM);
  if (walksAway && pose.seat !== undefined) return poseOf(FIRM);
  return pose;
}

/** The cast as this frame draws it: each agent's pose, its prop's color and its move. */
export function crewFor(cast: Cast, view: RunView, scene: Scene, layout: Layout): readonly CrewFigure[] {
  const pinkStations = view.stations.filter(isPinkStation);
  const pinkPlaces = pinkStations.flatMap((station) => layout.places[station.id] ?? []);
  const last = cast.agents.length - 1;
  const poses = cast.agents.map((agent, index) => poseFor(agent, view, index === last));
  const moves = movesFor(
    cast.agents.map((agent, index) => {
      const { anchor } = placement(poses[index] as Pose, agent.home, agent.scale);
      const feet = { x: agent.home.ground.x, y: agent.home.ground.y + (POSE_BOX.feet - anchor.y) * agent.scale };
      return { key: agent.key, at: agent.home.ground, on: agent.home.on, feet, height: agent.box.h };
    }),
    view,
    scene,
    layout,
  );
  return cast.agents.map((agent, index) => {
    const pose = poses[index] as Pose;
    const { box } = agent;
    // Beside a pink station is on it, on one of its tubes, or within reach of it.
    const pinkAsYellow =
      pinkStations.some((station) => agent.home.on.includes(station.id)) || pinkPlaces.some((place) => Math.hypot(place.x - box.x, place.y - box.y) < place.r * PINK_REACH_SCALE);
    const { anchor } = placement(pose, agent.home, agent.scale);
    return { key: agent.key, pose, ground: agent.home.ground, scale: agent.scale, anchor, box, on: agent.home.on, pinkAsYellow, move: moves[index] as CrewMove };
  });
}

/** The color a prop is drawn in, with the pink one turned yellow by a pink station. */
export function accentOf(accent: Accent, pinkAsYellow: boolean): Accent {
  return accent === 'pink' && pinkAsYellow ? 'yellow' : accent;
}
