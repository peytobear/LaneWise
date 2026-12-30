import { describe, expect, it } from 'vitest';
import { scoreVoice } from '../src/app/voice';

const best = (names: [string, string][]) =>
  names.map(([name, lang]) => ({ name, lang, s: scoreVoice({ name, lang }) })).sort((a, b) => b.s - a.s)[0]!.name;

describe('voice choice', () => {
  it('Windows Chrome: Google voice over the robotic Microsoft David/Zira', () => {
    expect(best([['Microsoft David - English (United States)', 'en-US'], ['Microsoft Zira - English (United States)', 'en-US'], ['Google US English', 'en-US'], ['Google Deutsch', 'de-DE']])).toBe('Google US English');
  });
  it('Edge: a Natural neural voice wins', () => {
    expect(best([['Microsoft David - English (United States)', 'en-US'], ['Google US English', 'en-US'], ['Microsoft Aria Online (Natural) - English (United States)', 'en-US']])).toBe('Microsoft Aria Online (Natural) - English (United States)');
  });
  it('iPhone: Premium/Enhanced over compact voices and novelty voices', () => {
    expect(best([['Samantha', 'en-US'], ['Ava (Premium)', 'en-US'], ['Zarvox', 'en-US'], ['Fred', 'en-US']])).toBe('Ava (Premium)');
    expect(best([['Samantha', 'en-US'], ['Fred', 'en-US'], ['Albert', 'en-US']])).toBe('Samantha');
  });
  it('never picks a non-English voice', () => {
    expect(scoreVoice({ name: 'Google français', lang: 'fr-FR' })).toBeLessThan(-100);
  });
});

describe('iPhone app voices (quality is only in the voice id)', () => {
  const ios = (name: string, q: string) => ({ name, lang: 'en-US', voiceURI: `com.apple.voice.${q}.en-US.${name}` });
  it('a downloaded Premium voice beats the built-in compact ones', () => {
    const vs = [ios('Samantha', 'compact'), ios('Fred', 'compact'), ios('Zoe', 'premium'), ios('Evan', 'enhanced')];
    vs.sort((a, b) => scoreVoice(b) - scoreVoice(a));
    expect(vs.map((v) => v.name)).toEqual(['Zoe', 'Evan', 'Samantha', 'Fred']);
  });
});
