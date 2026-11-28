import type { CSSProperties } from 'react';

import type { CrewMove } from '../crew-moves.ts';
import { accentOf, type CrewFigure } from '../crew.ts';
import { POSE_BOX, type Accent, type Joint, type Pose } from '../crew-poses.ts';

/**
 * The cast (docs/diseno.md §11, ADR-0021): each agent as B7 draws it, a short flat shadow, limbs of
 * line, joints of dot and a head of ball, with its props in the palette's colors. Decoration: hidden
 * from assistive technology. An agent is the same element for the whole run, keyed by the run and its
 * number: it steps out of its door once, when the cast mounts; a new pose moves its joints there (the
 * `d` of its paths, every pose with the same commands); and once the run closes it goes back through a
 * door, or, the last, walks to Cierre and slides down the last line. The times come from crew-moves.ts
 * as custom properties, and motion.css plays them: no state and no timer here.
 */

const COLORS: Readonly<Record<Accent, string>> = {
  yellow: 'var(--yellow)',
  pink: 'var(--pink)',
  bone: 'var(--bone)',
  background: 'var(--bg)',
};

const HEAD = 11;
const JOINT = 3.2;
const SHADOW_HEIGHT = 2.6;
const SHADOW_EXTRA = 9;

/** The door an agent steps out of, in the pose's box: as wide as a figure with its arms down. */
const DOOR_WIDTH = 50;
const DOOR_KNOB = 3.2;
/** The door reaches from the floor to this far above the head's center, as the figure's cover does. */
const DOOR_ABOVE_HEAD = 12;

