// 共用型別。
export interface IdeaSpec {
  id: string;
  rule: string;
  sign: number;
  parent?: string;
  why?: string;
  implvar?: string;
  implsign?: number;
  rivalvar?: string;
}
export interface Opts {
  rows: Record<string, any>[];
  cols: string[];
  target: string;
  maxConfirm: number;
  seed: number;
  perms: number;
  placebos: number;
  screenBudget?: number;
  dedupe?: boolean;
  capTop?: number;
  ts?: { h: number; shifts?: number };
  /** 篩選半佔比（預設 0.5）。 */
  screenFrac?: number;
  /** 篩選/確認之間丟掉的列數（預設 0；時序建議 = h）。 */
  embargo?: number;
  /** 篩選是否要求篩選半前後兩段同號（預設 true）。 */
  screenHalves?: boolean;
  /** 確認後做前向條件選擇，輸出 independent_cond（預設關）。 */
  blockOverMax?: boolean;
  conditional?: boolean;
  expand?: { refine?: boolean; maxKids?: number };
}
/** 一次 runCsv 執行共用的上下文：S=篩選半、C=確認半（依列序切半）。 */
export interface Ctx {
  o: Opts;
  rnd: () => number;
  S: Record<string, any>[];
  C: Record<string, any>[];
  yS: number[];
  yC: number[];
  per: Record<string, any>; // 每個想法的逐項結果
  sgn: Record<string, number>; // 每個想法的有效方向（sign=0 時由篩選半決定）
  passed: string[]; // 通過篩選（並仍在候選池）的想法 id
}
