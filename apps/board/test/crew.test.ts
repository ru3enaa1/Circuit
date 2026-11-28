import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { RunEvent } from '../src/api.ts';
import { Crew, jointsOf, limbsOf } from '../src/components/Crew.tsx';
import { castFor, crewFor, generator, seedOf, seriousOnly, type CrewFigure } from '../src/crew.ts';
import { POSES } from '../src/crew-poses.ts';
import { layoutFor } from '../src/layout.ts';
import { projectRun } from '../src/projection.ts';
import { overlaps, sceneOf, type Box } from '../src/scene.ts';
import { GOLDEN_CASES, boardInfo, goldenEvents, prefixes } from './support.ts';

// ADR-0021 (docs/diseno.md §11): the crew is a cast of two to four agents, fixed for the run: some on
// the rim of a station, the rest on the tubes. Its keys and places are the same on every frame; no
// agent covers a node, a text, another station or the page's frames; an agent changes its pose only
// when the request reaches its station or crosses its tube, or when the run turns serious; and a pink
// prop never stands by a pink station.

const info = boardInfo();
const SIZES = [
  [1536, 864],
  [768, 864],
  [720, 900],
  [2560, 1080],
] as const;
const FULL = [
  [1536, 864],
  [1280, 720],
  [2560, 1080],
] as const;
const RUN_IDS = [1, 2, 3, 4, 12, 57, 300] as const;

function frame(runId: number | null, events: readonly RunEvent[], width = 1536, height = 864) {
  const layout = layoutFor(width, height, info.stations);
  const view = projectRun(info, events);
  const cast = castFor(runId, view, layout, info);
  const scene = sceneOf(view, layout, info, cast);
  return { layout, view, cast, scene, crew: crewFor(cast, view, scene, layout) };
}

const isPink = (status: string, decidedBy: string) => status === 'stopped' || status === 'failed' || (status === 'waiting' && decidedBy === 'person');
const places = (crew: readonly CrewFigure[]) => crew.map((figure) => ({ key: figure.key, ground: figure.ground, box: figure.box }));

describe('the seed', () => {
  it('is FNV-1a of 32 bits, and the generator gives the same draws for the same seed', () => {
    expect(seedOf('a')).toBe(0xe40c292c);
    expect(seedOf('')).toBe(0x811c9dc5);
    const first = generator(7);
    const second = generator(7);
    const draws = Array.from({ length: 5 }, () => first());

    expect(Array.from({ length: 5 }, () => second())).toEqual(draws);
    expect(draws.every((draw) => draw >= 0 && draw < 1)).toBe(true);
  });
});

