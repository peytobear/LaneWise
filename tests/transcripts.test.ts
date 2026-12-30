// Spoken guidance for each demo scenario, driven at 30 mph. The transcripts are saved as
// readable text in tests/__transcripts__/; review them when wording changes.
import { expect, it } from 'vitest';
import { GuidanceEngine, shortDistance } from '../src/lane';
import { SCENARIOS } from '../src/sim/scenarios';

for (const sc of SCENARIOS) {
  it(`transcript: ${sc.id}`, async () => {
    const g = new GuidanceEngine(sc.route, { units: 'imperial' });
    const lines = [`# ${sc.title}`, sc.description, ''];
    const v = 13.4;
    for (let t = 0, pos = 0; pos <= sc.route.length; t++, pos += v) {
      for (const u of g.update(pos, v, t * 1000).say) {
        lines.push(`${shortDistance(pos, 'imperial').padStart(7)}  [${u.priority}] ${u.text}`);
      }
    }
    await expect(lines.join('\n') + '\n').toMatchFileSnapshot(`./__transcripts__/${sc.id}.txt`);
  });
}
