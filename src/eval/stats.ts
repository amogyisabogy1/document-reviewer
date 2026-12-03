// Small-sample statistics for the eval. Wilson score interval: a 95% range for a proportion that behaves well
// at small n and near 0% or 100% (where the usual p ± 1.96·se gives impossible ranges like 102%).
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (!n) return [0, 1];
  const p = k / n, d = 1 + z * z / n;
  const c = (p + z * z / (2 * n)) / d, h = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
export const interval = (k: number, n: number) => {
  if (!n) return "n/a";
  const [lo, hi] = wilson(k, n);
  return `${Math.round(lo * 100)}% to ${Math.round(hi * 100)}%`;
};
