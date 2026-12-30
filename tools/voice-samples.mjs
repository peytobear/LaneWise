// Makes WAV samples of one direction with Kokoro at different model qualities and voices,
// to compare by ear.  node tools/voice-samples.mjs <outdir>
import { KokoroTTS } from 'kokoro-js';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] ?? 'samples'; mkdirSync(out, { recursive: true });
const LINE = 'In a quarter mile, turn right onto Main Street. Stay in the right lane.';
const runs = [
  ['q8', 'af_heart'], ['fp16', 'af_heart'], ['fp32', 'af_heart'],
  ['fp32', 'af_bella'], ['fp32', 'am_michael'], ['fp32', 'am_fenrir'], ['fp32', 'bf_emma'],
];
const models = {};
for (const [dtype, voice] of runs) {
  models[dtype] ??= await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype, device: 'cpu' });
  const t = Date.now();
  const audio = await models[dtype].generate(LINE, { voice });
  const name = `${out}/${dtype}-${voice}.wav`;
  await audio.save(name);
  console.log(name, `${Date.now() - t} ms`);
}