describe.each(GOLDEN_CASES)('ADR-0021 · the cast of the golden case %s', (name) => {
  const events = goldenEvents(name);

  it.each(SIZES)('at %s×%s: the same keys and places on every frame, covering nothing and in the window', (width, height) => {
    for (const runId of RUN_IDS) {
      const first = places(frame(runId, [], width, height).crew);
      for (const prefix of prefixes(events)) {
        const { layout, cast, scene, crew } = frame(runId, prefix, width, height);
        const where = `${prefix.length} eventos, corrida ${runId}`;

        expect({ where, places: places(crew) }).toEqual({ where, places: first });
        expect(crew.length, where).toBeLessThanOrEqual(4);
        for (const figure of crew) {
          // Its own box is reserved in the scene, and a station agent stands on its own bubble.
          const own = figure.on.length === 1 ? layout.places[figure.on[0] ?? ''] : undefined;
          const others = scene.obstacles.filter((box) => !cast.boxes.includes(box) && !(own !== undefined && box.x === own.x && box.y === own.y && box.w === own.r * 2));
          for (const obstacle of others) expect(overlaps(figure.box, obstacle, 0), `${where}: ${figure.key} ${figure.pose.id}`).toBe(false);
          expect(figure.box.y + figure.box.h / 2, where).toBeLessThanOrEqual(height - layout.bottom);
          expect(figure.box.y - figure.box.h / 2, where).toBeGreaterThanOrEqual(0);
          expect(figure.box.x - figure.box.w / 2, where).toBeGreaterThanOrEqual(0);
          expect(figure.box.x + figure.box.w / 2, where).toBeLessThanOrEqual(width);
        }
        crew.forEach((figure, index) => {
          for (const other of crew.slice(index + 1)) expect(overlaps(figure.box, other.box, 0), where).toBe(false);
        });
      }
    }
  });

  it('only serious poses in a stop, a failure or while the person decides; a pink prop never by a pink station', () => {
    for (const prefix of prefixes(events)) {
      for (const runId of RUN_IDS) {
        const { crew, layout, view } = frame(runId, prefix);
        if (seriousOnly(view)) for (const figure of crew) expect(figure.pose.tone, `${prefix.length} eventos`).toBe('serio');
        const pink = view.stations.filter((station) => isPink(station.status, station.decidedBy));
        for (const figure of crew) {
          if (figure.pinkAsYellow) continue;
          for (const station of pink) {
            const place = layout.places[station.id];
            expect(figure.on, `${figure.pose.id} junto a ${station.id}`).not.toContain(station.id);
            if (place !== undefined) expect(Math.hypot(place.x - figure.box.x, place.y - figure.box.y)).toBeGreaterThanOrEqual(place.r * 3);
          }
        }
      }
    }
  });

  it('an agent rests until the request reaches its station or crosses its tube, and works from then on', () => {
    for (const prefix of prefixes(events)) {
      for (const runId of RUN_IDS) {
        const { cast, crew, view } = frame(runId, prefix);
        if (seriousOnly(view)) continue;
        cast.agents.forEach((agent, index) => {
          const pose = crew[index]?.pose.id;
          const [from, to] = agent.home.on;
          const status = view.stations.find((station) => station.id === from)?.status;
          const reached = agent.home.kind === 'station' ? status !== 'pending' && status !== 'skipped' : view.edges.some((edge) => edge.from === from && edge.to === to && edge.taken);
          const expected = reached ? agent.work.id : agent.rest.id;
          // The last of the relay stands up to walk away.
          const allowed = index === cast.agents.length - 1 ? [expected, 'firme'] : [expected];
          expect({ where: `${prefix.length} eventos, corrida ${runId}, ${agent.key}`, ok: allowed.includes(pose ?? '') }).toEqual({ where: `${prefix.length} eventos, corrida ${runId}, ${agent.key}`, ok: true });
        });
      }
    }
  });

  it('is the same every time for the same run', () => {
    expect(JSON.stringify(frame(12, events).crew)).toBe(JSON.stringify(frame(12, events).crew));
  });
});

