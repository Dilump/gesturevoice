import { resample, type Recording } from './motion';

export function listen(onGesture: (rec: Recording) => void, threshold = 3) {
  let buf: { t: number; v: number[] }[] = [];
  let startedAt: number | null = null;
  let quietUntil = 0;

  const onMotion = (e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity;
    const r = e.rotationRate;
    if (a?.x == null || r?.alpha == null) return;

    const t = performance.now();
    const v = [a.x, a.y!, a.z!, r.alpha, r.beta!, r.gamma!];
    const prev = buf[buf.length - 1]?.v;
    buf.push({ t, v });
    buf = buf.filter((s) => t - s.t <= 2000);

    // A sudden change in acceleration marks the start of a movement
    const change = prev ? Math.hypot(v[0] - prev[0], v[1] - prev[1], v[2] - prev[2]) : 0;
    if (startedAt === null && t > quietUntil && change > threshold) startedAt = t;

    if (startedAt !== null && t - startedAt >= 1700) {
      const first = buf[0].t;
      onGesture(resample(buf.map((s) => ({ t: s.t - first, v: s.v })), 2000, 100));
      startedAt = null;
      quietUntil = t + 1500;
    }
  };

  window.addEventListener('devicemotion', onMotion);
  return () => window.removeEventListener('devicemotion', onMotion);
}