import { useEffect, useRef, useState } from 'react';
import { Clip, Frame, Hand, P, POSE_POINTS } from './signs';

/*
 * 3D sign avatar (sections 3.3 and 9.3 H3: "text -> sign pose sequence -> avatar"). It replays
 * hand and body landmarks recorded from real ISL signers (the INCLUDE reference templates, or
 * phrases the user taught), so every movement comes from a human signer. The figure can be
 * turned left and right (drag, or the buttons) to see hand shapes from the side.
 */

export interface AvatarItem { label: string; clip: Clip }

const HAND_LINKS = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
const pi = (idx: number) => POSE_POINTS.indexOf(idx);

function lerp(a: P, b: P, t: number): P { return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }; }
// Hands are drawn 1.6x larger than life so hand shapes stay readable on a phone screen.
const HAND_SCALE = 1.6;
function handPoints(h: Hand): P[] { const k = h.palmScale * HAND_SCALE; return h.shape.map((s) => ({ x: h.wrist.x + s.x * k, y: h.wrist.y + s.y * k, z: h.wrist.z + s.z * k })); }

function frameAt(clip: Clip, u: number): Frame {
  const f = Math.min(clip.frames.length - 1.001, Math.max(0, u * (clip.frames.length - 1)));
  const i = Math.floor(f), t = f - i;
  const a = clip.frames[i], b = clip.frames[i + 1] ?? a;
  const hand = (x: Hand | null, y: Hand | null): Hand | null => {
    if (!x || !y) return t < 0.5 ? x : y;
    return { wrist: lerp(x.wrist, y.wrist, t), palmScale: x.palmScale + (y.palmScale - x.palmScale) * t, shape: x.shape.map((p, k) => lerp(p, y.shape[k], t)) };
  };
  return { left: hand(a.left, b.left), right: hand(a.right, b.right), pose: a.pose.map((p, k) => (p && b.pose[k] ? lerp(p, b.pose[k]!, t) : p ?? b.pose[k])) };
}

export function drawAvatar(canvas: HTMLCanvasElement, frame: Frame, yaw: number, dark: boolean) {
  const W = canvas.width, H = canvas.height;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);
  const scale = W * 0.26;
  const cx = W / 2, cy = H * 0.38;
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const proj = (p: P) => {
    const X = p.x * cos + p.z * 0.6 * sin;
    const Z = -p.x * sin + p.z * 0.6 * cos;
    const k = 4 / (4 + Z);
    return { x: cx + X * scale * k, y: cy + p.y * scale * k, z: Z };
  };
  const pose = (i: number) => frame.pose[pi(i)] ?? null;
  const ls = pose(11), rs = pose(12);
  if (!ls || !rs) return;
  const lh = pose(23) ?? { x: ls.x, y: ls.y + 1.5, z: ls.z };
  const rh = pose(24) ?? { x: rs.x, y: rs.y + 1.5, z: rs.z };
  const skin = dark ? '#d9b38c' : '#c98f5f';
  const cloth = dark ? '#3b5bab' : '#2f5fd0';
  const line = (a: P, b: P, w: number, color: string) => { const A = proj(a), B = proj(b); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke(); };

  // Torso
  ctx.fillStyle = cloth;
  ctx.beginPath();
  [ls, rs, rh, lh].map(proj).forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
  ctx.closePath(); ctx.fill();
  // Neck and head
  const neck = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 - 0.12, z: (ls.z + rs.z) / 2 };
  const nose = pose(0) ?? { x: neck.x, y: neck.y - 0.55, z: neck.z };
  line(neck, { ...nose, y: nose.y + 0.15 }, scale * 0.16, skin);
  const head = proj({ ...nose, y: nose.y - 0.05 });
  ctx.fillStyle = skin; ctx.beginPath(); ctx.ellipse(head.x, head.y, scale * 0.3, scale * 0.37, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = dark ? '#222' : '#2b2b2b'; ctx.beginPath(); ctx.ellipse(head.x, head.y - scale * 0.2, scale * 0.31, scale * 0.19, 0, Math.PI, Math.PI * 2); ctx.fill();
  // Arms (draw the far arm first)
  const arms: [P, P | null, P | null, Hand | null, string][] = [
    [ls, pose(13), pose(15), frame.left, '#f2b632'],
    [rs, pose(14), pose(16), frame.right, '#5fd3a0']
  ];
  arms.sort((a, b) => proj(b[0]).z - proj(a[0]).z);
  for (const [sh, el, wr, hand, color] of arms) {
    const wristP = hand ? hand.wrist : wr;
    if (el) { line(sh, el, scale * 0.17, cloth); if (wristP) line(el, wristP, scale * 0.14, skin); }
    if (hand) {
      const pts = handPoints(hand);
      for (const [a, b] of HAND_LINKS) line(pts[a], pts[b], Math.max(3, scale * 0.075), skin);
      for (const k of [4, 8, 12, 16, 20]) { const q = proj(pts[k]); ctx.fillStyle = color; ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(3.5, scale * 0.05), 0, Math.PI * 2); ctx.fill(); }
    }
  }
}

