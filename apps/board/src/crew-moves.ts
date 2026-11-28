import type { Layout, Point } from './layout.ts';
import type { RunView } from './projection.ts';
import type { Scene } from './scene.ts';

/**
 * How each agent of the cast comes in and how it goes out (ADR-0021, docs/diseno.md §11). The cast
 * arrives once, when it mounts at the start of the run: each agent steps out of a door on its place,
 * by turns. Nobody walks in, and nobody comes again while the run goes on. When the run closes on its
 * route they leave in a relay, one by one: the first ones go back through a door, and the last walks
 * to Cierre and slides down the last line out of the window (ADR-0019). Pure: the way is a list of
 * points, the same for the same run and the same window, and motion.css plays it once. Nothing here
 * says a state: the crew is decoration, and the circuit is still drawn only from the stored events.
 */

export type MoveKind = 'door' | 'out' | 'leave';

export interface Slide {
  /** From the feet at Cierre to past the edge of the window, along the last line. */
  readonly by: Point;
  /** The feet at Cierre, where the figure leans back as it slides. */
  readonly origin: Point;
  /** The lean, in degrees: back against the way it slides. */
  readonly turn: number;
  readonly atMs: number;
}

export interface CrewMove {
  readonly kind: MoveKind;
  /** WALK_POINTS offsets from the agent's place, evenly spaced along the way: empty at a door. */
  readonly walk: readonly Point[];
  readonly walkMs: number;
  /** When it starts: after the cast mounts, or after the run closes. */
  readonly atMs: number;
  readonly slide: Slide | null;
}

/** What a move needs to know of an agent: where it rests, and how it is drawn there. */
export interface Placed {
  readonly key: string;
  /** Where it rests: the tube's center line, or the bubble's rim. */
  readonly at: Point;
  /** Its station, or the two stations of its tube. */
  readonly on: readonly string[];
  /** Its feet, in the window. */
  readonly feet: Point;
  /** How tall it is in the window, in px: how far past the edge it ends. */
  readonly height: number;
}

/** The points of a walk: motion.css has one keyframe each, evenly spaced (6.25 % apart). */
export const WALK_POINTS = 17;
/** A walk's speed, in px per ms: about a window's width in four seconds at 1536 px. */
const WALK_SPEED = 0.42;
export const WALK_MIN_MS = 900;
export const WALK_MAX_MS = 4800;
/** Every other point lifts the figure a little: its steps. */
const STEP_LIFT = 3;
/** The cast comes out of its doors by turns, this far apart (ADR-0021). */
export const ARRIVAL_STEP_MS = 450;
/** The relay waits this long after Cierre completes, so the close reads first, and then one leaves at each step. */
export const LEAVE_AFTER_MS = 500;
export const RELAY_STEP_MS = 700;
/** The lean back of a figure on the slide, in degrees. */
const SLIDE_LEAN = 28;

/** To a tenth of a px, with no negative zero: it would be written «-0px». */
const round = (value: number) => Math.round(value * 10) / 10 + 0;
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

/** A line's way out of the window: where it crosses the window grown by `margin` on every side. */
export function leavingPoint(from: Point, far: Point, layout: Layout, margin: number): Point {
  const dx = far.x - from.x;
  const dy = far.y - from.y;
  const limits = [dx > 0 ? (layout.width + margin - from.x) / dx : dx < 0 ? (-margin - from.x) / dx : Infinity, dy > 0 ? (layout.height + margin - from.y) / dy : dy < 0 ? (-margin - from.y) / dy : Infinity];
  const t = Math.min(1, Math.max(0, Math.min(...limits)));
  return { x: from.x + dx * t, y: from.y + dy * t };
}

/** The stations, linked by the tubes a figure may walk: the main way and the branch, both ways. */
function graphOf(scene: Scene): ReadonlyMap<string, readonly string[]> {
  const links = new Map<string, string[]>();
  const link = (a: string, b: string) => links.set(a, [...(links.get(a) ?? []), b]);
  for (const entry of scene.edges) {
    if (entry.edge.kind !== 'main' && entry.edge.kind !== 'branch') continue;
    link(entry.edge.from, entry.edge.to);
    link(entry.edge.to, entry.edge.from);
  }
  return links;
}

