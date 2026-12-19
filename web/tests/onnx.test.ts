import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as ort from 'onnxruntime-web';
import { assembleFeatures, baseFeatures, COUNT } from '../src/modules/routes/surface';

describe('Curbcut surface model', () => {
  it('runs on features from the TypeScript port and returns three probabilities', async () => {
    ort.env.wasm.numThreads = 1;
    const bytes = readFileSync(resolve(__dirname, '../public/models/curbcut_roughness.onnx'));
    const s = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
    expect(s.inputNames).toContain('X');
    const win = (amp: number, spike: boolean) => Array.from({ length: COUNT }, (_, i) => ({
      ax: amp * Math.sin(i * 1.7), ay: amp * Math.cos(i * 2.3), az: 9.81 + amp * Math.sin(i * 3.1) + (spike && i === 50 ? 12 : 0),
      gx: 0.02 * Math.sin(i), gy: 0.01, gz: 0
    }));
    const results: number[][] = [];
    for (const [amp, spike] of [[0.03, false], [1.6, false], [0.05, true]] as const) {
      const b = baseFeatures(win(amp, spike));
      const quiet = baseFeatures(win(0.03, false));
      const f = assembleFeatures(b, [quiet, quiet, quiet], quiet);
      const out = await s.run({ X: new ort.Tensor('float32', f, [1, 36]) });
      const p = Array.from(out.probabilities.data as Float32Array);
      expect(p.length).toBe(3);
      expect(p.reduce((a, x) => a + x, 0)).toBeCloseTo(1, 3);
      results.push(p);
    }
    console.log('smooth / vibrating / spike probabilities:', results.map((r) => r.map((x) => x.toFixed(2)).join(' ')));
    expect(results[0][0]).toBeGreaterThan(results[1][0]); // calm window is "smoother" than the vibrating one
  }, 30000);
});
