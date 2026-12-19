import { expect, it } from 'vitest';
import { countDownload } from '../src/core/cacheFile';

it('reports progress within a single asset and preserves the media type', async () => {
  const received: number[] = [];
  const data = new ReadableStream({ start(c) {
    c.enqueue(new Uint8Array([1, 2])); c.enqueue(new Uint8Array([3])); c.close();
  } });
  const counted = countDownload(new Response(data, { headers: { 'Content-Type': 'application/wasm', Vary: 'Origin' } }), 3, n => received.push(n));
  expect(counted.headers.has('Vary')).toBe(false);
  expect(counted.headers.get('Content-Type')).toBe('application/wasm');
  expect([...new Uint8Array(await counted.arrayBuffer())]).toEqual([1,2,3]);
  expect(received).toEqual([2,3]);
});
it('rejects short or overlong downloads before declaring readiness', async () => {
  for (const size of [2, 4]) await expect(countDownload(new Response('abc'), size, () => {}).blob()).rejects.toThrow();
});
