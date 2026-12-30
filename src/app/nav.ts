// A navigation session: takes position fixes (GPS or simulator), keeps track of progress,
// runs the guidance engine, and reroutes calmly when we leave the route. No DOM in here.
import { headingDiff, Line, type LonLat } from '../geo/geo';
import { GuidanceEngine, type GuidanceOptions, type GuidanceState, type Utterance } from '../lane/guidance';
import type { NavRoute, RouteRequest, RoutingProvider } from '../providers/types';
import type { Fix } from '../sim/simulator';

export interface NavUpdate {
  state: GuidanceState;
  route: NavRoute;
  fix: Fix;
  /** Seconds left (from the provider's duration, scaled by distance left). */
  timeLeft: number;
  distanceLeft: number;
  offRoute: boolean;
  rerouting: boolean;
  snapped: LonLat;
  heading: number;
}

export interface NavCallbacks {
  onUpdate(u: NavUpdate): void;
  onSay(u: Utterance): void;
  onRerouted?(r: NavRoute): void;
  /** The current route gained lane detail (same geometry). */
  onUpgraded?(r: NavRoute): void;
  onRerouteFailed?(err: unknown): void;
}

const OFF_ROUTE_M = 40;
const OFF_ROUTE_FIXES = 3;
const REROUTE_MIN_GAP_MS = 12000;

export class NavSession {
  private line: Line;
  private engine: GuidanceEngine;
  private along = 0;
  private offCount = 0;
  private wrongWayCount = 0;
  private rerouting = false;
  private lastRerouteAt = -Infinity;
  private ended = false;

  constructor(
    public route: NavRoute,
    private readonly destination: LonLat,
    private readonly opts: GuidanceOptions & Omit<RouteRequest, 'from' | 'to' | 'heading' | 'alternatives'>,
    private readonly provider: RoutingProvider | null,
    private readonly cb: NavCallbacks,
  ) {
    this.line = new Line(route.coords);
    this.engine = new GuidanceEngine(route.model, opts);
  }

  handleFix(fix: Fix) {
    if (this.ended) return;
    const pr = this.line.project(fix.coord, this.along);
    const accuracyAllowance = Math.max(OFF_ROUTE_M, Math.min(fix.accuracy * 1.5, 80));
    const isOff = pr.offset > accuracyAllowance;
    const wrongWay = fix.speed > 4 && headingDiff(fix.heading, pr.segHeading) > 120;
    this.offCount = isOff ? this.offCount + 1 : 0;
    this.wrongWayCount = wrongWay && !isOff ? this.wrongWayCount + 1 : 0;

    // Progress only moves forward (GPS jitter), unless we've clearly re-snapped further back.
    if (!isOff) this.along = pr.along < this.along - 30 ? pr.along : Math.max(this.along, pr.along);

    const offRoute = this.offCount >= OFF_ROUTE_FIXES || this.wrongWayCount >= 5;
    if (offRoute) this.reroute(fix);

    const { state, say } = this.engine.update(this.along, fix.speed, fix.time);
    if (!offRoute && !this.rerouting) for (const u of say) this.cb.onSay(u);
    const left = Math.max(0, this.route.length - this.along);
    const snapped = this.line.at(this.along);
    this.cb.onUpdate({
      state, route: this.route, fix,
      timeLeft: this.route.length > 0 ? this.route.duration * (left / this.route.length) : 0,
      distanceLeft: left, offRoute, rerouting: this.rerouting,
      snapped: isOff ? fix.coord : snapped.p,
      heading: fix.speed > 2 ? fix.heading : snapped.heading,
    });
    if (state.arrived) this.ended = true;
  }

  private async reroute(fix: Fix) {
    if (!this.provider || this.rerouting) return;
    const now = Date.now();
    if (now - this.lastRerouteAt < REROUTE_MIN_GAP_MS) return;
    this.rerouting = true;
    this.lastRerouteAt = now;
    this.cb.onSay({ text: 'Rerouting.', priority: 'info', key: `reroute:${now}` });
    try {
      const [r] = await this.provider.route({
        ...this.opts, from: fix.coord, heading: fix.speed > 3 ? fix.heading : undefined, to: this.destination, alternatives: false,
      });
      if (!r) throw new Error('No route');
      this.setRoute(r);
      this.cb.onRerouted?.(r);
      // Use the first lane details immediately, then add signs and lane access when ready.
      const upgrade = ([er]: NavRoute[]) => { if (er && !this.ended) this.upgradeRoute(er); };
      this.provider.enrich?.([r], { onPartial: upgrade }).then(upgrade).catch(() => {});
    } catch (e) {
      this.cb.onRerouteFailed?.(e);
    } finally {
      this.rerouting = false;
    }
  }

  setRoute(r: NavRoute) {
    this.route = r;
    this.line = new Line(r.coords);
    this.along = 0;
    this.offCount = 0;
    this.wrongWayCount = 0;
    this.engine.setRoute(r.model);
  }

  /** Same route with more lane detail: swap it in without losing our place. */
  upgradeRoute(r: NavRoute) {
    if (r.id !== this.route.id) return;
    this.route = r;
    this.engine.updateModel(r.model);
    this.cb.onUpgraded?.(r);
  }

  end() { this.ended = true; }
}
