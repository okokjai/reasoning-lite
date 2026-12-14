import { domainPrior } from "./cli_ledger.ts";
// cli_ideas_quality.ts — 想法品質與驗證前置：品質/缺口/下一步/功效/篩選/預算/診斷/深度測試/範本/回合/凍結。
// （自動由 lite.ts 機械式拆出；行為不變。架構說明見 ARCHITECTURE.md）
import { join } from "path";
import { steer } from "./ideas_tools.ts";
import { IDEA_FORMS, arg, die, ev, ideasHash, load, need, save, vset } from "./cli_core.ts";
import type { Idea } from "./cli_core.ts";

function qnorm(p: number): number {
  const a = [
      -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1,
      2.506628277459239,
    ],
    b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1],
    c = [
      -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968,
      2.938163982698783,
    ],
    d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p > 1 - pl) return -qnorm(1 - p);
  const q = p - 0.5,
    r = q * q;
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}
const mdeRho = (n: number, h: number, alpha: number) =>
  (qnorm(1 - alpha / 2) + qnorm(0.8)) / Math.sqrt(Math.max(1, n / h));
const bigr = (t: string) => {
  const u = t.replace(/\s+/g, "");
  const r = new Set<string>();
  for (let k = 0; k < u.length - 1; k++) r.add(u.slice(k, k + 2));
  return r;
};
const jacc = (a: string, b: string) => {
  const A = bigr(a),
    B = bigr(b);
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return n / Math.max(1, A.size + B.size - n);
};
export function depthOf(i: Idea): { score: number; miss: string[] } {
  const miss: string[] = [];
  const arrows = ((i.mechanism ?? "").match(/→|->/g) ?? []).length;
  const nodes = (i.mechanism ?? "")
    .split(/→|->/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (!(arrows >= 3 && new Set(nodes).size === nodes.length)) miss.push("機制鏈需 >=3 個箭頭且節點不重複");
  if (!/[<>=≤≥≈]|\d|以上|以下|至少|至多|高於|低於|超過|不足|每當|當/.test(i.condition ?? ""))
    miss.push("條件需可量測（數字、比較或明確事件）");
  const cv = vset(i.countervar),
    v = vset(i.vars);
  if (!(cv.size > 0 && [...cv].some((x) => !v.has(x))))
    miss.push("反例需用另一個變數（--counter-var，且不在 --vars 內）");
  const iv = vset(i.implvar);
  if (!(iv.size > 0 && [...iv].every((x) => !v.has(x)))) miss.push("推論需用不同於主變數的變數（--impl-var）");
  if (
    !(
      (i.rival ?? "").length >= 10 &&
      jacc(i.rival ?? "", i.mechanism ?? "") < 0.5 &&
      vset(i.rivalvar).size > 0 &&
      [...vset(i.rivalvar)].every((x) => !v.has(x))
    )
  )
    miss.push("需提出競爭解釋 --rival（>=10 字、不同於機制）並以 --rival-var 指定可量測的混淆變數（不在 --vars 內）");
  return { score: 5 - miss.length, miss };
}
function qualityOf(s: any, cur: number) {
  const xs: Idea[] = (s.ideas ?? []).filter((x: Idea) => (x.round ?? 0) === cur);
  const per = xs.map((i) => ({ id: i.id, ...depthOf(i) }));
  const mean = per.length ? per.reduce((a, b) => a + b.score, 0) / per.length : 0;
  const forms: Record<string, number> = {};
  for (const i of xs) forms[i.form ?? "(未標)"] = (forms[i.form ?? "(未標)"] ?? 0) + 1;
  const nf = Object.keys(forms).filter((k) => k !== "(未標)").length;
  const mxs = Math.max(0, ...Object.values(forms)) / Math.max(1, xs.length);
  const used = new Set<string>();
  for (const i of xs) for (const x of [...vset(i.vars), ...vset(i.implvar), ...vset(i.countervar)]) used.add(x);
  const inv: Set<string> = new Set(s.inventory ?? []);
  const cov = inv.size ? [...inv].filter((x) => used.has(x)).length / inv.size : null;
  const red: string[] = [];
  for (let a = 0; a < xs.length; a++)
    for (let b = a + 1; b < xs.length; b++)
      if (
        jacc(xs[a].reason, xs[b].reason) > 0.6 ||
        (vset(xs[a].vars).size > 0 &&
          [...vset(xs[a].vars)].every((x) => vset(xs[b].vars).has(x)) &&
          xs[a].form === xs[b].form)
      )
        red.push(`${xs[a].id}~${xs[b].id}`);
  const fails: string[] = [];
  if (mean < 4) fails.push(`平均深度 ${mean.toFixed(2)} < 4`);
  for (const p of per) if (p.score < 3) fails.push(`${p.id} 深度 ${p.score} < 3：${p.miss.join("；")}`);
  if (nf < 4) fails.push(`形式只有 ${nf} 種，需 >= 4（${IDEA_FORMS.join("/")}）`);
  if (mxs > 0.5) fails.push(`單一形式占比 ${(mxs * 100).toFixed(0)}% > 50%`);
  if (cov !== null && cov < 0.5) fails.push(`資料盤點覆蓋率 ${(cov * 100).toFixed(0)}% < 50%`);
  if (red.length) fails.push(`冗餘想法對：${red.join(",")}（判準：理由文字相似度 >0.6，或同變數同形式。處理：改寫理由使其反映各自不同的機制，或合併成一個想法）`);
  for (const i of xs)
    if (i.implvar && !["higher", "lower"].includes(i.impldir ?? ""))
      fails.push(`${i.id} 推論變數 ${i.implvar} 未宣告方向 --impl-dir higher|lower（規則成立時它應較高或較低；不宣告會被當成同向而誤判）`);
  const dt = xs.filter((i) => i.deeptest);
  return {
    deep_tested: dt.length,
    deep_confirmed: dt.filter((i) => i.deeptest!.impl && i.deeptest!.rival).map((i) => i.id),
    n: xs.length,
    depth_mean: Number(mean.toFixed(2)),
    per_idea: per,
    forms,
    forms_distinct: nf,
    max_form_share: Number(mxs.toFixed(2)),
    inventory_coverage: cov === null ? null : Number(cov.toFixed(2)),
    unused_inventory: inv.size ? [...inv].filter((x) => !used.has(x)) : [],
    redundant_pairs: red,
    fails,
  };
}
export function cmdIdeaDeepTest() {
  const s: any = load();
  const id = need("id");
  const x = (s.ideas ?? []).find((q: Idea) => q.id === id);
  if (!x) die("E106", "unknown idea id");
  const im = need("impl"),
    rv = need("rival");
  if (!["0", "1"].includes(im) || !["0", "1"].includes(rv))
    die(
      "E103",
      "--impl and --rival must be 0 or 1 (1 = held in the data: the implication held; the effect survives stratifying by the rival variable)",
    );
  x.deeptest = { impl: im === "1", rival: rv === "1", ts: new Date().toISOString() };
  ev(s, "idea-deeptest", { id, impl: im, rival: rv });
  save(s);
  console.log(
    `idea ${id} deep test: implication ${im === "1" ? "held" : "NOT held"}, rival ${rv === "1" ? "ruled out (effect survives stratifying)" : "NOT ruled out"} → ${im === "1" && rv === "1" ? "深度確認" : "效果即使成立，機制敘述未獲資料支持"}`,
  );
}
export function cmdIdeasTemplate() {
  console.log(
    JSON.stringify(
      [
        {
          family: "互動參與",
          form: "threshold",
          vars: "sessions_7d",
          rule: "sessions_7d<=3",
          sign: 1,
          reason: "近7日使用次數少的人較易流失",
          mechanism: "使用少→習慣未形成→價值感低→取消訂閱",
          condition: "近7日使用次數不超過3次",
          counter: "使用少但功能用得多者不成立",
          countervar: "features_used",
          implication: "這群人開信率也偏低",
          implvar: "emails_opened_30d",
          impldir: "lower",
          rival: "客群本來就不同造成的假相關",
          rivalvar: "plan",
          expect: "規則成立者目標均值差至少0.03且方向與機制一致",
          verify: "前半篩選、後半確認，排列檢定與安慰劑校準",
          effect: 0.06,
        },
      ],
      null,
      2,
    ),
  );
}
export function cmdIdeasQuality() {
  const s: any = load();
  const q = qualityOf(s, s.round ?? 0);
  console.log(JSON.stringify({ ...q, pass: q.fails.length === 0 }));
}
export function cmdIdeasGap() {
  const s: any = load();
  const q = qualityOf(s, s.round ?? 0);
  console.log(
    JSON.stringify({
      unused_inventory: q.unused_inventory,
      coverage: q.inventory_coverage,
      forms_unused: IDEA_FORMS.filter((f) => !(f in q.forms)),
      hint: "下一批想法優先使用未用變數與未用形式",
    }),
  );
}
export function cmdIdeasNext() {
  const s: any = load();
  const xs: Idea[] = (s.ideas ?? []).filter((x: Idea) => (x.round ?? 0) === (s.round ?? 0));
  const fam = new Set(xs.map((x) => x.family).filter(Boolean));
  const prior = arg("domain") ? { prior: domainPrior(arg("domain")!), prior_note: "形式先驗只用來排優先順序與名額，不降低任何檢定門檻" } : {};
  const o = (stage: string, action: string, command: string) =>
    console.log(JSON.stringify({ card: `## 結論卡\n- 方向：目前在「${stage}」階段（第 ${s.round ?? 0} 輪）\n- 現在做什麼：${action}\n- 指令：${command}\n- 限制：只告訴你下一步，不判斷想法好壞`, round: s.round ?? 0, stage, action, command, ...prior }));
  if (!xs.length)
    return o(
      "廣",
      "先列出想法：至少 8 個、跨 6 個以上不同家族（可先 --create 看算子；有帳本時先 --ideas-steer 看各形式名額建議、--confidence 寫下信心）",
      "--idea --source llm --family <家族> --reason <理由> --expect <預期> --verify <驗證>",
    );
  if (!s.ideasFrozen) {
    const deep = xs.filter((x) => !(x.mechanism && x.condition && x.counter && x.implication)).map((x) => x.id);
    if (fam.size < 6) return o("廣", `家族只有 ${fam.size} 個，補到 >= 6 個不同家族`, "--idea ... --family <新家族>");
    if (deep.length)
      return o(
        "深",
        `補機制鏈／條件／反例／推論：${deep.join(",")}`,
        "--idea-rm 後以 --mechanism 'A→B→C' --condition --counter --implication 重記",
      );
    {
      const q = qualityOf(s, s.round ?? 0);
      if (q.fails.length)
        return o(
          "深",
          `品質閘門未過：${q.fails.slice(0, 3).join(" | ")}`,
          "--ideas-quality 看明細；--ideas-gap 看未用變數與形式",
        );
    }
    return o(
      "凍結",
      "全部想法已有深度欄位；先凍結（可加 --power-gate --quality）",
      "--ideas-freeze --min-families 6 --deep --strict --quality",
    );
  }
  const unv = xs.filter((x) => !x.status);
  if (unv.length)
    return o(
      "驗證",
      `匯出想法交外部檢定：${unv.length} 個未驗證`,
      "--ideas-export … 然後 --ideas-results-from <results.json>",
    );
  const nd = xs.filter((x) => x.status !== "confirmed" && !x.diag).map((x) => x.id);
  if (nd.length)
    return o(
      "分析",
      `未確認想法需診斷：${nd.join(",")}`,
      "--idea-diagnose --id <id> --auto --rho --half1 --half2 --sign --next <下一步>",
    );
  const sc = (s.ideas ?? []).filter((x: Idea) => x.screen?.pass).length;
  if (!sc)
    return o(
      "回饋",
      "沒有想法通過獨立篩選：開新回合產生有父想法的子想法，並先用獨立樣本篩選",
      "--ideas-round，再 --idea --parent <id> …，篩選用 --idea-screen",
    );
  if (!s.calib) return o("驗證", "有想法通過篩選；確認前先做 p 值校準", "--ideas-calib --file placebo.json");
  return o("確認", `${sc} 個通過篩選想法可進確認階段（最多 3 個）`, "--ideas-budget --stage confirm");
}
export function cmdIdeasPower() {
  const n = Number(need("n")),
    h = Number(need("h")),
    al = Number(arg("alpha") ?? 0.05);
  console.log(
    JSON.stringify({
      n,
      horizon: h,
      n_eff: Math.round(n / h),
      alpha: al,
      min_detectable_abs_rho_80pct_power: Number(mdeRho(n, h, al).toFixed(3)),
      note: "n_eff=n/H（H 日前瞻逐日重疊）；預期效果小於此值的想法不可檢定：先增加樣本（跨資產／面板）或不要消耗校正預算",
    }),
  );
}
export function cmdIdeaScreen() {
  const s: any = load();
  const id = need("id");
  const x = (s.ideas ?? []).find((q: Idea) => q.id === id);
  if (!x) die("E106", "unknown idea id");
  const rho = Number(need("rho")),
    h1 = Number(need("half1")),
    h2 = Number(need("half2")),
    sg = Number(need("sign"));
  if (![rho, h1, h2, sg].every(Number.isFinite)) die("E103", "numeric --rho --half1 --half2 --sign required");
  const pass =
    Math.abs(rho) >= 0.03 &&
    Math.sign(rho) === Math.sign(sg) &&
    Math.sign(h1) === Math.sign(sg) &&
    Math.sign(h2) === Math.sign(sg);
  x.screen = { pass, rho };
  ev(s, "idea-screen", { id, pass });
  save(s);
  console.log(`idea ${id} screen: ${pass ? "PASS (eligible for confirm budget)" : "fail (no confirm budget)"}`);
}
export function cmdIdeasBudget() {
  const s: any = load();
  const n = (s.ideas ?? []).length;
  const hz = Number(arg("horizons") ?? 1);
  const stage = arg("stage");
  const pass = (s.ideas ?? []).filter((x: Idea) => x.screen?.pass).length;
  if (stage === "confirm") {
    if (pass === 0) die("E115", "no idea passed screening: nothing may consume confirm budget");
    const mc = Number(arg("max-confirm") ?? 3);
    if (pass > mc)
      die(
        "E115",
        `${pass} screened ideas > ${mc}: pick at most ${mc} for the confirm stage (or raise --max-confirm with a stated reason; alpha shrinks accordingly)`,
      );
    const t = pass * hz;
    const al = 0.05 / t;
    if (!s.calib)
      die(
        "E116",
        "confirm stage requires placebo calibration (--ideas-calib): raw p-values are not trusted until calibrated",
      );
    if (s.calib.n < 1 / al)
      die("E116", `alpha ${al.toPrecision(2)} needs >= ${Math.ceil(1 / al)} placebo p-values, have ${s.calib.n}`);
    console.log(
      JSON.stringify({
        stage: "confirm",
        screened_pass: pass,
        cumulative_tests: t,
        alpha_per_test: Number((0.05 / t).toPrecision(3)),
        note: "兩階段：篩選階段（不耗預算、可用歷史資料）→ 確認階段（只給通過篩選的 ≤3 個想法，用未用過的資料）",
      }),
    );
    return;
  }
  const tests = n * hz;
  console.log(
    JSON.stringify({
      rounds: (s.round ?? 0) + 1,
      ideas_ever_recorded: n,
      horizons_per_idea: hz,
      cumulative_tests: tests,
      alpha_per_test: Number((0.05 / Math.max(1, tests)).toPrecision(3)),
      note: "累計想法數不因換回合歸零：多回合試錯必須共用同一個校正預算，否則等於換個名字重抽彩券",
    }),
  );
}
export function cmdIdeaDiagnose() {
  const s: any = load();
  if (!s.ideasFrozen) die("E105", "diagnose only after freeze and validation");
  const id = need("id");
  const x = (s.ideas ?? []).find((q: Idea) => q.id === id);
  if (!x) die("E106", "unknown idea id");
  if (!x.status || x.status === "confirmed")
    die("E113", "diagnose needs a validated, not-confirmed idea (refuted or inconclusive)");
  let cause = arg("cause");
  if (process.argv.includes("--auto")) {
    const rho = Number(need("rho")),
      h1 = Number(need("half1")),
      h2 = Number(need("half2")),
      sg = Number(need("sign"));
    if (![rho, h1, h2, sg].every(Number.isFinite)) die("E103", "--auto needs numeric --rho --half1 --half2 --sign");
    cause =
      Math.abs(rho) < 0.03
        ? "weak"
        : Math.sign(rho) !== Math.sign(sg)
          ? "wrong_sign"
          : Math.sign(h1) !== Math.sign(h2)
            ? "unstable"
            : "low_power";
  }
  if (cause === undefined) die("E103", "--cause required (or --auto with --rho --half1 --half2 --sign)");
  if (!["weak", "wrong_sign", "low_power", "unstable", "data_gap"].includes(cause))
    die("E103", "--cause must be weak | wrong_sign | low_power | unstable | data_gap");
  const nx = need("next");
  if (nx.trim().length < 8) die("E103", "--next needs >= 8 chars: what the next-round idea changes and why");
  x.diag = { cause, next: nx, ts: new Date().toISOString() };
  ev(s, "idea-diagnose", { id, cause });
  save(s);
  console.log(`idea ${id} diagnosed: ${cause}`);
}
export function cmdIdeasRound() {
  const s: any = load();
  if (!s.ideasFrozen) die("E105", "freeze and validate before starting a new round");
  const dg = (s.ideas ?? []).filter((x: Idea) => x.diag);
  if (!dg.length) die("E113", "no diagnosed idea; run --idea-diagnose on at least one failed idea");
  s.rounds ??= [];
  s.rounds.push({ round: s.round ?? 0, hash: s.ideasFrozen.hash, n: s.ideasFrozen.n, ts: new Date().toISOString() });
  s.round = (s.round ?? 0) + 1;
  delete s.ideasFrozen;
  ev(s, "ideas-round", { round: s.round });
  save(s);
  console.log(
    `round ${s.round} started; ${dg.length} diagnosed parents; new ideas need --parent and should deepen (--mechanism --condition --counter)`,
  );
}
export function cmdIdeasFreeze() {
  const s: any = load();
  if (s.ideasFrozen) die("E101", "ideas already frozen");
  const n = (s.ideas ?? []).length;
  const mf = arg("min-families");
  if (mf !== undefined) {
    const fc: Record<string, number> = {};
    for (const i of s.ideas ?? []) fc[i.family ?? "(未標家族)"] = (fc[i.family ?? "(未標家族)"] ?? 0) + 1;
    const k = Object.keys(fc).filter((x) => x !== "(未標家族)").length;
    const mx = Math.max(0, ...Object.values(fc));
    if (k < Number(mf))
      die(
        "E109",
        `only ${k} distinct families, need >= ${mf} (counts: ${JSON.stringify(fc)}); add ideas from missing families (--idea --family <name>)`,
      );
    if (n > 0 && mx / n > 0.4)
      die("E109", `one family holds ${Math.round((100 * mx) / n)}% of ideas (max 40%): ${JSON.stringify(fc)}`);
  }
  const cr = s.round ?? 0;
  const last = (s.rounds ?? [])[(s.rounds ?? []).length - 1];
  if (last && ideasHash((s.ideas ?? []).filter((x: Idea) => (x.round ?? 0) < cr)) !== last.hash)
    die("E111", "ideas from earlier rounds were changed since the round was archived");
  if (process.argv.includes("--deep")) {
    const bad = (s.ideas ?? [])
      .filter(
        (x: Idea) =>
          (x.round ?? 0) === cr &&
          !(x.mechanism && x.condition && x.counter && (!process.argv.includes("--strict") || x.implication)),
      )
      .map((x: Idea) => x.id);
    if (bad.length) die("E112", `deep gate: ideas missing --mechanism/--condition/--counter: ${bad.join(",")}`);
  }
  if (process.argv.includes("--quality")) {
    const q = qualityOf(s, cr);
    if (q.fails.length) die("E117", `quality gate: ${q.fails.join(" | ")}`);
  }
  if (process.argv.includes("--power-gate")) {
    const N = Number(need("power-n")),
      Hh = Number(need("h")),
      al = Number(arg("alpha") ?? 0.05);
    const bad = (s.ideas ?? [])
      .filter((x: Idea) => (x.round ?? 0) === cr)
      .filter((x: Idea) => x.effect === undefined || x.effect < mdeRho(x.nsub ?? N, Hh, al))
      .map((x: Idea) => `${x.id}(effect ${x.effect ?? "?"} < MDE ${mdeRho(x.nsub ?? N, Hh, al).toFixed(3)})`);
    if (bad.length)
      die(
        "E114",
        `power gate: untestable at n=${N}, H=${Hh}, alpha=${al}: ${bad.join("; ")}. Raise n (panel/cross-asset), shrink alpha burden, or mark idea as untestable instead of spending budget`,
      );
  }
  s.ideasFrozen = { hash: ideasHash(s.ideas ?? []), ts: new Date().toISOString(), n };
  ev(s, "ideas-freeze", { n });
  save(s);
  console.log(`ideas frozen: ${n} ideas, hash ${s.ideasFrozen.hash}; from now on validation only`);
}