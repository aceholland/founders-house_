import { Capacitor, registerPlugin } from '@capacitor/core';
import { FeedbackEvent, Priority } from '../../core/feedback';
import { assessSurface, DepthGrid, GRID_SIZE, SurfaceGate, Terrain } from './depthGeometry';
import type { CameraModel } from './estimate';
import type { ResourceOwner } from '../../core/resources';

interface DepthNative {
  sample(input: { rgb: string }): Promise<{ grid: DepthGrid; ms: number }>;
  cancel(): Promise<void>;
}
const native = registerPlugin<DepthNative>('RiriDepth');
export const depthAvailable = () => Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('RiriDepth');

export interface DepthStatus { available: boolean; status: string; hint: string; ms: number | null }
interface DepthFrame { video: HTMLVideoElement; camera: CameraModel; clearance: number; wheels: boolean; now: number }
const SIZE = 192;

export function packRgb(data: Uint8ClampedArray): string {
  if (data.length !== SIZE * SIZE * 4) throw new Error('Wrong crop size');
  const bytes = new Uint8Array(SIZE * SIZE * 3);
  let j = 0;
  for (let i = 0; i < data.length; i += 4) {
    bytes[j++] = data[i]; bytes[j++] = data[i + 1]; bytes[j++] = data[i + 2];
  }
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

function crop(video: HTMLVideoElement, canvas: HTMLCanvasElement): Uint8ClampedArray {
  if (canvas.width !== SIZE || canvas.height !== SIZE) canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No canvas');
  const edge = Math.min(video.videoWidth, video.videoHeight);
  ctx.drawImage(video, Math.floor((video.videoWidth - edge) / 2), Math.floor((video.videoHeight - edge) / 2), edge, edge, 0, 0, SIZE, SIZE);
  const pixels = ctx.getImageData(0, 0, SIZE, SIZE).data;
  ctx.clearRect(0, 0, SIZE, SIZE);
  return pixels;
}

/** Run the exact live input path once without any motion or travel assumptions. */
export async function checkDepthSample(video: HTMLVideoElement, owner: ResourceOwner) {
  if (!owner.active || !depthAvailable()) throw new Error('Riri 5 required');
  owner.cleanup(() => { void native.cancel().catch(() => {}); });
  const result = await native.sample({ rgb: packRgb(crop(video, document.createElement('canvas'))) });
  const valid = result.grid.filter((v): v is number => v !== null && Number.isFinite(v));
  if (result.grid.length !== GRID_SIZE ** 2 || valid.length < result.grid.length * .9 ||
      Math.max(...valid) - Math.min(...valid) <= .001 || !Number.isFinite(result.ms)) throw new Error('Invalid depth grid');
  return { samples: valid.length, ms: result.ms };
}

export function depthWarning(kind: Terrain, wheels: boolean): FeedbackEvent {
  const issue = kind === 'drop' ? 'Possible drop or edge' : 'Possible step or raised surface';
  return {
    key: 'terrain-' + kind, priority: Priority.WARNING, risk: 1.6, haptic: 'veryNear',
    message: issue + ' near the camera centre. Pause and check ' +
      (wheels ? 'the surface and ramp access before rolling.' : 'with your mobility aid.')
  };
}

/** The camera/detector loop never waits on native inference. Ignore late results,
 * changes of view and predictions that outlive their owning session. */
export class DepthSession {
  readonly available = depthAvailable();
  private generation = 0;
  private busy = false;
  private flight = 0;
  private started = false;
  private next = 0;
  private sourceTime = -1;
  private lastAt = -Infinity;
  private canvas: HTMLCanvasElement | null = null;
  private gate = new SurfaceGate();
  private status = this.available ? 'Waiting for a steady frame.' : 'Depth requires Riri 5 on Android.';
  private ms: number | null = null;
  private warning: FeedbackEvent | null = null;
  private angle: number | null = null;
  grid: DepthGrid | null = null;
  count = 0;

  reset() {
    if (this.started) void native.cancel().catch(() => {});
    this.generation++;
    this.flight++;
    this.started = this.busy = false;
    this.next = this.count = 0;
    this.sourceTime = -1;
    this.lastAt = -Infinity;
    this.gate.reset();
    this.warning = this.grid = this.canvas = this.ms = this.angle = null;
    this.status = this.available ? 'Waiting for a steady frame.' : 'Depth requires Riri 5 on Android.';
  }

  private invalidate(message: string) {
    this.gate.reset();
    this.warning = this.grid = this.ms = null;
    this.status = message;
  }

  read(now: number): { depth: DepthStatus; event: FeedbackEvent | null } {
    if (this.grid && (now - this.lastAt > 650 || now < this.lastAt)) this.invalidate('Depth expired. Waiting for a fresh frame.');
    return { depth: { available: this.available, status: this.status, hint: this.warning?.message ?? '', ms: this.ms }, event: this.warning };
  }

  update(frame: DepthFrame, moving: boolean) {
    if (!this.available) return this.read(frame.now);
    const pitch = frame.camera.pitchDownRad;
    if (moving || (this.angle !== null && (pitch === null || Math.abs(pitch - this.angle) > .1))) {
      this.generation++;
      this.invalidate('Camera moved. Check the surface directly.');
      this.angle = null;
    } else if (!this.busy && frame.now >= this.next && frame.video.currentTime !== this.sourceTime) {
      this.next = frame.now + 220;
      this.sourceTime = frame.video.currentTime;
      this.angle = pitch;
      void this.capture(frame);
    }
    return this.read(frame.now);
  }

  private async capture({ video, camera, wheels, clearance, now }: DepthFrame) {
    const token = this.generation;
    const flight = ++this.flight;
    this.busy = true;
    try {
      const canvas = this.canvas ??= document.createElement('canvas');
      const pixels = crop(video, canvas);
      let lit = 0;
      for (let i = 0; i < pixels.length; i += 32) {
        const l = .21 * pixels[i] + .72 * pixels[i + 1] + .07 * pixels[i + 2];
        if (l > 28 && l < 247) lit++;
      }
      if (lit < pixels.length / 320) { this.invalidate('Depth uncertain in this light.'); return; }
      this.started = true;
      const result = await native.sample({ rgb: packRgb(pixels) });
      if (this.generation !== token) return;
      if (performance.now() - now > 650) { this.invalidate('Depth inference delayed.'); return; }
      if (result.grid.length !== GRID_SIZE ** 2 || !Number.isFinite(result.ms)) throw new Error();
      this.lastAt = now;
      this.ms = result.ms;
      this.grid = result.grid;
      this.count++;
      const surface = assessSurface(result.grid, camera, clearance, wheels);
      const kind = this.gate.update(surface, now);
      this.warning = kind ? depthWarning(kind, wheels) : null;
      this.status = surface.quality === 'missing' ? 'Too little depth variation.' :
        surface.quality === 'relative' ? 'Relative depth only. Floor unverified.' :
          'Relative depth with an estimated floor. Check the surface.';
    } catch {
      if (token !== this.generation) return;
      this.invalidate('Depth unavailable. Keep using your mobility aid.');
      this.next = now + 3000;
    } finally {
      if (this.flight === flight) this.busy = false;
    }
  }
}
