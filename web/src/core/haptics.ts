/** Vibration signatures copied from the Android Haptic table (on/off millisecond pairs). */
export const HAPTICS = {
  none: [],
  distant: [100, 420, 100],
  near: [100, 230, 100, 230, 100],
  veryNear: [100, 80, 100, 80, 100, 80, 100],
  // Single-motor cues. Left is a long pulse then a short one, right is
  // the reverse. The gap closes as a hazard gets nearer. STOP always wins.
  distantLeft: [300, 420, 80],
  nearLeft: [300, 230, 80],
  veryNearLeft: [300, 80, 80],
  distantRight: [80, 420, 300],
  nearRight: [80, 230, 300],
  veryNearRight: [80, 80, 300],
  behind: [250, 150, 250, 150, 250],
  turnLeft: [380, 100, 70, 100, 70],
  turnRight: [70, 100, 70, 100, 380],
  turnAround: [280, 100, 280, 100, 280, 100, 280],
  stop: [700, 100, 700, 100, 700],
  siren: [450, 150, 250, 150, 450],
  horn: [150, 75, 650],
  alarm: [300, 100, 300, 100, 300],
  doorbell: [250, 180, 100],
  knock: [70, 100, 70, 100, 70],
  shout: [180, 100, 180, 100, 420],
  name: [120, 80, 120, 80, 400],
  custom: [200, 120, 200],
  action: [70],
  social: [40],
  dot: [60]
} as const;

export type HapticName = keyof typeof HAPTICS;

export function hazardHaptic(direction: 'left' | 'right' | 'ahead' | 'behind', metres: number): HapticName {
  const proximity = metres <= 1 ? 'veryNear' : metres <= 2 ? 'near' : 'distant';
  if (direction === 'behind') return 'behind';
  if (direction === 'left') return `${proximity}Left`;
  if (direction === 'right') return `${proximity}Right`;
  return proximity;
}

export function canVibrate(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

export function vibrate(pattern: readonly number[] | number[]) {
  if (!canVibrate()) return;
  try { navigator.vibrate(pattern.length ? [...pattern] : 0); } catch { /* ignore */ }
}

export function stopVibration() {
  if (canVibrate()) try { navigator.vibrate(0); } catch { /* ignore */ }
}
