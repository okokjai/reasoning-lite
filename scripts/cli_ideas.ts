// cli_ideas.ts — 想法管理：--create/--idea/--idea-rm/--idea-result/--ideas/--ideas-results-from/--ideas-html/--inventory。
// （自動由 lite.ts 機械式拆出；行為不變。架構說明見 ARCHITECTURE.md）
import { readFileSync, writeFileSync, existsSync } from "fs";
import { arg, die, ev, ideaAuditFails, ideasHash, load, need, peekState, save, vset } from "./cli_core.ts";
import { parseCsv } from "./data.ts";
import type { Idea, IdeaTest } from "./cli_core.ts";

const IDEA_EXAMPLE = `例：--idea --source data-obs --reason "30 日動量與 7 日報酬在發現窗同號" --expect "確認窗口相關大於 0.05" --verify "確認窗口 Spearman；OOS 只驗證" --recipe '{"type":"side","name":"idea_x","base":"mom_30","side":"up"}' --test "conf_signed>=0.05@7"`;
function parseTest(t: string | undefined): IdeaTest | undefined {
  if (t === undefined) return undefined;
  const m =
    /^\s*(conf_corr|abs_conf_corr|conf_signed|oos_corr)\s*(>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)\s*(?:@\s*(\d+))?\s*$/.exec(t);
  if (!m)
    die(
      "E103",
      `--test must look like "abs_conf_corr>=0.05@7" (metric conf_corr|abs_conf_corr|conf_signed|oos_corr; op >= <= > <; number; optional @horizon)`,
    );
  return { metric: m[1] as any, op: m[2] as any, value: Number(m[3]), h: m[4] ? Number(m[4]) : undefined };
}
function addIdea(s: any, i: Omit<Idea, "id" | "ts">): Idea {
  if (s.ideasFrozen)
    die("E101", "ideas are frozen (OOS/sealed validation only): no new or changed ideas after --ideas-freeze");
  const cap = s.registry?.explore?.max_ideas ?? 12;
  s.ideas ??= [];
  const cur = s.round ?? 0;
  if (s.ideas.filter((x: Idea) => (x.round ?? 0) === cur).length >= cap)
    die("E102", `idea cap reached (${cap}, registry.explore.max_ideas)`);
  if (!["rule", "data-obs", "literature", "llm", "payoff"].includes(i.source))
    die("E103", `--source must be rule | data-obs | literature | llm | payoff. ${IDEA_EXAMPLE}`);
  for (const k of ["reason", "expect", "verify"] as const)
    if ((i[k] ?? "").trim().length < 8)
      die(
        "E103",
        `--${k} needs >= 8 chars (record source, reason, expected effect and how it will be verified). ${IDEA_EXAMPLE}`,
      );
  if (!/\d|正|負|提高|降低|同號|反號|大於|小於|不低於|不高於|接近 ?0|上升|下降|增加|減少|高於|低於|超過|不會|會發生|成立|不成立|勝|敗|通過|否決|是否/.test(i.expect))
    die("E103", `--expect must state a checkable direction, number or yes/no outcome (例：「確認窗口相關大於 0.05」或「該事件在期限前發生」). ${IDEA_EXAMPLE}`);
  if (i.source === "literature" && (i.ref ?? "").trim().length < 8)
    die("E103", "literature ideas need --ref (author, year, venue) of a verified paper");
  const key = JSON.stringify(i.recipe ?? i.reason);
  if (s.ideas.some((x: Idea) => JSON.stringify(x.recipe ?? x.reason) === key))
    die("E104", "duplicate idea (same recipe or reason)");
  if (i.confidence !== undefined && !(i.confidence >= 0 && i.confidence <= 1))
    die("E103", "--confidence must be a probability in [0,1]: your belief that this idea will be confirmed");
  if (i.mechanism !== undefined && (i.mechanism.match(/→|->/g) ?? []).length < 2)
    die("E103", '--mechanism needs a chain with >= 2 arrows, e.g. "需求上升→庫存下降→缺貨→價格上漲"');
  if (cur > 0) {
    const p = s.ideas.find((x: Idea) => x.id === i.parent);
    if (!p) die("E110", `round ${cur}: new ideas need --parent <id> of a diagnosed idea from an earlier round`);
    if (!p.diag) die("E110", `parent ${p.id} has no diagnosis; run --idea-diagnose first`);
  }
  s.ideaSeq = (s.ideaSeq ?? s.ideas.length) + 1;
  const idea: Idea = { ...i, id: `D${s.ideaSeq}`, ts: new Date().toISOString(), round: cur };
  s.ideas.push(idea);
  return idea;
}
export const CREATIVE: Record<string, string> = {
  // domain-agnostic idea-generation operators: they PRODUCE angles; the research LENSES above only audit them
  invert: "逆向：先定義「怎樣會賺／會成立」再倒推需要什麼；或假設結論相反，什麼證據會支持？",
  analogy: "跨領域類比：流行病、生態、物理、供應鏈、運動裡結構相同的問題，行家怎麼處理？",
  constraint_flip: "拿掉／加上限制：若沒有資料、成本或時間限制會怎麼做？若只能用一個變數呢？",
  scale_shift: "換尺度：換時間尺度、粒度或範圍（分鐘→月、單一→面板、個別→整體）。",
  stakeholder: "換立場：誰在這個系統裡被迫行動（強制平倉、再平衡、礦工、做市商、監管）？他們的行為留下什麼痕跡？",
  premortem: "事前驗屍：假設這個想法一年後失敗了，最可能的三個原因是什麼？哪個可以反過來變成新想法？",
  reframe_target: "重定義目標：不預測原本的量，改預測別的（波動、尾部、持續時間、擁擠度、轉折）。",
  combine: "組合與交叉：兩個弱訊號的條件組合、相減、門檻、交互。",
  absence: "缺席訊號：本來預期會發生卻沒發生的事（沒跟漲、沒流入、沒反應）代表什麼？",
  second_order: "二階效應：這個想法成立後誰會去套利？訊號會怎麼被消耗或反轉？",
  data_gap: "資料缺口：驗證這個想法缺什麼資料？有沒有代理資料可以先測？",
};
export const CREATIVE_HINT: Record<string, RegExp> = {
  invert: /逆向|反過來|反面|倒推|相反|假設.*錯/,
  analogy: /類比|像.*一樣|借用|同構|如同/,
  constraint_flip: /限制|只用|不用|沒有.*(資料|成本)|單一變數/,
  scale_shift: /尺度|週期|月|分鐘|面板|粒度|換.*層/,
  stakeholder: /被迫|強平|再平衡|礦工|做市|監管|誰/,
  premortem: /失敗|驗屍|為何不|崩|反過來變成/,
  reframe_target: /波動|尾部|持續|擁擠|轉折|不預測|改預測/,
  combine: /組合|交叉|相減|條件|交互|同時/,
  absence: /缺席|沒有.*(發生|反應|跟漲|流入)|未出現|沒跟/,
  second_order: /套利|消耗|二階|擁擠後|被.*吃掉|反轉/,
  data_gap: /缺.*資料|代理|沒有資料|需要.*資料/,
};
function ideaLens(): string | undefined {
  const l = arg("lens");
  if (l === undefined) return undefined;
  if (!(l in CREATIVE)) die("E103", `unknown creative operator ${l} (have: ${Object.keys(CREATIVE).join(", ")})`);
  const txt = `${arg("reason") ?? ""} ${arg("expect") ?? ""} ${arg("verify") ?? ""}`;
  if (!CREATIVE_HINT[l].test(txt)) die("E103", `idea text does not actually use operator ${l}: ${CREATIVE[l]}`);
  return l;
}
export function cmdCreate() {
  const s: any = peekState();
  const used = new Set<string>(((s?.ideas ?? []) as Idea[]).filter((i) => i.lens).map((i) => i.lens as string));
  console.log(
    JSON.stringify(
      {
        note: "創意算子：每個算子至少產出 1 個想法（--idea --lens <名> ...）；想法文字必須真的用到該算子（程式會檢查，不能只貼標籤）；每個想法仍需 --expect 可檢驗、--verify 怎麼證偽",
        question: s?.question ?? null,
        operators: Object.entries(CREATIVE).map(([k, q]) => ({ operator: k, used: used.has(k), question: q })),
        coverage: `${used.size}/${Object.keys(CREATIVE).length}`,
      },
      null,
      1,
    ),
  );
}
export function cmdIdea() {
  const s: any = load();
  let recipe: any;
  const rj = arg("recipe");
  if (rj !== undefined) {
    try {
      recipe = JSON.parse(rj);
    } catch {
      die("E103", "--recipe must be JSON");
    }
  }
  if (arg("impl-dir") !== undefined && !["higher", "lower"].includes(arg("impl-dir")!))
    die("E103", "--impl-dir must be higher|lower");
  const i = addIdea(s, {
    source: need("source") as any,
    reason: need("reason"),
    expect: need("expect"),
    verify: need("verify"),
    recipe,
    test: parseTest(arg("test")) ?? (recipe?.name ? { metric: "conf_signed", op: ">=", value: 0.05 } : undefined),
    ref: arg("ref"),
    lens: ideaLens(),
    family: arg("family"),
    mechanism: arg("mechanism"),
    condition: arg("condition"),
    counter: arg("counter"),
    parent: arg("parent"),
    implication: arg("implication"),
    form: arg("form"),
    vars: arg("vars"),
    implvar: arg("impl-var"),
    impldir: arg("impl-dir"),
    countervar: arg("counter-var"),
    rival: arg("rival"),
    rivalvar: arg("rival-var"),
    confidence: arg("confidence") !== undefined ? Number(arg("confidence")) : undefined,
    rule: arg("rule"),
    sign: arg("sign") !== undefined ? Number(arg("sign")) : undefined,
    effect: arg("effect") !== undefined ? Number(arg("effect")) : undefined,
    nsub: arg("nsub") !== undefined ? Number(arg("nsub")) : undefined,
  });
  ev(s, "idea", { id: i.id });
  save(s);
  console.log(`idea ${i.id} (${i.source}) recorded; ${s.ideas.length} total, not yet frozen`);
}
export function cmdIdeaRm() {
  const s: any = load();
  if (s.ideasFrozen) die("E101", "ideas are frozen: cannot remove");
  const id = need("id");
  const old = (s.ideas ?? []).find((x: Idea) => x.id === id && (x.round ?? 0) < (s.round ?? 0));
  if (old) die("E101", "idea from an earlier (archived) round cannot be removed");
  const n = (s.ideas ?? []).length;
  s.ideas = (s.ideas ?? []).filter((x: Idea) => x.id !== id);
  if (s.ideas.length === n) die("E106", "unknown idea id");
  ev(s, "idea-rm", { id });
  save(s);
  console.log(`idea ${id} removed (ids are never reused); ${s.ideas.length} left`);
}
function ideaVerdict(
  i: Idea,
  rows: Record<string, any>,
  nTests = 1,
  gate: "pooled" | "hier" = "pooled",
): { status: "confirmed" | "refuted" | "inconclusive"; text: string; candidate: boolean; passAny: boolean } {
  // rows: horizon -> idea_rows[] ; deterministic classification from numbers
  const t = i.test!;
  const per: string[] = [];
  const sts: string[] = [];
  const cands: boolean[] = [];
  const passes: boolean[] = [];
  const hs = t.h !== undefined ? [String(t.h)] : Object.keys(rows);
  for (const H of hs) {
    const r = (rows[H] ?? []).find((x: any) => x.name === i.recipe?.name);
    if (!r) {
      per.push(`H=${H}: 無此特徵（被剔除或未計算）`);
      sts.push("inconclusive");
      continue;
    }
    if (
      ![r.disc_corr, r.conf_corr, r.oos_corr, r.oos_p].every((x: any) => typeof x === "number" && Number.isFinite(x))
    ) {
      per.push(`H=${H}: 數值缺失或非有限（NaN/null），不判定`);
      sts.push("inconclusive");
      continue;
    }
    const sg = Math.sign(r.disc_corr ?? 0) || 1;
    const val =
      t.metric === "conf_corr"
        ? r.conf_corr
        : t.metric === "abs_conf_corr"
          ? Math.abs(r.conf_corr)
          : t.metric === "oos_corr"
            ? r.oos_corr
            : r.conf_corr * sg;
    if (!Number.isFinite(val)) {
      per.push(`H=${H}: ${t.metric} 非有限值`);
      sts.push("inconclusive");
      continue;
    }
    const pass =
      t.op === ">=" ? val >= t.value : t.op === "<=" ? val <= t.value : t.op === ">" ? val > t.value : val < t.value;
    const cs = Math.sign(r.conf_corr) || 1;
    const oosSame = r.oos_corr * cs > 0;
    const bonf = 0.05 / Math.max(nTests, 1);
    const hasVal =
      gate === "pooled" && typeof r.val_p === "number" && Number.isFinite(r.val_p) && typeof r.val_corr === "number";
    const vSame = hasVal && r.val_corr * sg > 0;
    const pOut = hasVal ? Number(r.val_p) : Number(r.oos_p);
    const sameOut = hasVal ? vSame : oosSame;
    const oosOk = t.metric === "oos_corr" || (sameOut && pOut < bonf);
    const stt = !pass ? "refuted" : oosOk ? "confirmed" : "inconclusive";
    passes.push(pass);
    const cand = stt === "inconclusive" && pass && sameOut && pOut < 0.05;
    cands.push(cand);
    sts.push(stt);
    per.push(
      `H=${H}: ${t.metric}=${val.toFixed(3)}（門檻 ${t.op}${t.value}）${pass ? "達標" : "未達標"}；發現 ${Number(r.disc_corr).toFixed(3)}、確認 ${Number(r.conf_corr).toFixed(3)}、OOS ${Number(r.oos_corr).toFixed(3)}（p=${Number(r.oos_p).toFixed(3)}）${hasVal ? `；合併驗證窗 ${Number(r.val_corr).toFixed(3)}（p=${Number(r.val_p).toFixed(4)}）` : ""}${pass && !oosOk && t.metric !== "oos_corr" ? (sameOut ? `；${hasVal ? "確認+OOS 合併驗證窗" : "OOS"} 同號但 p=${pOut.toFixed(4)} 未過 Bonferroni ${bonf.toFixed(4)}（${nTests} 個${gate === "hier" ? "通過確認篩選的" : ""}想法）` : `；${hasVal ? "合併驗證窗" : "OOS"}與發現窗反號`) : ""}`,
    );
  }
  const status = sts.every((x) => x === "confirmed")
    ? "confirmed"
    : sts.every((x) => x === "refuted")
      ? "refuted"
      : "inconclusive";
  const candidate = status === "inconclusive" && cands.length > 0 && cands.every(Boolean);
  return {
    status,
    candidate,
    passAny: passes.some(Boolean),
    text: (candidate ? "【候選：僅供封存窗口一次性驗證，不是發現】" : "") + per.join("；"),
  };
}
export function cmdIdeasResultsFrom() {
  // import pipeline output, classify each testable idea by rule (no hand-written verdicts)
  const s: any = load();
  if (!s.ideasFrozen)
    die("E105", "freeze the idea list first (--ideas-freeze): results are validation, recorded after the freeze");
  const f = need("file");
  if (!existsSync(f)) die("E10", `file not found: ${f}`);
  let j: any;
  try {
    j = JSON.parse(readFileSync(f, "utf8").replace(/(:\s*)(-?Infinity|NaN)(?=\s*[,}\]])/g, "$1null"));
  } catch {
    die("E103", "results file is not valid JSON");
  }
  if (!j.horizons || typeof j.horizons !== "object")
    die("E103", 'results file needs {"horizons":{"7":{"idea_rows":[{name,disc_corr,conf_corr,oos_corr,oos_p}]}}}');
  const rows: Record<string, any[]> = {};
  for (const [H, h] of Object.entries<any>(j.horizons)) rows[H] = h.idea_rows ?? [];
  const names = new Set(
    Object.values(rows)
      .flat()
      .map((r: any) => r.name),
  );
  const testable = ((s.ideas ?? []) as Idea[]).filter((i) => i.test && i.recipe?.name && !i.status);
  if (testable.length && !testable.some((i) => names.has(i.recipe.name)))
    die(
      "E103",
      `results file has no idea_rows matching any idea recipe name (horizons present: ${Object.keys(rows).join(",") || "none"}); nothing recorded`,
    );
  const out: string[] = [];
  let skipped = 0;
  const gate = (arg("gate") ?? "pooled") as "pooled" | "hier";
  if (!["pooled", "hier"].includes(gate)) die("E103", "--gate pooled | hier");
  const todo = ((s.ideas ?? []) as Idea[]).filter((x) => x.test && x.recipe?.name && !x.status);
  const nAll = ((s.ideas ?? []) as Idea[]).filter((x) => x.test && x.recipe?.name).length;
  const m = gate === "hier" ? Math.max(1, todo.filter((x) => ideaVerdict(x, rows, 1, gate).passAny).length) : nAll;
  s.ideaGate = { gate, m };
  for (const i of (s.ideas ?? []) as Idea[]) {
    if (!i.test || !i.recipe?.name) {
      if (!i.status) skipped++;
      continue;
    }
    if (i.status) continue;
    const v = ideaVerdict(i, rows, m, gate);
    i.status = v.status;
    i.result = v.text;
    if (v.candidate) i.candidate = true;
    ev(s, "idea-result", { id: i.id, status: v.status, auto: true });
    out.push(`${i.id}: ${v.status}`);
  }
  save(s);
  console.log(
    `auto-classified ${out.length}: ${out.join(", ") || "none"}; ${skipped} ideas without --test/recipe need --idea-result by hand`,
  );
}
export function cmdIdeasHtml() {
  const s: any = load();
  const xs: Idea[] = s.ideas ?? [];
  const esc = (t: any) =>
    String(t ?? "").replace(/[&<>]/g, (c: string) => (({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }) as any)[c]);
  const col = (i: Idea) =>
    i.status === "confirmed" ? "#1a7f37" : i.status === "refuted" ? "#b42318" : i.candidate ? "#b54708" : "#555";
  const rows = xs
    .map(
      (i) =>
        `<tr><td>${esc(i.id)}</td><td>${esc(i.source)}</td><td>${esc(i.expect)}</td><td style="color:${col(i)};font-weight:600">${esc(i.candidate ? "inconclusive（候選）" : (i.status ?? "未驗證"))}</td><td>${esc(i.result ?? "-")}</td></tr>`,
    )
    .join("");
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>想法清單</title><style>body{font:14px system-ui;margin:16px;color:#222;background:#fff}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px;vertical-align:top;text-align:left}th{background:#f3f3f3}@media(prefers-color-scheme:dark){body{background:#111;color:#ddd}td,th{border-color:#444}th{background:#222}}</style><h2>想法 ${xs.length} 個（凍結雜湊 ${esc(s.ideasFrozen?.hash ?? "未凍結")}）</h2><table><tr><th>ID</th><th>來源</th><th>預期</th><th>狀態</th><th>結果</th></tr>${rows}</table><p>唯讀檢視；狀態由程式依預先登記規則判定。候選＝僅供封存窗口一次性驗證，不是發現。</p>`;
  const o = arg("out");
  if (o) {
    writeFileSync(o, html);
    console.log(`ideas html written to ${o}`);
  } else console.log(html);
}
export function cmdInventory() {
  const s: any = load();
  const a0 = need("inventory");
  const v = existsSync(a0) ? parseCsv(readFileSync(a0, "utf8")).cols.filter((c) => c !== arg("target")) : [...vset(a0)];
  if (v.length < 3) die("E103", "--inventory needs >= 3 comma-separated variable names");
  s.inventory = v;
  ev(s, "inventory", { n: v.length });
  save(s);
  console.log(`inventory: ${v.length} variables`);
}
export function cmdIdeaResult() {
  const s: any = load();
  if (!s.ideasFrozen)
    die("E105", "freeze the idea list first (--ideas-freeze): results are validation, recorded after the freeze");
  const i = (s.ideas ?? []).find((x: Idea) => x.id === need("id"));
  if (!i) die("E106", "unknown idea id");
  const st = need("status");
  if (!["confirmed", "refuted", "inconclusive"].includes(st))
    die("E103", "--status confirmed | refuted | inconclusive");
  const r = need("result");
  if (!/\d/.test(r)) die("E98", "--result must state the measured number");
  i.status = st;
  i.result = r;
  ev(s, "idea-result", { id: i.id, status: st });
  save(s);
  console.log(`idea ${i.id}: ${st}`);
}
export function cmdIdeas() {
  const s: any = load();
  const xs: Idea[] = s.ideas ?? [];
  const tamper = s.ideasFrozen && ideasHash(xs) !== s.ideasFrozen.hash;
  const rp = arg("report");
  const usedOps = new Set(xs.filter((i) => i.lens).map((i) => i.lens));
  console.log(
    JSON.stringify(
      {
        round: s.round ?? 0,
        rounds: s.rounds ?? [],
        deep_complete: xs.filter((i) => i.mechanism && i.condition && i.counter).length + "/" + xs.length,
        families: (() => {
          const f: Record<string, number> = {};
          for (const i of xs) if (i.family) f[i.family] = (f[i.family] ?? 0) + 1;
          return f;
        })(),
        creative_coverage: `${usedOps.size}/${Object.keys(CREATIVE).length}`,
        creative_unused: Object.keys(CREATIVE).filter((k) => !usedOps.has(k)),
        frozen: s.ideasFrozen ?? null,
        tampered: !!tamper,
        audit_issues: rp && existsSync(rp) ? ideaAuditFails(s, readFileSync(rp, "utf8")) : undefined,
        ideas: xs.map((i) => ({
          id: i.id,
          round: i.round ?? 0,
          parent: i.parent,
          diag: i.diag,
          source: i.source,
          expect: i.expect,
          status: i.status ?? "unvalidated",
          candidate: i.candidate || undefined,
          result: i.result,
        })),
      },
      null,
      1,
    ),
  );
}