export function phrasesInText(text: string, labels: string[]): string[] {
  const t = ` ${text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ')} `;
  const found: { l: string; i: number }[] = [];
  for (const l of [...labels].sort((a, b) => b.length - a.length)) {
    const i = t.indexOf(` ${l.toLowerCase()} `);
    if (i >= 0 && !found.some((f) => i >= f.i && i < f.i + f.l.length + 1)) found.push({ l, i });
  }
  return found.sort((a, b) => a.i - b.i).map((f) => f.l);
}

export function SignAvatar({ items, loop = true, height = 300, onDone }: { items: AvatarItem[]; loop?: boolean; height?: number; onDone?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [yaw, setYaw] = useState(0);
  const [index, setIndex] = useState(0);
  const yawRef = useRef(0);
  yawRef.current = yaw;
  const drag = useRef<number | null>(null);

  useEffect(() => { setIndex(0); }, [items]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !items.length) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = c.clientWidth * dpr; c.height = height * dpr;
    let raf = 0;
    let i = 0;
    let start = performance.now();
    const dark = document.documentElement.dataset.theme === 'dark';
    const tick = (now: number) => {
      const item = items[i];
      const dur = Math.max(600, item.clip.durationMs);
      const u = (now - start) / dur;
      if (u >= 1.25) { // short hold between signs
        i++;
        if (i >= items.length) { if (!loop) { onDone?.(); return; } i = 0; }
        setIndex(i);
        start = now;
      }
      drawAvatar(c, frameAt(items[i].clip, Math.min(1, (now - start) / Math.max(600, items[i].clip.durationMs))), yawRef.current, dark);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [items, loop, height]); // eslint-disable-line

  if (!items.length) return null;
  return (
    <div className="avatar">
      <canvas ref={canvas} style={{ height }} role="img" aria-label={`Sign avatar signing: ${items.map((x) => x.label).join(', ')}`}
        onPointerDown={(e) => { drag.current = e.clientX; (e.target as Element).setPointerCapture?.(e.pointerId); }}
        onPointerMove={(e) => { if (drag.current !== null) { setYaw((y) => Math.max(-1.2, Math.min(1.2, y + (e.clientX - drag.current!) / 150))); drag.current = e.clientX; } }}
        onPointerUp={() => { drag.current = null; }} />
      <div className="avatar-bar">
        <button className="icon-btn" aria-label="Turn left" onClick={() => setYaw((y) => Math.max(-1.2, y - 0.4))}>⟲</button>
        <span className="avatar-label">{items[index]?.label}</span>
        <button className="icon-btn" aria-label="Turn right" onClick={() => setYaw((y) => Math.min(1.2, y + 0.4))}>⟳</button>
      </div>
    </div>
  );
}
