// 結果學習層：帳本、校準、分配建議。
// ---- 結果學習層：帳本、校準、分配建議 ----
export interface LedgerEntry {
  domain: string;
  id: string;
  key: string;
  family?: string;
  form?: string;
  confidence?: number;
  effect?: number;
  screen: boolean;
  outcome: 0 | 1;
  status: string;
  ts: string;
}
const betaMean = (k: number, n: number, a = 1, b = 1) => (k + a) / (n + a + b);
function groupBy(es: LedgerEntry[], f: (e: LedgerEntry) => string) {
  const m: Record<string, { n: number; k: number }> = {};
  for (const e of es) {
    const g = f(e);
    m[g] ??= { n: 0, k: 0 };
    m[g].n++;
    m[g].k += e.outcome;
  }
  return m;
}
export function ledgerReport(es: LedgerEntry[]) {
  const rate = (m: Record<string, { n: number; k: number }>) =>
    Object.fromEntries(
      Object.entries(m).map(([g, v]) => [
        g,
        { n: v.n, confirmed: v.k, rate: +(v.k / v.n).toFixed(3), posterior: +betaMean(v.k, v.n).toFixed(3) },
      ]),
    );
  const withC = es.filter((e) => e.confidence !== undefined);
  const brier = withC.length ? withC.reduce((a, e) => a + (e.confidence! - e.outcome) ** 2, 0) / withC.length : null;
  const base = es.length ? es.reduce((a, e) => a + e.outcome, 0) / es.length : 0;
  const brierBase = withC.length ? withC.reduce((a, e) => a + (base - e.outcome) ** 2, 0) / withC.length : null;
  const bins = [0, 0.2, 0.4, 0.6, 0.8, 1.0001];
  const rel = bins
    .slice(0, -1)
    .map((lo, i) => {
      const xs = withC.filter((e) => e.confidence! >= lo && e.confidence! < bins[i + 1]);
      return {
        bin: `${lo}-${Math.min(1, bins[i + 1]).toFixed(1)}`,
        n: xs.length,
        mean_conf: xs.length ? +(xs.reduce((a, e) => a + e.confidence!, 0) / xs.length).toFixed(3) : null,
        observed: xs.length ? +(xs.reduce((a, e) => a + e.outcome, 0) / xs.length).toFixed(3) : null,
      };
    })
    .filter((b) => b.n > 0);
  const meanConf = withC.length ? withC.reduce((a, e) => a + e.confidence!, 0) / withC.length : null;
  return {
    total: es.length,
    confirmed: es.reduce((a, e) => a + e.outcome, 0),
    by_domain: rate(groupBy(es, (e) => e.domain)),
    by_form: rate(groupBy(es, (e) => e.form ?? "(未標)")),
    by_family: rate(groupBy(es, (e) => e.family ?? "(未標)")),
    screen_pass_then_confirm: (() => {
      const sp = es.filter((e) => e.screen);
      return { screen_pass: sp.length, confirmed: sp.reduce((a, e) => a + e.outcome, 0) };
    })(),
    confidence_n: withC.length,
    brier: brier === null ? null : +brier.toFixed(4),
    brier_constant_base_rate: brierBase === null ? null : +brierBase.toFixed(4),
    mean_confidence: meanConf === null ? null : +meanConf.toFixed(3),
    observed_rate_of_rated: withC.length ? +(withC.reduce((a, e) => a + e.outcome, 0) / withC.length).toFixed(3) : null,
    reliability: rel,
    calibration_verdict:
      brier === null
        ? "無信心資料"
        : brier < (brierBase as number) - 0.005
          ? "信心有資訊量（優於常數基準）"
          : "信心沒有優於常數基準：請改用校準後信心（--confidence-adjust）",
  };
}
export function calibrateConf(es: LedgerEntry[], p: number) {
  const withC = es.filter((e) => e.confidence !== undefined);
  if (withC.length < 20) return { calibrated: null, note: `帳本只有 ${withC.length} 筆含信心的紀錄（需 >= 20）` };
  const near = withC.filter((e) => Math.abs(e.confidence! - p) <= 0.15);
  const pool = near.length >= 10 ? near : withC;
  const k = pool.reduce((a, e) => a + e.outcome, 0);
  return {
    calibrated: +betaMean(k, pool.length).toFixed(3),
    basis_n: pool.length,
    basis: near.length >= 10 ? `信心在 ${p}±0.15 的紀錄` : "全部紀錄（鄰近樣本不足）",
  };
}
export function steer(es: LedgerEntry[], slots: number, allForms: string[], domain?: string) {
  const pooled = groupBy(es, (e) => e.form ?? "(未標)");
  const dom = domain
    ? groupBy(
        es.filter((e) => e.domain === domain),
        (e) => e.form ?? "(未標)",
      )
    : {};
  const total = Math.max(2, es.length);
  const rows = allForms
    .map((f) => {
      const v = pooled[f] ?? { n: 0, k: 0 };
      const d = dom[f] ?? { n: 0, k: 0 };
      const useD = d.n >= 5;
      const n = useD ? d.n : v.n,
        k = useD ? d.k : v.k;
      const mean = betaMean(k, n);
      const bonus = Math.sqrt((2 * Math.log(total)) / (n + 1)) * 0.5;
      return {
        form: f,
        n,
        confirmed: k,
        basis: useD ? "本領域" : "全域（含其他領域，有異質性風險）",
        posterior: +mean.toFixed(3),
        ucb: +(mean + bonus).toFixed(3),
      };
    })
    .sort((a, b) => b.ucb - a.ucb);
  const alloc: Record<string, number> = {};
  const explore = rows
    .filter((r) => r.n === 0)
    .map((r) => r.form)
    .slice(0, slots);
  for (const f of explore) alloc[f] = 1;
  let left = slots - explore.length;
  const wsum = rows.reduce((a, r) => a + r.ucb, 0);
  for (const r of rows) {
    if (left <= 0) break;
    const q = Math.max(0, Math.round((r.ucb / wsum) * (slots - explore.length)));
    const take = Math.min(left, q);
    alloc[r.form] = (alloc[r.form] ?? 0) + take;
    left -= take;
  }
  let i = 0;
  while (left > 0) {
    const f = rows[i % rows.length].form;
    alloc[f] = (alloc[f] ?? 0) + 1;
    left--;
    i++;
  }
  return {
    slots,
    table: rows,
    allocation: Object.fromEntries(Object.entries(alloc).filter(([, v]) => v > 0)),
    note: "UCB1：後驗均值＋探索加成；沒試過的形式至少給 1 個名額（探索）；樣本小時只是建議，不是定論",
  };
}

