/*
 * Port of Guide InverseDepthCalibration.kt and the clearance checks in
 * GuideGeometry.kt. Adapted from Google Research Project Guideline,
 * Copyright 2023 Google LLC, Apache-2.0. This WebView pipeline has no ARCore
 * point cloud. Plane comparisons are hypotheses, never surveyed metres.
 */
import type { CameraModel } from './estimate';

export const GRID_SIZE = 24;
export type DepthGrid = Array<number | null>;
export interface Anchor { prediction: number; metres: number }
export interface DepthFit {
  inliers: number;
  estimate(prediction: number | null): number | null;
}

/** Bounded RANSAC on inverse range, followed by least-squares refinement.
 * Require both geometric span and consensus. Reject extrapolation. */
export function fitInverseDepth(anchors: Anchor[]): DepthFit | null {
  const valid = anchors.filter(a => Number.isFinite(a.prediction) && a.metres >= .3 && a.metres <= 8)
    .sort((a, b) => a.prediction - b.prediction);
  if (valid.length < 12) return null;
  const samples = valid.length <= 48 ? valid : Array.from({ length: 48 }, (_, i) => valid[Math.floor(i * (valid.length - 1) / 47)]);
  function span(points: Anchor[]) {
    const ranges = points.map(p => p.metres);
    return points[points.length - 1].prediction - points[0].prediction >= .025 &&
      Math.max(...ranges) - Math.min(...ranges) >= .65;
  }
  if (!span(samples)) return null;
  let best: Anchor[] = [], bestError = Infinity;
  for (let i = 0; i < samples.length - 1; i++) for (let j = i + 1; j < samples.length; j++) {
    const a = samples[i], b = samples[j], delta = b.prediction - a.prediction;
    if (delta < .025) continue;
    const scale = (1 / b.metres - 1 / a.metres) / delta;
    if (!(scale > 0 && Number.isFinite(scale))) continue;
    const shift = 1 / a.metres - scale * a.prediction;
    let error = 0;
    const inliers = samples.filter(p => {
      const diff = Math.abs(scale * p.prediction + shift - 1 / p.metres);
      if (diff > Math.max(.025, .12 / p.metres)) return false;
      error += diff;
      return true;
    });
    if (inliers.length > best.length || (inliers.length === best.length && error < bestError)) {
      best = inliers; bestError = error;
    }
  }
  if (best.length < 12 || best.length < samples.length * .7 || !span(best)) return null;
  const avgX = best.reduce((s, p) => s + p.prediction, 0) / best.length;
  const avgY = best.reduce((s, p) => s + 1 / p.metres, 0) / best.length;
  const variance = best.reduce((s, p) => s + (p.prediction - avgX) ** 2, 0);
  if (variance < 1e-6) return null;
  const scale = best.reduce((s, p) => s + (p.prediction - avgX) * (1 / p.metres - avgY), 0) / variance;
  const shift = avgY - scale * avgX;
  if (!(scale > 0 && Number.isFinite(scale) && Number.isFinite(shift))) return null;
  const min = best[0].prediction, max = best[best.length - 1].prediction;
  const margin = (max - min) * .1;
  return {
    inliers: best.length,
    estimate(value) {
      if (value === null || !Number.isFinite(value) || value < min - margin || value > max + margin) return null;
      const z = 1 / (scale * value + shift);
      return z >= .25 && z <= 6 ? z : null;
    }
  };
}

export type Terrain = 'drop' | 'rise';
export interface SurfaceEstimate {
  quality: 'missing' | 'relative' | 'plane' | 'calibrated';
  kind: Terrain | null;
  row: number;
}
const unknown: SurfaceEstimate = { quality: 'missing', kind: null, row: -1 };
const relative: SurfaceEstimate = { ...unknown, quality: 'relative' };

/**
 * Compare a central swath against lower side samples, assuming level ground.
 * The side samples may be walls, a ramp or other objects. Without independent
 * anchors this is an anomaly hint only. Missing depth is never a drop or a path.
 */
export function assessSurface(grid: DepthGrid, camera: CameraModel, clearance: number, wheels: boolean, anchors?: Anchor[]): SurfaceEstimate {
  const n = GRID_SIZE;
  if (grid.length !== n * n) return unknown;
  const finite = grid.filter((v): v is number => v !== null && Number.isFinite(v)).sort((a,b) => a - b);
  if (finite.length < grid.length * .9 || finite[Math.floor(finite.length * .95)] - finite[Math.floor(finite.length * .05)] < .025) return unknown;
  const { pitchDownRad: pitch, cameraHeight: h, focal, width, height } = camera;
  if (pitch === null || !Number.isFinite(pitch) || pitch < .12 || pitch > .93 ||
      ![h, focal, width, height, clearance].every(x => Number.isFinite(x) && x > 0)) return relative;
  const edge = Math.min(width, height);
  // Image centre is unchanged by the square crop. In camera coordinates the
  // vertical component of a ray at optical depth z equals z * down(row).
  const ray = (index: number) => ((index + .5) / n - .5) * edge / focal;
  const down = (row: number) => Math.sin(pitch) + ray(row) * Math.cos(pitch);
  const refs: Anchor[] = [];
  for (let row = 12; row < n; row++) {
    const z = h / down(row);
    for (const col of [2, 5, 18, 21]) {
      const prediction = grid[row * n + col];
      if (prediction !== null && Math.abs(ray(col) * z) > clearance * .5) refs.push({ prediction, metres: z });
    }
  }
  const fit = fitInverseDepth(anchors ?? refs);
  if (!fit) return relative;
  const quality = anchors ? 'calibrated' : 'plane';
  // Require a contiguous patch across several independent rows. The larger
  // uncertainty margin for an assumed plane suppresses fine kerb claims.
  const threshold = anchors ? (wheels ? .08 : .16) : Math.max(.15, h * (wheels ? .16 : .22));
  const count = [0, 0];
  for (let row = n - 1; row >= 13; row--) {
    let runs = [0, 0], widest = [0, 0];
    for (let col = 0; col < n; col++) {
      const z = fit.estimate(grid[row * n + col]);
      const within = z !== null && Math.abs(ray(col) * z) <= clearance / 2;
      const delta = within ? h - z! * down(row) : 0;
      for (let i = 0; i < 2; i++) {
        runs[i] = (i === 0 ? delta < -threshold : delta > threshold) ? runs[i] + 1 : 0;
        widest[i] = Math.max(runs[i], widest[i]);
      }
    }
    for (let i = 0; i < 2; i++) {
      count[i] = widest[i] >= 3 ? count[i] + 1 : 0;
      if (count[i] >= 2) return { quality, kind: i === 0 ? 'drop' : 'rise', row };
    }
  }
  return { quality, kind: null, row: -1 };
}

/** A hint needs separate frames with similar locations and fresh timestamps. */
export class SurfaceGate {
  private previous: { at: number; sample: SurfaceEstimate } | null = null;
  reset() { this.previous = null; }
  update(sample: SurfaceEstimate, at: number): Terrain | null {
    const prior = this.previous;
    if (!sample.kind || !Number.isFinite(at) || (prior && at <= prior.at)) { this.reset(); return null; }
    this.previous = { at, sample };
    return prior && at - prior.at <= 700 && prior.sample.kind === sample.kind &&
      prior.sample.quality === sample.quality && Math.abs(prior.sample.row - sample.row) <= 3 ? sample.kind : null;
  }
}
