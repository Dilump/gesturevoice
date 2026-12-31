export type Recording = number[][]; // 100 rows x 6 channels

export async function allowMotion(): Promise<boolean> {
  const DM = DeviceMotionEvent as unknown as {
    requestPermission?: () => Promise<string>;
  };
  if (!DM.requestPermission) return true;
  return (await DM.requestPermission()) === 'granted';
}

export function record(ms = 2000): Promise<Recording> {
  return new Promise((resolve, reject) => {
    const raw: { t: number; v: number[] }[] = [];
    const start = performance.now();

    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      const r = e.rotationRate;
      if (a?.x == null || r?.alpha == null) return;
      raw.push({
        t: performance.now() - start,
        v: [a.x, a.y!, a.z!, r.alpha, r.beta!, r.gamma!],
      });
    };

    window.addEventListener('devicemotion', onMotion);
    setTimeout(() => {
      window.removeEventListener('devicemotion', onMotion);
      if (raw.length < 20) return reject(new Error('No motion data. Use a phone.'));
      resolve(resample(raw, ms, 100));
    }, ms);
  });
}

// Phones send data at different rates, so convert to a fixed 50 Hz
export function resample(raw: { t: number; v: number[] }[], ms: number, n: number): Recording {
  let j = 0;
  return Array.from({ length: n }, (_, i) => {
    const t = (i * ms) / n;
    while (j < raw.length - 2 && raw[j + 1].t < t) j++;
    const a = raw[j], b = raw[j + 1];
    const w = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t || 1)));
    return a.v.map((x, c) => x + w * (b.v[c] - x));
  });
}

export function features(rec: Recording): number[] {
  return [0, 1, 2, 3, 4, 5].flatMap((c) => {
    const x = rec.map((row) => row[c]);
    const mean = x.reduce((s, v) => s + v, 0) / x.length;
    const ms = x.reduce((s, v) => s + v * v, 0) / x.length;
    const std = Math.sqrt(Math.max(0, ms - mean * mean));
    return [mean, std, Math.min(...x), Math.max(...x), Math.sqrt(ms)];
  });
}