// Synthetic routes for tests and the desk simulator. Street names are made up.
import { parseTurnLanes } from '../lane/osm';
import type { Approach, LaneAccess, Movement, RouteModel } from '../lane/types';

export interface StepSpec {
  at: number; // metres from start
  name?: string;
  move?: Movement; // default straight
  turn?: boolean; // maneuver (default: move !== 'straight')
  lanes?: string | null; // OSM turn:lanes, null = no data
  access?: (LaneAccess | undefined)[];
  signal?: boolean; // default true when lanes given, else false
  speed?: number; // m/s, default 13.4 (30 mph)
  busy?: boolean;
}

export function buildRoute(steps: StepSpec[], length: number): RouteModel {
  const approaches: Approach[] = steps.map((s, i) => {
    const move = s.move ?? 'straight';
    return {
      id: `a${i}`,
      distance: s.at,
      name: s.name ?? '',
      movement: move,
      isManeuver: s.turn ?? move !== 'straight',
      lanes: s.lanes ? parseTurnLanes(s.lanes, s.access) : null,
      speed: s.speed ?? 13.4,
      signal: s.signal ?? (s.lanes != null),
      busy: s.busy,
    };
  });
  return { approaches, length };
}

export interface Scenario {
  id: string;
  title: string;
  description: string;
  route: RouteModel;
}

const MILE = 1609;

export const SCENARIOS: Scenario[] = [
  {
    id: 'trap',
    title: 'Your problem: right lane becomes right-turn-only before your turn',
    description: 'Right turn onto Main Street in 1 mile. At Oak Street, half a mile in, the right lane is right-turn-only. A new right lane starts after Oak.',
    route: buildRoute([
      { at: 400, name: 'Birch Avenue', lanes: 'through|through|through' },
      { at: 800, name: 'Oak Street', lanes: 'through|through|right' },
      { at: MILE + 200, name: 'Main Street', move: 'right', lanes: 'through|through|through;right' },
      { at: MILE + 900, name: 'Cedar Lane', move: 'left', lanes: 'left|through' },
    ], MILE + 1300),
  },
  {
    id: 'pocket',
    title: 'Turn pocket opens before the turn',
    description: 'Two lanes, then a right-turn pocket opens before Elm Street.',
    route: buildRoute([
      { at: 500, name: 'Pine Street', lanes: 'through|through' },
      { at: 1100, name: 'Elm Street', move: 'right', lanes: 'through|through|right' },
    ], 1500),
  },
  {
    id: 'quick',
    title: 'Two quick turns',
    description: 'Double right turn onto Harbor Way, then a left onto Pier Road 150 m later. The inner right-turn lane sets up the left.',
    route: buildRoute([
      { at: 700, name: 'Harbor Way', move: 'right', lanes: 'through|right|right' },
      { at: 850, name: 'Pier Road', move: 'left', lanes: 'left|through|through' },
    ], 1300),
  },
  {
    id: 'missing',
    title: 'Missing lane data',
    description: 'A light with no lane data, then a turn with no lane data: plain directions only.',
    route: buildRoute([
      { at: 500, name: 'Spruce Street', lanes: null, signal: true },
      { at: 1000, name: 'Willow Road', move: 'left', lanes: null },
    ], 1400),
  },
];
