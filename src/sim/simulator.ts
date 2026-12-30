// Plays a route without GPS: produces the same position fixes the GPS would, at a chosen
// speed-up, slowing for turns and lights like a driver would.
import { destination, Line, type LonLat } from '../geo/geo';
import type { NavRoute } from '../providers/types';

export interface Fix {
  coord: LonLat;
  heading: number;
  speed: number; // m/s
  accuracy: number;
  time: number; // ms
  /** Simulator only: true distance along the route (used to check the GPS snapping). */
  simAlong?: number;
}

export class DriveSimulator {
  private line: Line;
  private along = 0;
  private speed = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private simTime = 0;
  speedUp = 1;
  paused = false;
  /** Set by "Miss next turn": drive straight through the next turn instead of taking it. */
  private missAt: number | null = null;
  private straight: { from: LonLat; heading: number; along: number } | null = null;

  constructor(private route: NavRoute, private onFix: (f: Fix) => void, private onEnd: () => void) {
    this.line = new Line(route.coords);
  }

  start() {
    const TICK = 250;
    this.timer = setInterval(() => {
      if (this.paused) return;
      for (let k = 0; k < this.speedUp; k++) this.step(TICK / 1000);
      if (this.straight) {
        const p = destination(this.straight.from, this.straight.heading, this.straight.along);
        this.onFix({ coord: p, heading: this.straight.heading, speed: this.speed, accuracy: 5, time: this.simTime });
        return;
      }
      const { p, heading } = this.line.at(this.along);
      this.onFix({ coord: p, heading, speed: this.speed, accuracy: 5, time: this.simTime, simAlong: this.along });
      if (this.missAt !== null && this.along >= this.missAt) {
        this.straight = { from: p, heading, along: 0 };
        this.missAt = null;
      }
      if (this.along >= this.line.length - 1) { this.stop(); this.onEnd(); }
    }, TICK);
  }

  /** Drive straight past the next turn (to try rerouting). */
  missNextTurn() {
    const next = this.route.model.approaches.find((a) => a.isManeuver && a.distance > this.along + 30);
    if (next) this.missAt = next.distance - 5;
  }

  /** Continue on a new route (after a reroute), from its start. */
  follow(route: NavRoute) {
    this.route = route;
    this.line = new Line(route.coords);
    this.along = 0;
    this.straight = null;
  }

  private step(dt: number) {
    if (this.straight) {
      this.speed = Math.min(13, this.speed + 2 * dt);
      this.straight.along += this.speed * dt;
      this.simTime += dt * 1000;
      return;
    }
    const aps = this.route.model.approaches;
    const next = aps.find((a) => a.distance > this.along + 1);
    const cruise = next?.speed ?? 13.4;
    // Slow to ~15 mph for a turn, ~22 mph through a light, coming to the end gently.
    let target = cruise;
    if (next) {
      const d = next.distance - this.along;
      const slow = next.isManeuver ? 6.5 : next.signal ? Math.min(cruise, 10) : cruise;
      if (d < 120) target = slow + (cruise - slow) * Math.max(0, (d - 30) / 90);
    }
    const toEnd = this.line.length - this.along;
    if (toEnd < 150) target = Math.min(target, Math.max(3, toEnd / 12));
    const accel = target > this.speed ? 2 : -3;
    this.speed = Math.max(0, accel > 0 ? Math.min(target, this.speed + accel * dt) : Math.max(target, this.speed + accel * dt));
    this.along = Math.min(this.line.length, this.along + this.speed * dt);
    this.simTime += dt * 1000;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
