import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { RunEvent } from '../src/api.ts';
import { Crew } from '../src/components/Crew.tsx';
import { ARRIVAL_STEP_MS, LEAVE_AFTER_MS, RELAY_STEP_MS, WALK_POINTS, closedOnRoute, leavingPoint, resample, stationsBetween } from '../src/crew-moves.ts';
import { castFor, crewFor, type CrewFigure } from '../src/crew.ts';
import { layoutFor, type Layout } from '../src/layout.ts';
import { projectRun } from '../src/projection.ts';
import { sceneOf, type Box } from '../src/scene.ts';
import { GOLDEN_CASES, boardInfo, goldenEvents, prefixes } from './support.ts';

// ADR-0021: the cast steps out of its doors once, by turns, and nobody walks in; once the run closes
// on its route it leaves in a relay, one at each step, the first ones through a door and the last down
// the last line (ADR-0019). All of it from the run's seed: the same run and window move it the same way.

const info = boardInfo();
const RUN_IDS = [1, 2, 3, 4, 12, 57, 300] as const;

function crewOf(runId: number | null, events: readonly RunEvent[], width = 1536, height = 864) {
  const layout = layoutFor(width, height, info.stations);
  const view = projectRun(info, events);
  const cast = castFor(runId, view, layout, info);
  const scene = sceneOf(view, layout, info, cast);
  return { layout, view, crew: crewFor(cast, view, scene, layout) };
}

const shifted = (box: Box, by: { x: number; y: number }): Box => ({ ...box, x: box.x + by.x, y: box.y + by.y });
const outside = (box: Box, layout: Layout) => box.x + box.w / 2 <= 0 || box.x - box.w / 2 >= layout.width || box.y + box.h / 2 <= 0 || box.y - box.h / 2 >= layout.height;

describe('ADR-0021 · the cast arrives once, by doors', () => {
  it('while the run has not closed on its route: every agent at its door, by turns, with no walk', () => {
    for (const name of GOLDEN_CASES) {
      for (const prefix of prefixes(goldenEvents(name))) {
        for (const runId of RUN_IDS) {
          const { crew, view } = crewOf(runId, prefix);
          if (closedOnRoute(view)) continue;
          const moves = crew.map((figure) => ({ kind: figure.move.kind, walk: figure.move.walk.length, atMs: figure.move.atMs }));
          const where = `${name}, ${prefix.length} eventos, corrida ${runId}`;
          expect({ where, moves }).toEqual({ where, moves: crew.map((_, index) => ({ kind: 'door', walk: 0, atMs: index * ARRIVAL_STEP_MS })) });
        }
      }
    }
  });

  it('a run that stops or waits for the person sends nobody away; the normal one closes (control)', () => {
    const complaint = goldenEvents('complaint');
    const waiting = prefixes(complaint).find((prefix) => projectRun(info, prefix).waitingAt === 'person') ?? [];
    for (const [name, events] of [['injection', goldenEvents('injection')], ['complaint waiting for the person', waiting]] as const) {
      const { crew, view } = crewOf(12, events);
      expect({ name, closed: closedOnRoute(view), kinds: [...new Set(crew.map((figure) => figure.move.kind))] }).toEqual({ name, closed: false, kinds: ['door'] });
    }
    expect(waiting.length).toBeGreaterThan(0);
    expect(closedOnRoute(projectRun(info, goldenEvents('normal')))).toBe(true);
  });
});