const circle = ([x, y]: Joint, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const line = (...points: readonly Joint[]) => `M${points.map(([x, y]) => `${x} ${y}`).join('L')}`;
const round = (value: number) => Math.round(value * 100) / 100;

/** The body's lines: the same commands in every pose, so CSS moves one pose into another. */
export function limbsOf(pose: Pose): string {
  return (
    line(pose.head, pose.neck, pose.hip) +
    line(pose.neck, pose.elbows[0], pose.hands[0]) +
    line(pose.neck, pose.elbows[1], pose.hands[1]) +
    line(pose.hip, pose.knees[0], pose.feet[0]) +
    line(pose.hip, pose.knees[1], pose.feet[1])
  );
}

export function jointsOf(pose: Pose): string {
  return circle(pose.head, HEAD) + [pose.neck, pose.hip, ...pose.elbows, ...pose.hands, ...pose.knees, ...pose.feet].map((joint) => circle(joint, JOINT)).join('');
}

/** The path's shape as an attribute and as the CSS property that transitions it. */
const shaped = (d: string) => ({ d, style: { d: `path("${d}")` } as CSSProperties });

/** The door of B7's lines and dots: a dark doorway in a bone frame, and a leaf that swings open on its hinge. */
function Door({ pose, atMs, out }: { readonly pose: Pose; readonly atMs: number; readonly out: boolean }) {
  const feetX = (pose.feet[0][0] + pose.feet[1][0]) / 2;
  const top = pose.top ?? pose.head[1] - DOOR_ABOVE_HEAD;
  const x = feetX - DOOR_WIDTH / 2;
  const height = POSE_BOX.feet - top;
  return (
    <g className={`crew__door${out ? ' is-out' : ''}`} style={{ '--door-at': `${atMs}ms` } as CSSProperties}>
      <rect className="crew__door-way" x={x} y={top} width={DOOR_WIDTH} height={height} />
      <g className="crew__door-leaf">
        <rect className="crew__door-panel" x={x} y={top} width={DOOR_WIDTH} height={height} />
        <path className="crew__door-knob" d={circle([x + DOOR_WIDTH - 9, top + height * 0.55], DOOR_KNOB)} />
      </g>
    </g>
  );
}

const px = (value: number) => `${value}px`;

/** The way as the custom properties motion.css reads: --w0x … --w16x, the time and the start. */
function walkStyle(move: CrewMove): CSSProperties {
  const points = Object.fromEntries(move.walk.flatMap((point, index) => [[`--w${index}x`, px(point.x)], [`--w${index}y`, px(point.y)]]));
  return { ...points, '--walk-ms': `${move.walkMs}ms`, '--walk-at': `${move.atMs}ms` } as CSSProperties;
}

function slideStyle(move: CrewMove): CSSProperties | undefined {
  const { slide } = move;
  if (slide === null) return undefined;
  return {
    '--slide-x': px(slide.by.x),
    '--slide-y': px(slide.by.y),
    '--slide-turn': `${slide.turn}deg`,
    '--slide-at': `${slide.atMs}ms`,
    transformOrigin: `${px(slide.origin.x)} ${px(slide.origin.y)}`,
  } as CSSProperties;
}

function Body({ figure }: { readonly figure: CrewFigure }) {
  const { pose } = figure;
  const [left, right] = pose.feet;
  return (
    <g className="crew__body">
      {/* A sitting agent casts no shadow on the floor: it fades as the agent sits down. */}
      <ellipse
        className={`crew__shadow${pose.seat === undefined ? '' : ' is-seated'}`}
        cx={(left[0] + right[0]) / 2 + 3}
        cy={POSE_BOX.feet + 3}
        rx={Math.abs(right[0] - left[0]) / 2 + SHADOW_EXTRA}
        ry={SHADOW_HEIGHT}
      />
      <path className="crew__limbs" {...shaped(limbsOf(pose))} />
      <path className="crew__joints" {...shaped(jointsOf(pose))} />
      {pose.props.map((prop, index) => (
        <path
          key={`${pose.id}-${index}`}
          className="crew__prop"
          d={prop.d}
          fill={prop.fill === null ? 'none' : COLORS[accentOf(prop.fill, figure.pinkAsYellow)]}
          stroke={prop.stroke === null ? 'none' : COLORS[accentOf(prop.stroke, figure.pinkAsYellow)]}
          strokeWidth={prop.width === 0 ? undefined : prop.width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </g>
  );
}

/** The agent at its place: the place in the attribute, the pose's anchor in a CSS transform that moves with the pose. */
function Figure({ figure }: { readonly figure: CrewFigure }) {
  const { pose, move } = figure;
  const anchor = { transform: `translate(${px(-round(figure.anchor.x))}, ${px(-round(figure.anchor.y))})` };
  return (
    <g className="crew__figure" data-figure={figure.key} transform={`translate(${round(figure.ground.x)} ${round(figure.ground.y)}) scale(${round(figure.scale)})`}>
      <g className="crew__pose" data-stance={pose.id} style={anchor}>
        <Door key="in" pose={pose} atMs={move.kind === 'door' ? move.atMs : 0} out={false} />
        {move.kind === 'out' ? <Door key="out" pose={pose} atMs={move.atMs} out /> : null}
        <Body figure={figure} />
      </g>
    </g>
  );
}

/** The agent's journey: its door, or its walk, inside the slide that only the last of the relay takes. */
function Journey({ figure }: { readonly figure: CrewFigure }) {
  const { move } = figure;
  return (
    <g className={`crew__slide${move.slide === null ? '' : ' is-sliding'}`} data-figure={figure.key} style={slideStyle(move)}>
      <g className={`crew__walk is-${move.kind}`} data-figure={figure.key} style={walkStyle(move)}>
        <Figure figure={figure} />
      </g>
    </g>
  );
}

/** An agent is the same for the whole run: its key is the run and its number, never its place or its pose. */
export function figureKey(figure: CrewFigure): string {
  return figure.key;
}

export function Crew({ figures }: { readonly figures: readonly CrewFigure[] }) {
  if (figures.length === 0) return null;
  return (
    <g className="crew" aria-hidden="true">
      {figures.map((figure) => (
        <Journey key={figureKey(figure)} figure={figure} />
      ))}
    </g>
  );
}
