import { classify, type Example } from './knn';

export function checkGestures(examples: Example[]) {
  let correct = 0;
  const mixed: Record<string, number> = {};
  const unsure: Record<string, number> = {};

  examples.forEach((e, i) => {
    const rest = examples.filter((_, j) => j !== i);
    const guess = classify(rest, e.x);
    if (guess === e.label) correct++;
    else if (guess === null) unsure[e.label] = (unsure[e.label] ?? 0) + 1;
    else {
      const pair = [e.label, guess].sort().join(' and ');
      mixed[pair] = (mixed[pair] ?? 0) + 1;
    }
  });

  return {
    accuracy: examples.length ? correct / examples.length : 0,
    similar: Object.keys(mixed).filter((p) => mixed[p] >= 2),
    inconsistent: Object.keys(unsure).filter((l) => unsure[l] >= 3),
  };
}