describe('ADR-0021 · once the run closes on its route, the cast leaves in a relay', () => {
  const closedRun = (runId: number) => crewOf(runId, goldenEvents('normal'));

  it.each(RUN_IDS)('run %s: one at each step after the close, the first ones through a door and only the last by the slide', (runId) => {
    const { crew } = closedRun(runId);
    const last = crew.length - 1;

    expect(crew.map((figure) => figure.move.atMs)).toEqual(crew.map((_, index) => LEAVE_AFTER_MS + index * RELAY_STEP_MS));
    expect(crew.map((figure) => figure.move.kind)).toEqual(crew.map((_, index) => (index === last ? 'leave' : 'out')));
    expect(crew.map((figure) => figure.move.slide !== null)).toEqual(crew.map((_, index) => index === last));
  });

  it.each(RUN_IDS)('run %s: the last walks from its place to Cierre, standing, then slides out of the window, leaning back', (runId) => {
    const { layout, crew } = closedRun(runId);
    const figure = crew.at(-1) as CrewFigure;
    const closing = layout.places[info.stations.at(-1)?.id ?? ''];
    const slide = figure.move.slide;
    if (closing === undefined || slide === null) throw new Error('Cierre o la salida');

    expect(figure.pose.seat).toBeUndefined();
    expect(figure.move.walk).toHaveLength(WALK_POINTS);
    expect(figure.move.walk[0]).toEqual({ x: 0, y: 0 });
    // The walk ends under Cierre: the last offset takes the place to Cierre's center.
    const end = figure.move.walk.at(-1) ?? { x: 0, y: 0 };
    expect(Math.hypot(figure.ground.x + end.x - closing.x, figure.ground.y + end.y - closing.y)).toBeLessThan(1);
    expect(slide.atMs).toBe(figure.move.atMs + figure.move.walkMs);
    expect(outside(shifted(shifted(figure.box, end), slide.by), layout)).toBe(true);
    expect(Math.sign(slide.turn)).toBe(slide.by.x < 0 ? 1 : -1);
  });
});

describe('ADR-0019 · the way, as points', () => {
  const layout = layoutFor(1536, 864, info.stations);
  const scene = sceneOf(projectRun(info, []), layout, info);

  it('goes along the tubes: from Entrada to CRM through the main way, and to Persona by the branch', () => {
    const ids = info.stations.map((station) => station.id);

    expect(stationsBetween(scene, ids[0] ?? '', [ids[4] ?? ''])).toEqual(ids.slice(0, 5));
    expect(stationsBetween(scene, ids[0] ?? '', [ids[5] ?? ''])).toEqual([ids[0], ids[1], ids[2], ids[5]]);
    expect(stationsBetween(scene, ids[0] ?? '', ['no-such-station'])).toBeNull();
  });

  it('evenly spaced, every other point lifted for a step, the last one exact', () => {
    const points = resample([
      { x: 0, y: 0 },
      { x: 160, y: 0 },
    ]);

    expect(points).toHaveLength(WALK_POINTS);
    expect(points.map((point) => point.x)).toEqual(Array.from({ length: WALK_POINTS }, (_, index) => index * 10));
    expect(points.map((point) => point.y)).toEqual(Array.from({ length: WALK_POINTS }, (_, index) => (index % 2 === 1 ? -3 : 0)));
  });

  it('leaves the window where its line crosses the edge, past it by the margin', () => {
    expect(leavingPoint({ x: 100, y: 100 }, { x: -1000, y: 100 }, layout, 50)).toEqual({ x: -50, y: 100 });
    expect(leavingPoint({ x: 100, y: 100 }, { x: 100, y: 5000 }, layout, 20)).toEqual({ x: 100, y: 884 });
  });
});

describe('ADR-0021 · how a journey is drawn', () => {
  const draw = (figures: readonly CrewFigure[]) => renderToStaticMarkup(createElement('svg', null, createElement(Crew, { figures })));

  it('while arriving: one door each, no door out, no slide', () => {
    const { crew } = crewOf(12, goldenEvents('normal').slice(0, 3));
    const markup = draw(crew);

    expect((markup.match(/class="crew__walk is-door"/g) ?? []).length).toBe(crew.length);
    expect((markup.match(/class="crew__door"/g) ?? []).length).toBe(crew.length);
    expect(markup).not.toContain('crew__door is-out');
    expect(markup).not.toContain('is-sliding');
  });

  it('at the close: a door out for each but the last, whose walk carries its points and whose slide its lean', () => {
    const { crew } = crewOf(12, goldenEvents('normal'));
    const markup = draw(crew);

    expect((markup.match(/class="crew__door is-out"/g) ?? []).length).toBe(crew.length - 1);
    expect((markup.match(/class="crew__slide is-sliding"/g) ?? []).length).toBe(1);
    expect((markup.match(/class="crew__slide/g) ?? []).length).toBe(crew.length);
    expect(markup).toContain('class="crew__walk is-leave"');
    expect(markup).toMatch(/--slide-turn:-?\d+deg/);
    expect(markup).toContain(`--w${WALK_POINTS - 1}x:`);
  });
});
