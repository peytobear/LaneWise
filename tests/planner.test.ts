import { describe, expect, it } from 'vitest';
import { alignLanes, GuidanceEngine, laneAdvice, markingAllows, planLanes, summarizeRoute, parseTurnLanes, type Utterance } from '../src/lane';
import { buildRoute, SCENARIOS } from '../src/sim/scenarios';

const scenario = (id: string) => SCENARIOS.find((s) => s.id === id)!.route;
const advise = (route: ReturnType<typeof buildRoute>, pos: number, opts = {}) => {
  const plan = planLanes(route, pos, opts);
  return { plan, advice: laneAdvice(plan, route, pos, 'imperial') };
};

describe('lane markings', () => {
  it('matches painted arrows to the movement', () => {
    expect(markingAllows(parseTurnLanes('left|through|through;right'), 'straight')).toEqual([false, true, true]);
    expect(markingAllows(parseTurnLanes('left|through|through;right'), 'right')).toEqual([false, false, true]);
    expect(markingAllows(parseTurnLanes('left|left|through'), 'left')).toEqual([true, true, false]);
  });
  it('lets only the outer unmarked lane make an unpainted turn', () => {
    expect(markingAllows(parseTurnLanes('left|none|none'), 'right')).toEqual([false, false, true]);
    expect(markingAllows(parseTurnLanes('left|none|none'), 'straight')).toEqual([false, true, true]);
  });
  it('going straight where the lanes are painted as a fork keeps every bear lane', () => {
    expect(markingAllows(parseTurnLanes('slight_left|slight_right|slight_right'), 'straight')).toEqual([true, true, true]);
  });
  it('never treats a merging lane as usable', () => {
    expect(markingAllows(parseTurnLanes('through|through|merge_to_left'), 'straight')).toEqual([true, true, false]);
  });
});

describe('lane alignment between intersections', () => {
  it('puts a new right lane on the right after a right-turn-only lane peels off', () => {
    const r = scenario('trap');
    const oak = r.approaches[1]!, main = r.approaches[2]!;
    const m = alignLanes(oak, main, [true, true, false]);
    expect(m.map).toEqual([0, 1, -1]);
    expect(m.added).toEqual([2]);
    expect(m.pockets).toEqual([]);
  });
  it('recognises a left turn pocket as new', () => {
    const r = buildRoute([{ at: 300, lanes: 'through|through' }, { at: 600, move: 'left', lanes: 'left|through|through' }], 900);
    const m = alignLanes(r.approaches[0]!, r.approaches[1]!, [true, true]);
    expect(m.map).toEqual([1, 2]);
    expect(m.pockets).toEqual([0]);
  });
  it('an existing right-turn lane feeds the right pocket; the new pocket is on the left', () => {
    const r = buildRoute([{ at: 300, lanes: 'through|right', signal: false }, { at: 340, move: 'right', lanes: 'left|through|right' }], 900);
    const m = alignLanes(r.approaches[0]!, r.approaches[1]!, [true, true]);
    expect(m.map).toEqual([1, 2]);
    expect(m.added).toEqual([0]);
  });
  it('lands turning traffic beside a pocket on the new road, not in it', () => {
    const r = buildRoute([{ at: 300, move: 'left', lanes: 'left|through' }, { at: 600, lanes: 'left|through|through' }], 900);
    const m = alignLanes(r.approaches[0]!, r.approaches[1]!, [true, false]);
    expect(m.map).toEqual([1, -1]);
  });
  it('lands double right-turn lanes on the right edge of the new road', () => {
    const r = scenario('quick');
    const m = alignLanes(r.approaches[0]!, r.approaches[1]!, [false, true, true]);
    expect(m.map).toEqual([-1, 1, 2]);
  });
});

describe('your exact problem: right lane is right-turn-only at an earlier light', () => {
  const r = scenario('trap');
  it('one mile out: stay in the middle, warns about Oak, says when to move', () => {
    const { plan, advice } = advise(r, 0);
    expect(plan.status).toBe('full');
    expect(plan.recommended).toEqual([1]);
    expect(plan.traps).toContainEqual(expect.objectContaining({ lane: 2, approachIndex: 1 }));
    expect(advice.primary).toBe('Stay in the middle lane.');
    expect(advice.details[0]).toBe("Don't move to the right lane yet. It's right-turn-only at Oak Street.");
    expect(advice.details[1]).toMatch(/^After Oak Street, move to the right lane\. Your turn is in/);
    const c = plan.changes[0]!;
    expect(c.direction).toBe('right');
    expect(c.afterTrapApproach).toBe(1);
    expect(c.windowStart).toBeGreaterThan(800); // not before Oak
    expect(c.advisedAt).toBeGreaterThanOrEqual(c.windowStart);
    expect(c.windowEnd).toBeLessThan(r.approaches[2]!.distance);
  });
  it('after Oak: move to the right lane', () => {
    const { plan, advice } = advise(r, 850);
    expect(plan.recommended).toEqual([2]);
    expect(advice.primary).toMatch(/^Move to the right lane/);
    expect(advise(r, 805).advice.primary).toMatch(/^(Stay in the middle lane\.|Move to the right lane)/);
    const { advice: later } = advise(r, 1650);
    expect(later.primary).toBe('Move to the right lane.');
  });
  it('looks past the turn: Cedar Lane left turn is planned too, but far enough away to ignore', () => {
    const { plan } = advise(r, 0);
    expect(plan.horizonEnd).toBe(2); // 700 m later: beyond the quick-turn gap
  });
});

