// cli_explain.ts — --discover-explain：資料驅動探索找到的獨立規則「只有統計證據、沒有機制」。
// 本指令（1）對每條 independent_cond 規則做描述性混淆檢查（按其他變數分層後效果是否仍在）、
// （2）列出與規則最相關的其他變數（供 LLM 寫「推論」）、（3）要求 LLM 補機制/反例/推論/競爭解釋，
// 用與想法迴圈相同的深度規則驗證，並以資料機械判定「推論成立／競爭解釋排除」。
// 這不是新的確認（同一份資料不能再確認），而是把「統計關聯」升級成「有機制、可被反駁的說法」並標記未獲支持者。
import { readFileSync, writeFileSync, existsSync } from "fs";
import { parseCsv, compile } from "./data.ts";
import { arg, die, need } from "./cli_core.ts";
import { depthOf } from "./cli_ideas_quality.ts";

type Row = Record<string, any>;
const isNum = (rows: Row[], c: string) => rows.every((r) => typeof r[c] === "number");
function varsOf(rule: string, cols: string[]): string[] {
  return cols.filter((c) => new RegExp(`(^|[^A-Za-z0-9_])${c}([^A-Za-z0-9_]|$)`).test(rule));
}
/** 分層：數值變數取三分位，類別變數取各水準；回傳每列所屬層編號。 */
function strataOf(rows: Row[], c: string): number[] {
  if (isNum(rows, c)) {
    const v = rows.map((r) => r[c] as number).sort((a, b) => a - b);
    const uniq = new Set(v).size;
    if (uniq <= 6) return rows.map((r) => [...new Set(v)].sort((a, b) => a - b).indexOf(r[c]));
    const q1 = v[Math.floor(v.length / 3)],
      q2 = v[Math.floor((2 * v.length) / 3)];
    return rows.map((r) => (r[c] <= q1 ? 0 : r[c] <= q2 ? 1 : 2));
  }
  const lv = [...new Set(rows.map((r) => String(r[c])))];
  return rows.map((r) => lv.indexOf(String(r[c])));
}
/** 分層後加權平均差（MH 式權重 n1*n0/n；層內任一側 <10 跳過）。 */
function stratEffect(mask: boolean[], y: number[], st: number[]): { eff: number; used: number } {
  const g = new Map<number, number[]>();
  st.forEach((k, i) => (g.get(k) ?? g.set(k, []).get(k)!).push(i));
  let num = 0,
    den = 0,
    used = 0;
  for (const ix of g.values()) {
    let n1 = 0,
      s1 = 0,
      n0 = 0,
      s0 = 0;
    for (const i of ix) mask[i] ? (n1++, (s1 += y[i])) : (n0++, (s0 += y[i]));
    if (n1 < 10 || n0 < 10) continue;
    const w = (n1 * n0) / (n1 + n0);
    num += w * (s1 / n1 - s0 / n0);
    den += w;
    used += n1 + n0;
  }
  return { eff: den > 0 ? num / den : NaN, used };
}
/** 規則成立組與不成立組在某數值變數上的標準化差（|d|）。類別變數用各水準比例差的最大值。 */
function assoc(mask: boolean[], rows: Row[], c: string): { d: number; dir: number } {
  if (isNum(rows, c)) {
    const a: number[] = [],
      b: number[] = [];
    rows.forEach((r, i) => (mask[i] ? a : b).push(r[c]));
    if (a.length < 10 || b.length < 10) return { d: 0, dir: 0 };
    const m = (x: number[]) => x.reduce((s, t) => s + t, 0) / x.length;
    const v = (x: number[]) => {
      const mu = m(x);
      return x.reduce((s, t) => s + (t - mu) ** 2, 0) / Math.max(1, x.length - 1);
    };
    const sp = Math.sqrt((v(a) + v(b)) / 2) || 1;
    const d = (m(a) - m(b)) / sp;
    return { d: Math.abs(d), dir: Math.sign(d) };
  }
  const lv = [...new Set(rows.map((r) => String(r[c])))];
  let best = 0;
  for (const l of lv) {
    let a1 = 0,
      a = 0,
      b1 = 0,
      b = 0;
    rows.forEach((r, i) => {
      const h = String(r[c]) === l;
      if (mask[i]) (a++, h && a1++);
      else (b++, h && b1++);
    });
    if (a && b) best = Math.max(best, Math.abs(a1 / a - b1 / b) / 0.5);
  }
  return { d: best, dir: 0 };
}

