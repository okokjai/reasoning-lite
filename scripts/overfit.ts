// 策略層過擬合檢驗（依 Bailey & López de Prado 的公式自行實作，零依賴）。
//   deflatedSharpe：試了 N 個策略後，挑出最好那個的夏普值是否還顯著（Deflated Sharpe Ratio）
//   pbo：CSCV 組合式對稱交叉驗證，估計「樣本內最佳在樣本外墊底」的機率（Probability of Backtest Overfitting）
//   minTrackRecord：夏普值要被認為 > 基準所需的最短觀察長度
// 夏普值一律為「每期」（未年化）。

const EULER = 0.5772156649015329;

/** 標準常態 CDF（Abramowitz-Stegun 7.1.26 的 erf，誤差 < 1.5e-7）。 */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp((-x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}
/** 標準常態分位數（Acklam，相對誤差 ~1e-9）。 */
export function normInv(p: number): number {
  if (p <= 0 || p >= 1) throw new Error("normInv: p must be in (0,1)");
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) return -normInv(1 - p);
  const q = p - 0.5,
    r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

export function moments(x: number[]) {
  const T = x.length;
  const m = x.reduce((a, b) => a + b, 0) / T;
  let s2 = 0, s3 = 0, s4 = 0;
  for (const v of x) {
    const d = v - m;
    s2 += d * d;
    s3 += d ** 3;
    s4 += d ** 4;
  }
  s2 /= T; s3 /= T; s4 /= T;
  const sd = Math.sqrt(s2);
  return { T, mean: m, sd, skew: sd > 0 ? s3 / sd ** 3 : 0, kurt: sd > 0 ? s4 / s2 ** 2 : 3 };
}
export const sharpe = (x: number[]) => {
  const { mean, sd } = moments(x);
  return sd > 0 ? mean / sd : 0;
};

/** Probabilistic Sharpe Ratio：真實夏普 > srStar 的機率（考慮偏態與峰度）。 */
export function psr(sr: number, T: number, skew: number, kurt: number, srStar = 0): number {
  const den = Math.sqrt(Math.max(1e-12, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  return normCdf(((sr - srStar) * Math.sqrt(T - 1)) / den);
}
/** 試了 N 次且各策略夏普變異為 srVar 時，純靠運氣預期的最大夏普 SR0。 */
export function expectedMaxSharpe(N: number, srVar: number): number {
  if (N <= 1) return 0;
  return Math.sqrt(srVar) * ((1 - EULER) * normInv(1 - 1 / N) + EULER * normInv(1 - 1 / (N * Math.E)));
}
/** Deflated Sharpe Ratio：以 SR0 為基準的 PSR。>0.95 才算在 N 次嘗試後仍顯著。 */
export function deflatedSharpe(returns: number[], N: number, srVar?: number) {
  const m = moments(returns);
  const sr = m.sd > 0 ? m.mean / m.sd : 0;
  const v = srVar ?? 1 / (m.T - 1); // iid 常態下夏普的抽樣變異近似值
  const sr0 = expectedMaxSharpe(N, v);
  return { sr, T: m.T, skew: m.skew, kurt: m.kurt, trials: N, sr_var: v, sr0, psr_vs_0: psr(sr, m.T, m.skew, m.kurt, 0), dsr: psr(sr, m.T, m.skew, m.kurt, sr0) };
}
/** 夏普值要顯著高於 srStar（信心 1-alpha）所需最短期數。 */
export function minTrackRecord(sr: number, skew: number, kurt: number, srStar = 0, alpha = 0.05): number {
  if (sr <= srStar) return Infinity;
  const z = normInv(1 - alpha);
  return 1 + (1 - skew * sr + ((kurt - 1) / 4) * sr * sr) * (z / (sr - srStar)) ** 2;
}

/** CSCV：M 為 T×N（每欄一個策略的每期報酬）。slices 為偶數；每種「一半當訓練、另一半當測試」都算。 */
export function pbo(M: number[][], slices = 12) {
  const T = M.length, N = M[0].length;
  if (slices % 2 || slices < 4) throw new Error("slices must be even and >= 4");
  if (N < 2) throw new Error("need >= 2 strategies");
  const len = Math.floor(T / slices);
  if (len < 2) throw new Error("too few rows for slices");
  const srOf = (idx: number[], j: number) => {
    const x: number[] = [];
    for (const s of idx) for (let t = s * len; t < (s + 1) * len; t++) x.push(M[t][j]);
    return sharpe(x);
  };
  const all = Array.from({ length: slices }, (_, i) => i);
  const combos: number[][] = [];
  const rec = (start: number, cur: number[]) => {
    if (cur.length === slices / 2) return void combos.push(cur.slice());
    for (let i = start; i < slices; i++) { cur.push(i); rec(i + 1, cur); cur.pop(); }
  };
  rec(0, []);
  let below = 0, isSum = 0, oosSum = 0;
  const lambdas: number[] = [];
  for (const J of combos) {
    const Jc = all.filter((i) => !J.includes(i));
    let best = 0, bs = -Infinity;
    const isSr: number[] = [], oosSr: number[] = [];
    for (let j = 0; j < N; j++) { isSr.push(srOf(J, j)); oosSr.push(srOf(Jc, j)); if (isSr[j] > bs) { bs = isSr[j]; best = j; } }
    const rank = oosSr.filter((v) => v <= oosSr[best]).length; // 1..N
    const w = rank / (N + 1);
    const lam = Math.log(w / (1 - w));
    lambdas.push(lam);
    if (lam <= 0) below++;
    isSum += isSr[best]; oosSum += oosSr[best];
  }
  return { pbo: below / combos.length, combos: combos.length, strategies: N, rows: len * slices, mean_is_sr: isSum / combos.length, mean_oos_sr: oosSum / combos.length };
}