describe('3-lane and 4-lane roads', () => {
  it('3 lanes with turn-only lanes on both sides: stay in the middle lane', () => {
    const r = buildRoute([
      { at: 400, lanes: 'left|through|right' },
      { at: 900, name: 'Park Avenue', move: 'straight', turn: true, lanes: 'left;through|through|right' },
    ], 1200);
    const { plan, advice } = advise(r, 0);
    expect(plan.recommended).toEqual([1]);
    expect(advice.primary).toBe('Stay in the middle lane.');
  });
  it('4 lanes: use the second or third lane from the left', () => {
    const r = buildRoute([
      { at: 400, lanes: 'left|through|through|right' },
      { at: 900, name: 'Park Avenue', move: 'straight', turn: true, lanes: 'left|through|through|right' },
    ], 1200);
    const { plan, advice } = advise(r, 0);
    expect(plan.recommended).toEqual([1, 2]);
    expect(advice.primary).toBe('Use the second or third lane from the left.');
  });
});

describe('lanes that end, pockets, quick turns, double turn lanes', () => {
  it('a lane that ends (merge marking) is a trap', () => {
    const r = buildRoute([
      { at: 400, name: 'Ash Street', lanes: 'through|through|merge_to_left' },
      { at: 1000, name: 'Lake Road', move: 'left', lanes: 'left|through' },
    ], 1300);
    const { plan, advice } = advise(r, 0);
    expect(plan.traps).toContainEqual(expect.objectContaining({ lane: 2, reason: { kind: 'ends', side: 'left' } }));
    expect(plan.recommended).not.toContain(2);
    expect(advice.details.join(' ')).toMatch(/right lane ends before Ash Street/i);
  });
  it('a lane drop without markings is flagged, not hidden', () => {
    const r = buildRoute([
      { at: 400, lanes: 'through|through|through' },
      { at: 900, name: 'Lake Road', move: 'left', lanes: 'left|through' },
    ], 1200);
    const { plan } = advise(r, 0);
    expect(plan.recommended).toEqual([0]);
    expect(plan.traps.some((t) => t.lane === 2 && t.reason.kind === 'ends')).toBe(true);
  });
  it('new turn pocket: be in the right lane, move into the pocket when it opens', () => {
    const r = scenario('pocket');
    const { plan, advice } = advise(r, 0);
    expect(plan.recommended).toEqual([1]);
    expect(plan.changes[0]!.intoNewPocket).toBe(true);
    expect(advice.details.join(' ')).toMatch(/turn lane opens on the right/);
    const mid = advise(r, 600).advice;
    expect(mid.primary).toBe('Stay in the right lane.');
    expect(mid.details).toContain('Your turn lane opens on the right before the turn.');
    expect(advise(r, 1000).advice.primary).toBe('Move to the right lane when it opens.');
  });
  it('two quick turns: pick the right-turn lane that sets up the left turn', () => {
    const r = scenario('quick');
    const { plan, advice } = advise(r, 0);
    expect(plan.horizonEnd).toBe(1);
    expect(plan.recommended).toEqual([1]);
    expect(advice.primary).toBe('Stay in the middle lane.');
  });
  it('two quick turns too close to cross two lanes: the outer turn lane is a trap', () => {
    const r = buildRoute([
      { at: 700, name: 'Harbor Way', move: 'right', lanes: 'through|right|right' },
      { at: 800, name: 'Pier Road', move: 'left', lanes: 'left|through|through' },
    ], 1200);
    const { plan } = advise(r, 0);
    expect(plan.recommended).toEqual([1]);
    expect(planLanes(r, 0).minChanges).toBe(1);
  });
  it('double left-turn lanes: either works', () => {
    const r = buildRoute([{ at: 800, name: 'Grand Avenue', move: 'left', lanes: 'left|left|through|through' }], 1200);
    const { plan, advice } = advise(r, 0);
    expect(plan.recommended).toEqual([0, 1]);
    expect(advice.primary).toBe('Use the left two lanes.');
  });
});