export function cmdDiscoverExplain() {
  const f = need("csv"),
    target = need("target");
  const outF = f + ".discover_out.json";
  if (!existsSync(outF)) die("E103", "no discover output for this csv; run --ideas-discover first");
  const saved = JSON.parse(readFileSync(outF, "utf8"));
  if (saved.target !== target) die("E103", "target differs from the discover run");
  const { cols, rows } = parseCsv(readFileSync(f, "utf8"));
  const y = rows.map((r) => Number(r[target]));
  const rules: any[] = saved.out.independent_cond ?? [];
  if (!rules.length) die("E103", "discover found no independent rules; nothing to explain");
  const keep = (arg("keep-frac") ?? "0.5") as string;
  const KEEP = Number(keep);
  const per = rules.map((r) => {
    const mask = rows.map(compile(r.rule, cols));
    const rv = varsOf(r.rule, cols).filter((c) => c !== target);
    const raw = stratEffect(mask, y, rows.map(() => 0)).eff;
    const others = cols.filter((c) => c !== target && !rv.includes(c));
    const conf = others.map((c) => {
      const e = stratEffect(mask, y, strataOf(rows, c)).eff;
      return { var: c, strat_eff: Number(e.toFixed(4)), keep: Number.isFinite(e) ? Number((e / raw).toFixed(2)) : null };
    });
    const absorbers = conf.filter((x) => x.keep !== null && x.keep < KEEP).map((x) => x.var);
    const cand = others
      .map((c) => ({ var: c, ...assoc(mask, rows, c) }))
      .sort((a, b) => b.d - a.d)
      .slice(0, 5)
      .map((x) => ({ var: x.var, assoc: Number(x.d.toFixed(2)), direction_when_rule_true: x.dir > 0 ? "higher" : x.dir < 0 ? "lower" : "differs" }));
    return {
      id: r.id,
      rule: r.rule,
      vars: rv,
      raw_effect: Number(raw.toFixed(4)),
      absorbed_by: absorbers,
      confounder_scan: conf,
      implication_candidates: cand,
    };
  });
  const impF = arg("import");
  if (!impF) {
    const tpl = per.map((p) => ({
      rule_id: p.id,
      mechanism: "（A→B→C→D：≥3 個箭頭、節點不重複；說明為何此規則會造成效果）",
      condition: "（可量測條件，含數字/比較）",
      countervar: "（另一個變數，不在規則變數內：若機制為真，此變數不同時效果應不同）",
      implvar: `（機制若為真必然連帶的另一變數；候選：${p.implication_candidates.map((c: any) => c.var).join("、")}）`,
      implication_dir: "higher|lower（規則成立時 implvar 應較高或較低；寫錯方向＝推論不成立）",
      rival: "（競爭解釋，≥10 字且不同於機制）",
      rivalvar: `（可量測的混淆變數；以資料檢查分層後效果是否仍在${p.absorbed_by.length ? `；注意：${p.absorbed_by.join("、")} 分層後效果已大幅減弱` : ""}）`,
    }));
    const wf = f + ".explain_template.json";
    writeFileSync(wf, JSON.stringify(tpl, null, 1));
    console.log(
      JSON.stringify(
        {
          card: `## 結論卡\n- 方向：${per.length} 條規則目前只有統計描述，還不能說有因果機制\n- 現在做什麼：為每條規則填好模板（機制、推論、競爭解釋、可量測的混淆變數），再用 --import 匯入\n- 限制：分層與關聯是同一份資料上的描述性檢查，不是新的確認`,
          status: "statistical_only",
          per_rule: per,
          template: wf,
          next: `為每條規則填好模板後：--discover-explain --csv ${f} --target ${target} --import <填好的json>`,
          warning:
            "分層與關聯是同一份資料上的描述性檢查，不是新的確認；它的作用是讓『沒有機制/被混淆變數吸收/推論方向寫錯』的說法被標出來。",
        },
        null,
        1,
      ),
    );
    return;
  }
  if (!existsSync(impF)) die("E103", "import file not found");
  let arr: any[];
  try {
    arr = JSON.parse(readFileSync(impF, "utf8"));
  } catch {
    die("E103", "檔案不是合法 JSON；請用 --ideas-template 的格式重寫，或檢查是否有多餘逗號／引號");
  }
  const res = per.map((p) => {
    const m = arr.find((x) => x.rule_id === p.id);
    if (!m) return { id: p.id, rule: p.rule, level: "statistical_only", reasons: ["未補機制"] };
    const idea: any = {
      mechanism: m.mechanism,
      condition: m.condition,
      countervar: m.countervar,
      implvar: m.implvar,
      rival: m.rival,
      rivalvar: m.rivalvar,
      vars: p.vars.join(","),
    };
    const dp = depthOf(idea);
    const reasons = [...dp.miss];
    const mask = rows.map(compile(p.rule, cols));
    // 推論檢查：implvar 必須存在，且方向與資料一致、關聯達 |d|≥0.2
    const iv = String(m.implvar ?? "").split(/[,，、]/)[0].trim();
    let implOk = false;
    if (!cols.includes(iv)) reasons.push(`implvar ${iv || "(空)"} 不在資料欄位`);
    else {
      const a = assoc(mask, rows, iv);
      const want = m.implication_dir === "higher" ? 1 : m.implication_dir === "lower" ? -1 : 0;
      if (!want) reasons.push("implication_dir 需為 higher 或 lower");
      else if (a.d < 0.2) reasons.push(`推論未獲資料支持：規則成立與否對 ${iv} 幾乎無差（|d|=${a.d.toFixed(2)}<0.2）`);
      else if (a.dir !== want) reasons.push(`推論方向寫反：資料中規則成立時 ${iv} 較${a.dir > 0 ? "高" : "低"}`);
      else implOk = true;
    }
    // 競爭解釋檢查：rivalvar 分層後效果保留比例
    const rvn = String(m.rivalvar ?? "").split(/[,，、]/)[0].trim();
    let rivOk = false;
    if (!cols.includes(rvn)) reasons.push(`rivalvar ${rvn || "(空)"} 不在資料欄位`);
    else {
      const c = p.confounder_scan.find((x) => x.var === rvn);
      if (!c || c.keep === null) reasons.push(`rivalvar ${rvn} 無法分層檢查`);
      else if (c.keep < KEEP) reasons.push(`競爭解釋未排除：以 ${rvn} 分層後效果只剩 ${(c.keep * 100).toFixed(0)}%`);
      else rivOk = true;
    }
    const level = dp.miss.length === 0 && implOk && rivOk ? "mechanism_supported" : dp.miss.length === 0 ? "mechanism_unsupported" : "statistical_only";
    return { id: p.id, rule: p.rule, level, depth: dp.score, impl_held: implOk, rival_ruled_out: rivOk, reasons };
  });
  console.log(
    JSON.stringify(
      {
        card: `## 結論卡\n- 方向：${res.filter((x) => x.level === "mechanism_supported").length} 條規則有機制支持、${res.filter((x) => x.level === "statistical_only").length} 條只有統計、${res.filter((x) => x.level === "mechanism_unsupported").length} 條機制不成立\n- 現在做什麼：有機制支持的才進決策，另兩類只當線索；因果要用新資料驗證\n- 限制：仍是同一份資料上的檢查`,
        per_rule: res,
        counts: {
          mechanism_supported: res.filter((x) => x.level === "mechanism_supported").length,
          mechanism_unsupported: res.filter((x) => x.level === "mechanism_unsupported").length,
          statistical_only: res.filter((x) => x.level === "statistical_only").length,
        },
        note: "mechanism_supported = 機制深度規則通過＋推論方向與資料一致＋競爭解釋被分層排除；仍是同一份資料上的檢查，因果需新資料。",
      },
      null,
      1,
    ),
  );
}