/** The fewest stations from `start` to any of `goals`, both included; null if none is reached. */
export function stationsBetween(scene: Scene, start: string, goals: readonly string[]): string[] | null {
  const links = graphOf(scene);
  const previous = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  for (let index = 0; index < queue.length; index++) {
    const current = queue[index] as string;
    if (goals.includes(current)) {
      const way: string[] = [];
      for (let step: string | null = current; step !== null; step = previous.get(step) ?? null) way.unshift(step);
      return way;
    }
    for (const next of links.get(current) ?? []) {
      if (previous.has(next)) continue;
      previous.set(next, current);
      queue.push(next);
    }
  }
  return null;
}

/** WALK_POINTS points evenly spaced along a broken line, every other one lifted for a step. */
export function resample(points: readonly Point[]): Point[] {
  const lengths = points.slice(1).map((point, index) => distance(points[index] as Point, point));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  return Array.from({ length: WALK_POINTS }, (_, index) => {
    let left = (total * index) / (WALK_POINTS - 1);
    let segment = 0;
    while (segment < lengths.length - 1 && left > (lengths[segment] ?? 0)) left -= lengths[segment++] ?? 0;
    const from = points[segment] as Point;
    const to = points[segment + 1] ?? from;
    const share = (lengths[segment] ?? 0) === 0 ? 0 : left / (lengths[segment] ?? 1);
    const lift = index % 2 === 1 ? STEP_LIFT : 0;
    return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share - lift };
  });
}

const lengthOf = (points: readonly Point[]) => points.slice(1).reduce((sum, point, index) => sum + distance(points[index] as Point, point), 0);
const walkMsOf = (points: readonly Point[]) => Math.round(Math.min(WALK_MAX_MS, Math.max(WALK_MIN_MS, lengthOf(points) / WALK_SPEED)));
/** The walk as offsets from where the figure stands: the last one is (0, 0) on arrival. */
const offsets = (points: readonly Point[], at: Point) => resample(points).map((point) => ({ x: round(point.x - at.x), y: round(point.y - at.y) }));

interface Line {
  readonly station: string;
  readonly from: Point;
  readonly far: Point;
}

/** The last line, from Cierre to past the edge of the window. */
function exitLine(scene: Scene): Line | null {
  const exit = scene.edges.find((entry) => entry.edge.kind === 'exit');
  return exit === undefined ? null : { station: exit.edge.from, from: exit.from, far: exit.to };
}

/** The last of the relay walks to Cierre, under its bubble, and slides down the last line out of the window. */
function leaveOf(figure: Placed, scene: Scene, layout: Layout, atMs: number): CrewMove | null {
  const exit = exitLine(scene);
  if (exit === null) return null;
  const stations = stationsBetween(scene, exit.station, figure.on);
  if (stations === null) return null;
  const way = [figure.at, ...[...stations].reverse().flatMap((id) => layout.places[id] ?? [])];
  const walkMs = walkMsOf(way);
  const lift = { x: figure.feet.x - figure.at.x, y: figure.feet.y - figure.at.y };
  const out = leavingPoint(exit.from, exit.far, layout, figure.height * 2);
  const by = { x: round(out.x - exit.from.x), y: round(out.y - exit.from.y) };
  const origin = { x: round(exit.from.x + lift.x), y: round(exit.from.y + lift.y) };
  const slide = { by, origin, turn: by.x < 0 ? SLIDE_LEAN : -SLIDE_LEAN, atMs: atMs + walkMs };
  return { kind: 'leave', walk: offsets(way, figure.at), walkMs, atMs, slide };
}

/** A run that ended on its route: every station completed or skipped, Cierre among the completed. */
export function closedOnRoute(view: RunView): boolean {
  return view.finished && view.stations.every((station) => station.status === 'completed' || station.status === 'skipped');
}

/** Each agent's move: out of its door by turns; once the run closed on its route, the relay out, the last by the slide. */
export function movesFor(figures: readonly Placed[], view: RunView, scene: Scene, layout: Layout): CrewMove[] {
  const closed = closedOnRoute(view);
  return figures.map((figure, index) => {
    if (!closed) return { kind: 'door', walk: [], walkMs: 0, atMs: index * ARRIVAL_STEP_MS, slide: null };
    const atMs = LEAVE_AFTER_MS + index * RELAY_STEP_MS;
    const slides = index === figures.length - 1 ? leaveOf(figure, scene, layout, atMs) : null;
    return slides ?? { kind: 'out', walk: [], walkMs: 0, atMs, slide: null };
  });
}