describe('carpool, bus and bike lanes', () => {
  const r = buildRoute([
    { at: 400, lanes: 'through|through|through', access: ['hov', undefined, 'bus'] },
    { at: 900, name: 'Park Avenue', move: 'straight', turn: true, lanes: 'through|through|through', access: ['hov', undefined, 'bus'] },
  ], 1200);
  it('are unavailable by default', () => {
    expect(advise(r, 0).plan.recommended).toEqual([1]);
  });
  it('carpool lanes open up with carpool on; bus lanes never do', () => {
    expect(advise(r, 0, { carpool: true }).plan.recommended).toEqual([0, 1]);
  });
});

describe('missing data', () => {
  it('no data at the turn: no lane advice, says so', () => {
    const { plan, advice } = advise(scenario('missing'), 0);
    expect(plan.status).toBe('no_data');
    expect(plan.recommended).toEqual([]);
    expect(advice.primary).toBe('Lane info not available here');
    expect(advice.speech).toBe('');
  });
  it('unknown light before a known turn: partial plan that says where data is missing', () => {
    const r = buildRoute([
      { at: 300, lanes: 'through|through' },
      { at: 600, lanes: null, signal: true },
      { at: 1000, name: 'Elm Street', move: 'right', lanes: 'through|right' },
    ], 1300);
    const { plan, advice } = advise(r, 0);
    expect(plan.status).toBe('partial');
    expect(plan.unknownApproaches).toEqual([1]);
    // Before the unknown light we can't connect to the turn: no recommendation is invented.
    expect(advice.primary).toBe('Any lane works for now.');
    const near = advise(r, 700);
    expect(near.plan.status).toBe('full');
    expect(near.plan.recommended).toEqual([1]);
  });
  it('traps in the data are still reported when the turn has no data', () => {
    const r = buildRoute([
      { at: 400, name: 'Oak Street', lanes: 'through|through|right' },
      { at: 1200, name: 'Main Street', move: 'right', lanes: null },
    ], 1500);
    const { plan, advice } = advise(r, 0);
    expect(plan.status).toBe('no_data');
    expect(advice.details[0]).toBe('The right lane is right-turn-only at Oak Street.');
  });
  it('quiet junctions without lights are assumed pass-through, not unknown', () => {
    const r = buildRoute([
      { at: 300, name: 'Oak Street', lanes: 'through|through|right' },
      { at: 500, lanes: null, signal: false },
      { at: 1000, name: 'Main Street', move: 'right', lanes: 'through|through|through;right' },
    ], 1300);
    expect(advise(r, 0).plan.status).toBe('full');
  });
});

describe('route summary', () => {
  it('marks the trap spot for the preview', () => {
    const s = summarizeRoute(scenario('trap'));
    expect(s.trickySpots).toContainEqual({ approachIndex: 1, kind: 'trap' });
    expect(s.lightsWithData).toBe(4);
  });
});

describe('guidance engine (voice timing and consistency)', () => {
  function drive(route: ReturnType<typeof buildRoute>, speed = 13.4) {
    const g = new GuidanceEngine(route, { units: 'imperial' });
    const said: (Utterance & { pos: number })[] = [];
    for (let t = 0, pos = 0; pos <= route.length; t++, pos += speed) {
      for (const u of g.update(pos, speed, t * 1000).say) said.push({ ...u, pos });
    }
    return said;
  }
  it('your problem: warns before Oak, moves you after Oak, never contradicts', () => {
    const said = drive(scenario('trap'));
    const texts = said.map((s) => s.text);
    expect(new Set(texts).size).toBe(texts.length); // no repeats
    const beforeOak = said.filter((s) => s.pos < 800);
    expect(beforeOak.some((s) => /Don't move to the right lane yet/.test(s.text))).toBe(true);
    expect(beforeOak.some((s) => /Move to the right lane/.test(s.text))).toBe(false);
    const afterOak = said.filter((s) => s.pos > 800 && s.pos < 1809);
    expect(afterOak.some((s) => /Move to the right lane/.test(s.text) || /Use the right lane/.test(s.text))).toBe(true);
    expect(afterOak.some((s) => /middle lane/.test(s.text))).toBe(false);
    expect(texts).toContain('Turn right.');
    expect(texts[texts.length - 1]).toBe('You have arrived.');
  });
  it('no lane talk at all when there is no lane data', () => {
    const said = drive(scenario('missing'));
    expect(said.every((s) => !/lane/i.test(s.text))).toBe(true);
    expect(said.map((s) => s.text)).toContain('Turn left.');
  });
  it('a trap right before the turn: no last-second push, calm fallback instead', () => {
    const r = buildRoute([
      { at: 900, name: 'Oak Street', lanes: 'through|through|right' },
      { at: 980, name: 'Main Street', move: 'right', lanes: 'through|through|through;right' },
    ], 1300);
    const p = planLanes(r, 0);
    expect(p.changes[0]!.tight).toBe(true);
    const said = drive(r).map((s) => s.text);
    expect(said.some((t) => /keep going straight and I'll reroute/.test(t))).toBe(true);
    expect(said.some((t) => /Move to the right lane/.test(t))).toBe(false);
  });
});
