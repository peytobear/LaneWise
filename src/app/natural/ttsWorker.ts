// Runs the Kokoro voice model in the background so the app never freezes while it speaks.
// The model (~92 MB, Apache-2.0) is downloaded once from Hugging Face and kept in the
// browser's cache; the speech engine itself (ONNX Runtime) ships with LaneWise.
import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';

type Job = { id: number; text: string; voice: string; urgent: boolean };
type In =
  | { type: 'init'; wasmPaths: { mjs: string; wasm: string } }
  | { type: 'gen'; id: number; text: string; voice: string; urgent: boolean };

let tts: KokoroTTS | null = null;
const queue: Job[] = [];
let busy = false;
const post = (m: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

async function init(wasmPaths: { mjs: string; wasm: string }) {
  const wasm = env.backends.onnx.wasm!;
  wasm.wasmPaths = wasmPaths;
  // One core: more needs headers GitHub Pages can't send, and measured only ~1.4x faster.
  wasm.numThreads = 1;
  wasm.proxy = false;
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  const files = new Map<string, { loaded: number; total: number }>();
  try {
    tts = await KokoroTTS.from_pretrained(MODEL, {
      dtype: 'q8', device: 'wasm',
      // Progress follows the model file itself (the other files are tiny and finish first).
      progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (!p.file || !p.file.endsWith('.onnx')) return;
        if (p.status === 'progress') files.set(p.file, { loaded: p.loaded ?? 0, total: p.total ?? 0 });
        else if (p.status === 'done') { const f = files.get(p.file); files.set(p.file, { loaded: f?.total ?? 1, total: f?.total ?? 1 }); }
        else return;
        let loaded = 0, total = 0;
        for (const f of files.values()) { loaded += f.loaded; total += f.total; }
        post({ type: 'progress', loaded, total });
      },
    });
    post({ type: 'ready' });
    void pump();
  } catch (e) {
    post({ type: 'failed', error: String((e as Error)?.message ?? e) });
  }
}

async function pump() {
  if (busy || !tts) return;
  busy = true;
  try {
    while (queue.length) {
      // Let new messages in first, so an urgent line can jump ahead of background work.
      await new Promise((r) => setTimeout(r, 0));
      if (!queue.length) break;
      const i = queue.findIndex((j) => j.urgent);
      const job = queue.splice(i >= 0 ? i : 0, 1)[0]!;
      try {
        const audio = await tts.generate(job.text, { voice: job.voice as never });
        const pcm = audio.audio as Float32Array;
        post({ type: 'audio', id: job.id, pcm, rate: audio.sampling_rate }, [pcm.buffer]);
      } catch (e) {
        post({ type: 'genFailed', id: job.id, error: String((e as Error)?.message ?? e) });
      }
    }
  } finally {
    busy = false;
  }
}

self.onmessage = (e: MessageEvent<In>) => {
  const m = e.data;
  if (m.type === 'init') void init(m.wasmPaths);
  else if (m.type === 'gen') { queue.push(m); void pump(); }
};
