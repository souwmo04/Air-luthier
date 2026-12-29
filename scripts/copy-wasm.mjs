// Serves MediaPipe's WASM runtime from our own site instead of a CDN.
// Only the hand tracking files are copied; the package also ships others.
import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
const from = new URL('../node_modules/@mediapipe/tasks-vision/wasm/', import.meta.url);
const to = new URL('../public/wasm/', import.meta.url);
await rm(to, { recursive: true, force: true });
await mkdir(to, { recursive: true });
for (const f of await readdir(from)) {
  if (f.startsWith('vision_wasm_')) await copyFile(new URL(f, from), new URL(f, to));
}
