/** Keep progress moving during the large speech model, even on a slow link.
 * A truncated response must fail before the cache commits the new file. */
export function countDownload(response: Response, expected: number, progress: (n: number) => void) {
  if (!response.ok || !response.body) throw new Error('File unavailable');
  let seen = 0;
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      seen += chunk.byteLength;
      if (seen > expected) throw new Error('Unexpected file size');
      progress(seen);
      controller.enqueue(chunk);
    },
    flush() {
      if (seen !== expected) throw new Error('Incomplete file');
    }
  }));
  const headers = new Headers(response.headers);
  // Fetch has already decoded compressed HTTP bodies.
  headers.delete('Content-Encoding');
  headers.delete('Vary');
  headers.set('Content-Length', String(expected));
  return new Response(body, { headers });
}
