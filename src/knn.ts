export type Example = { label: string; x: number[] };

export function classify(train: Example[], input: number[], k = 3, slack = 1.5): string | null {
  if (train.length < k) return null;

  // Scale every feature so large values don't dominate
  const stats = input.map((_, i) => {
    const col = train.map((e) => e.x[i]);
    const mean = col.reduce((s, v) => s + v, 0) / col.length;
    const std = Math.sqrt(col.reduce((s, v) => s + (v - mean) ** 2, 0) / col.length) || 1;
    return { mean, std };
  });
  const scale = (x: number[]) => x.map((v, i) => (v - stats[i].mean) / stats[i].std);
  const dist = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]));

  const data = train.map((e) => ({ label: e.label, x: scale(e.x) }));
  const q = scale(input);
  const near = data
    .map((e) => ({ label: e.label, d: dist(e.x, q) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, k);

  const votes: Record<string, number> = {};
  near.forEach((n) => (votes[n.label] = (votes[n.label] ?? 0) + 1));
  const [label, count] = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
  if (count < 2) return null;

  // Reject movements that are unlike anything recorded
  const same = data.filter((e) => e.label === label);
  const spread = Math.max(
    ...same.map((a) => Math.min(...same.filter((b) => b !== a).map((b) => dist(a.x, b.x)))),
  );
  const closest = near.find((n) => n.label === label)!.d;
  return closest <= spread * slack ? label : null;
}