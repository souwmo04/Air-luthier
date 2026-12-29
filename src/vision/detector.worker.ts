import { HandDetector } from './detector';
import type { FromWorker, ToWorker } from './liveDetector';

const reply = (m: FromWorker) => postMessage(m);
let detector: HandDetector | null = null;

addEventListener('message', async ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === 'start') {
    try {
      detector = await HandDetector.create(data.wasm, true);
      reply({ type: 'ready' });
    } catch (e) {
      reply({ type: 'failed', reason: String(e) });
    }
    return;
  }
  const { bitmap, aspect, t, autoLight } = data;
  try {
    if (!detector) throw new Error('Not ready');
    const begin = performance.now();
    detector.autoLight = autoLight;
    const hands = detector.detect(bitmap, aspect, t);
    reply({ type: 'hands', hands, ms: performance.now() - begin, light: detector.light });
  } catch {
    reply({ type: 'hands', hands: [], ms: 0, light: 128 });
  } finally {
    bitmap.close();
  }
});
