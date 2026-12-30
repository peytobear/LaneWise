// The big lane strip on the driving screen: one box per lane, recommended lanes lit,
// trap lanes marked with where they bite. Never shows a "you are here" lane.
import type { LanePlan, RouteModel } from '../lane/types';
import { placePhrase, trapPhrase, type Units } from '../lane/phrasing';
import { arrowSvg } from './arrows';

/** Map text (street names come from OpenStreetMap, which anyone can edit) is never trusted as HTML. */
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function renderLaneStrip(el: HTMLElement, plan: LanePlan, route: RouteModel, pos: number, units: Units) {
  el.innerHTML = laneStripHtml(plan, route, pos, units);
}

export function laneStripHtml(plan: LanePlan, route: RouteModel, pos: number, units: Units): string {
  if (plan.approachIndex < 0 || plan.laneCount === 0) {
    return plan.status === 'none' ? '' : `<div class="lanes-none">Lane info not available here</div>`;
  }
  const ap = route.approaches[plan.approachIndex]!;
  const rec = new Set(plan.recommended);
  const traps = new Map(plan.traps.map((t) => [t.lane, t]));
  const cells = ap.lanes!.map((l, i) => {
    const t = traps.get(i);
    const isRec = rec.has(i);
    const cls = isRec ? 'rec' : t ? 'trap' : '';
    const label = t ? `${escapeHtml(short(trapPhrase(t)))}<br>${escapeHtml(shortPlace(placePhrase(route, t.approachIndex, pos, units)))}` : isRec ? 'Use' : '';
    const access = l.access && l.access !== 'general' ? `<span class="badge">${l.access === 'hov' ? 'HOV' : l.access === 'bus' ? 'BUS' : l.access === 'bike' ? 'BIKE' : 'NO'}</span>` : '';
    return `<div class="lane ${cls}" aria-label="lane ${i + 1}${isRec ? ', recommended' : ''}${t ? ', avoid' : ''}">${access}${arrowSvg(l.turns)}<div class="lane-label">${label}</div></div>`;
  });
  const note = plan.status === 'partial' ? '<div class="lanes-note">Some lights ahead have no lane info</div>' : '';
  return `<div class="lanes" style="--n:${ap.lanes!.length}">${cells.join('')}</div>${note}`;
}

const short = (s: string) => s.replace('-turn-only', ' only').replace('-only', ' only').replace('a carpool lane', 'carpool').replace('a bus lane', 'bus').replace('a bike lane', 'bike');
const shortPlace = (s: string) => s.replace(/^at the next /, 'next ').replace(/^at the (light|intersection) in /, 'in ').replace(/^at /, '').replace(/ Street$/, ' St').replace(/ Avenue$/, ' Ave').replace(/ Road$/, ' Rd');
