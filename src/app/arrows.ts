// Lane arrow glyphs as SVG, in a 40x48 box. Stroke paths with an arrowhead marker.
import type { Movement, Turn } from '../lane/types';

const PATHS: Record<string, string> = {
  straight: 'M20 46 V8',
  left: 'M24 46 V26 Q24 14 12 14 H6',
  right: 'M16 46 V26 Q16 14 28 14 H34',
  slight_left: 'M22 46 V28 L10 10',
  slight_right: 'M18 46 V28 L30 10',
  sharp_left: 'M26 46 V20 L8 32',
  sharp_right: 'M14 46 V20 L32 32',
  uturn: 'M28 46 V18 Q28 8 19 8 Q10 8 10 18 V30',
  merge_to_left: 'M28 46 V30 L14 12',
  merge_to_right: 'M12 46 V30 L26 12',
};

export function arrowSvg(turns: (Turn | Movement)[], cls = ''): string {
  const ts = turns.filter((t) => t !== 'none');
  const list = ts.length ? ts : ['straight'];
  const id = `ah${Math.random().toString(36).slice(2, 8)}`;
  const paths = list.map((t) => `<path d="${Object.hasOwn(PATHS, t) ? PATHS[t] : PATHS.straight}" marker-end="url(#${id})"/>`).join('');
  return `<svg class="arrow ${cls}${ts.length ? '' : ' unmarked'}" viewBox="0 0 40 48" aria-hidden="true">
    <defs><marker id="${id}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="currentColor"/></marker></defs>
    <g fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
}
