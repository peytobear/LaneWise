import { planLanes } from './planner';
import { formatDistance, laneAdvice, maneuverPhrase, maneuverShort, type LaneAdvice, type Units } from './phrasing';
import { DEFAULT_OPTIONS, type Approach, type LanePlan, type PlannerOptions, type RouteModel } from './types';

/**
 * Turns position updates into what to show and what to say. Pure logic: the caller feeds
 * it positions (GPS or simulator) and plays the utterances. Lane advice and turn
 * instructions come from the same plan, so they can't contradict each other.
 */
export interface Utterance {
  text: string;
  priority: 'turn_now' | 'turn' | 'lane' | 'info';
  key: string;
}

export interface GuidanceState {
  pos: number;
  speed: number;
  plan: LanePlan;
  advice: LaneAdvice;
  nextManeuver: Approach | null;
  nextManeuverIndex: number;
  distanceToManeuver: number;
  /** Lane change window passed without us knowing whether it happened. */
  tooLateForLane: boolean;
  arrived: boolean;
}

export interface GuidanceOptions extends PlannerOptions {
  units: Units;
}

const MIN_GAP_MS = 6000; // between non-urgent utterances

export class GuidanceEngine {
  private spoken = new Set<string>();
  private lastSpeakAt = -Infinity;
  private lastLaneKey = '';
  private readonly opts: GuidanceOptions;

  constructor(private route: RouteModel, options: Partial<GuidanceOptions> = {}) {
    this.opts = { ...DEFAULT_OPTIONS, units: 'imperial', ...options };
  }

  /** Swap in a new route (after a reroute) without repeating what was just said. */
  setRoute(route: RouteModel) {
    this.route = route;
    this.lastLaneKey = '';
    for (const k of [...this.spoken]) if (!k.startsWith('global:')) this.spoken.delete(k);
  }

  /** Same route, more detail (e.g. traffic lights filled in): keep what was already said. */
  updateModel(route: RouteModel) {
    this.route = route;
  }

  update(pos: number, speed: number, nowMs: number): { state: GuidanceState; say: Utterance[] } {
    const { route, opts } = this;
    const v = Math.max(speed, 4); // crawling/stopped: time-based thresholds still need a speed
    const plan = planLanes(route, pos, opts);
    const advice = laneAdvice(plan, route, pos, opts.units);
    const mi = route.approaches.findIndex((a) => a.isManeuver && a.distance > pos + 1);
    const next = mi >= 0 ? route.approaches[mi]! : null;
    const dist = next ? next.distance - pos : route.length - pos;
    const arrived = route.length - pos < 25;

    const change = plan.changes.find((c) => c.targetApproach === plan.approachIndex);
    const tooLate = !!change && pos > change.windowEnd;

    const say: Utterance[] = [];
    const once = (u: Utterance) => {
      if (this.spoken.has(u.key)) return;
      this.spoken.add(u.key);
      say.push(u);
    };

    if (arrived) {
      once({ text: 'You have arrived.', priority: 'turn_now', key: 'global:arrived' });
    } else if (next) {
      const t = dist / v;
      const lanesKnown = plan.status === 'full' || plan.status === 'partial';
      const lanePart = lanesKnown && !tooLate ? advice.forTurn : '';
      // Highest tier that applies, said once. Skipped tiers are not said late.
      if (t <= 6 || dist <= 45) {
        once({ text: `${maneuverShort(next)}.`, priority: 'turn_now', key: `turn:${mi}:now` });
        this.spoken.add(`turn:${mi}:prep`); this.spoken.add(`turn:${mi}:early`);
      } else if (t <= 22 || dist <= 220) {
        const tightNote = lanesKnown && plan.changes.some((c) => c.tight && c.targetApproach <= mi) ? " If you can't get over, keep going straight." : '';
        once({ text: `In ${formatDistance(dist, opts.units)}, ${lower(maneuverPhrase(next))}.${lanePart ? ' ' + lanePart : ''}${tightNote}`, priority: 'turn', key: `turn:${mi}:prep` });
        this.spoken.add(`turn:${mi}:early`);
        this.lastLaneKey = advice.key; // the turn call already carries the lane advice
      } else if (t <= 75 && dist >= 350 && nowMs - this.lastSpeakAt >= MIN_GAP_MS) {
        const why = lanePart.includes(' until ') ? '' : advice.details.find((d) => d.startsWith("Don't")) ?? '';
        const extra = lanesKnown ? [lanePart, why, advice.details.find((d) => d.startsWith('Tight')) ?? ''].filter(Boolean).join(' ') : '';
        once({ text: `In ${formatDistance(dist, opts.units)}, ${lower(maneuverPhrase(next))}.${extra ? ' ' + extra : ''}`, priority: 'turn', key: `turn:${mi}:early` });
        this.lastLaneKey = advice.key;
      }
    }

    // Lane advice between turn calls: only when it changes, and never while a turn call is due.
    const earlyDue = next && !this.spoken.has(`turn:${mi}:early`) && dist / v <= 90 && dist >= 350;
    if (!arrived && !earlyDue && advice.speech && advice.key !== this.lastLaneKey && say.length === 0) {
      if (nowMs - this.lastSpeakAt >= MIN_GAP_MS) {
        once({ text: advice.speech, priority: 'lane', key: `lane:${advice.key}` });
        this.lastLaneKey = advice.key;
      }
    }
    // The moment to move over: one short line.
    if (change && !tooLate && pos >= change.advisedAt && say.length === 0) {
      once({ text: advice.primary, priority: 'lane', key: `move:${change.targetApproach}:${change.direction}` });
    }

    if (change && say.some((u) => u.priority === 'turn' && /\b(Use|Move to) /.test(u.text)) && pos >= change.windowStart - 60) {
      this.spoken.add(`move:${change.targetApproach}:${change.direction}`);
    }
    if (say.length) this.lastSpeakAt = nowMs;
    return {
      state: { pos, speed, plan, advice, nextManeuver: next, nextManeuverIndex: mi, distanceToManeuver: dist, tooLateForLane: tooLate, arrived },
      say,
    };
  }
}

function lower(s: string) {
  return s.charAt(0).toLowerCase() + s.slice(1);
}