describe('ADR-0021 · the cast as a whole', () => {
  const crews = FULL.flatMap(([width, height]) => Array.from({ length: 40 }, (_, index) => ({ where: `${width}×${height} corrida ${index + 1}`, ...frame(index + 1, [], width, height) })));

  it('on a full window: two to four agents, some on a station and the rest on the tubes, in every mix', () => {
    for (const { where, cast } of crews) {
      const onStations = cast.agents.filter((agent) => agent.home.kind === 'station').length;
      expect({ where, count: cast.agents.length >= 2 && cast.agents.length <= 4, station: onStations >= 1, rail: onStations < cast.agents.length }).toEqual({ where, count: true, station: true, rail: true });
    }
    // Control: the seed brings every count, and both one and several agents on a station.
    expect(new Set(crews.map(({ cast }) => cast.agents.length))).toEqual(new Set([2, 3, 4]));
    expect(new Set(crews.map(({ cast }) => cast.agents.filter((agent) => agent.home.kind === 'station').length)).size).toBeGreaterThanOrEqual(3);
  });

  it('a station agent stands on the upper half of its rim, and its post is reserved among its connections', () => {
    for (const { where, cast, layout } of crews) {
      for (const agent of cast.agents.filter((each) => each.home.kind === 'station')) {
        const station = agent.home.on[0] ?? '';
        const place = layout.places[station];
        if (place === undefined) throw new Error(station);
        const rim = Math.abs(Math.hypot(agent.home.ground.x - place.x, agent.home.ground.y - place.y) - place.r) < 0.5;
        expect({ where, rim, above: agent.home.ground.y < place.y }).toEqual({ where, rim: true, above: true });
        expect(cast.angles.has(station), where).toBe(true);
      }
    }
  });

  it('some sit on the tubes (control of the owner’s example), and some rest sitting or sowing on a station', () => {
    const rails = crews.flatMap(({ cast }) => cast.agents.filter((agent) => agent.home.kind === 'rail'));
    const stations = crews.flatMap(({ cast }) => cast.agents.filter((agent) => agent.home.kind === 'station'));

    expect(rails.some((agent) => agent.rest.seat !== undefined || agent.work.seat !== undefined)).toBe(true);
    expect(new Set(stations.map((agent) => agent.rest.id))).toEqual(new Set(['sentado', 'siembra', 'firme']));
    // At its station, B7's pose for it: the shield at Filtro, the magnifier at Conocimiento, the key at CRM.
    const work = new Map(stations.map((agent) => [agent.home.on[0], agent.work.id]));
    for (const [station, pose] of [['filter', 'escudo'], ['knowledge', 'lupa'], ['crm', 'llave'], ['person', 'espera'], ['intake', 'portapapeles']] as const) if (work.has(station)) expect(work.get(station)).toBe(pose);
  });

  it('the scene holds every agent’s box among its obstacles, so the side panels keep off the cast too', () => {
    for (const [width, height] of FULL) {
      for (const runId of RUN_IDS) {
        const { cast, scene } = frame(runId, goldenEvents('normal'), width, height);
        for (const box of cast.boxes) expect({ where: `${width}×${height} corrida ${runId}`, kept: scene.obstacles.includes(box) }).toEqual({ where: `${width}×${height} corrida ${runId}`, kept: true });
      }
    }
  });

  it('different runs bring different casts, and with no run the cast still stands', () => {
    const shapes = new Set(RUN_IDS.map((runId) => frame(runId, goldenEvents('normal')).crew.map((figure) => `${figure.pose.id}@${Math.round(figure.ground.x)}`).join(',')));

    expect(shapes.size).toBeGreaterThan(1);
    expect(frame(null, []).crew.length).toBeGreaterThanOrEqual(2);
    expect(frame(null, []).crew[0]?.key).toBe('idle-agente-1');
  });

  it('the poses: B7’s twelve and two more of rest, eight of play and six serious, with distinct ids', () => {
    expect(POSES).toHaveLength(14);
    expect(POSES.filter((pose) => pose.tone === 'juego')).toHaveLength(8);
    expect(new Set(POSES.map((pose) => pose.id)).size).toBe(14);
  });

  it('every pose draws its body with the same commands, so one moves into another', () => {
    const commands = (d: string) => d.replace(/-?\d+(?:\.\d+)?/g, '#');
    const [first] = POSES;
    if (first === undefined) throw new Error('poses');

    for (const pose of POSES) {
      expect({ pose: pose.id, limbs: commands(limbsOf(pose)), joints: commands(jointsOf(pose)) }).toEqual({ pose: pose.id, limbs: commands(limbsOf(first)), joints: commands(jointsOf(first)) });
    }
  });

  it('is drawn hidden from assistive technology, one figure per agent, with the pink turned yellow when asked', () => {
    const { crew } = frame(12, goldenEvents('normal'));
    const markup = renderToStaticMarkup(createElement('svg', null, createElement(Crew, { figures: crew })));

    expect(markup).toContain('<g class="crew" aria-hidden="true">');
    expect([...markup.matchAll(/data-stance="/g)]).toHaveLength(crew.length);
    expect(markup).toContain('d:path(&quot;M');
    const pinkPose = POSES.find((pose) => pose.id === 'saluda');
    if (pinkPose === undefined) throw new Error('pose');
    const box: Box = { x: 0, y: 0, w: 1, h: 1 };
    const figure: CrewFigure = { key: 'x-agente-1', pose: pinkPose, ground: { x: 0, y: 0 }, scale: 1, anchor: { x: 0, y: 0 }, box, on: ['a', 'b'], pinkAsYellow: true, move: { kind: 'door', walk: [], walkMs: 0, atMs: 0, slide: null } };
    const yellow = renderToStaticMarkup(createElement('svg', null, createElement(Crew, { figures: [figure] })));
    expect(yellow).not.toContain('var(--pink)');
    expect(renderToStaticMarkup(createElement('svg', null, createElement(Crew, { figures: [{ ...figure, pinkAsYellow: false }] })))).toContain('var(--pink)');
    expect(renderToStaticMarkup(createElement(Crew, { figures: [] }))).toBe('');
  });
});
