// FSRS-6：根據「穩定度 S（天）」和「難度 D（1–10）」安排複習。默認參數取自 open-spaced-repetition。
const W = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
  1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542];
const DECAY = -W[20];
const FACTOR = Math.pow(0.9, 1 / DECAY) - 1;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** 過了 t 天之後還記得的概率 */
export const recall = (t, S) => S > 0 ? Math.pow(1 + FACTOR * t / S, DECAY) : 0;

/** 想把記住的概率保持在 keep，下次應隔幾天 */
export const interval = (S, keep = 0.9) =>
  clamp(Math.round(S / FACTOR * (Math.pow(keep, 1 / DECAY) - 1)), 1, 3650);

const firstD = g => W[4] - Math.exp(W[5] * (g - 1)) + 1;

/** g：1 忘了 2 吃力 3 記得 4 輕鬆；t：距上次複習的天數。S 為 0 表示第一次見。 */
export function next(S, D, g, t) {
  if (!S) return { S: Math.max(W[g - 1], 0.1), D: clamp(firstD(g), 1, 10) };
  const moved = D - W[6] * (g - 3) * (10 - D) / 9;
  const nD = clamp(W[7] * firstD(4) + (1 - W[7]) * moved, 1, 10);
  let nS;
  if (t < 1) {
    let k = Math.exp(W[17] * (g - 3 + W[18])) * Math.pow(S, -W[19]);
    if (g >= 2) k = Math.max(1, k);
    nS = S * k;
  } else {
    const r = recall(t, S);
    nS = g === 1
      ? Math.min(W[11] * Math.pow(D, -W[12]) * (Math.pow(S + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r)),
          S / Math.exp(W[17] * W[18]))
      : S * (1 + Math.exp(W[8]) * (11 - D) * Math.pow(S, -W[9]) * (Math.exp(W[10] * (1 - r)) - 1)
          * (g === 2 ? W[15] : 1) * (g === 4 ? W[16] : 1));
  }
  return { S: clamp(nS, 0.001, 36500), D: nD };
}
