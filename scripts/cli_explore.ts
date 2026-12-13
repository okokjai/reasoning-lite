// cli_explore.ts — 探索/洞察輔助：--angle/--implication/--power/--insight/--skeleton/--probe/--next/--surprise/--agenda。
// （自動由 lite.ts 機械式拆出；行為不變。架構說明見 ARCHITECTURE.md）
import { readFileSync } from "fs";
import { join } from "path";
import { LENSES, LENS_HINT, __dirname, agendaOf, arg, die, lensOk, load, need, nums, save, trialsOf } from "./cli_core.ts";
import type { State } from "./cli_core.ts";

function exploreGuard(): State {
  const s = load();
  if (!s.registry?.explore) die("E19", "exploration commands need a registry with an 'explore' block");
  if (!["COMMITTED", "CAPTURING", "AUDITED"].includes(s.phase)) die("E30", `phase ${s.phase}`);
  return s;
}
function nextId(p: string, xs: { id: string }[] | undefined): string {
  return p + ((xs?.length ?? 0) + 1);
}
function checkSpawn(s: State, selfId: string): string {
  // closing a loop item must say what it opens next: a new item id, or an explicit 'none:<reason>'
  const sp = arg("spawn");
  if (!sp || !sp.trim())
    die(
      "E19",
      "closing an item needs --spawn <new angle/implication/surprise id> or --spawn none:<why this result opens nothing new>",
    );
  if (sp.startsWith("none:")) {
    if (!sp.slice(5).trim()) die("E19", "--spawn none: needs a reason");
    return sp;
  }
  const ids = [...(s.angles ?? []), ...(s.implications ?? []), ...(s.surprises ?? [])].map((x) => x.id);
  if (sp === selfId || !ids.includes(sp))
    die("E21", `--spawn must name a different, existing item id (create the follow-up first); have ${ids.join(",")}`);
  return sp;
}
export function cmdAngle() {
  // one search angle in a declared dimension. Loop: untested -> --plan (locked) -> --status tested --result --spawn
  const s = exploreGuard();
  const id = arg("id");
  const st = (arg("status") ?? "untested") as any;
  if (!["tested", "untested", "blocked"].includes(st)) die("E19", "--status tested|untested|blocked");
  if (id) {
    const a = (s.angles ?? []).find((x) => x.id === id);
    if (!a) die("E21", "unknown angle");
    if (arg("plan")) {
      if (a.plan || a.legacy) die("E19", `${id}: plan already locked; it cannot be rewritten after the fact`);
      if (a.status === "tested") die("E19", "plan must be written before the result");
      a.plan = need("plan");
      if (!nums(a.plan).length) die("E19", "a plan must state a numeric pass/fail bar");
    }
    if (arg("status") !== undefined) {
      if (st === "tested") {
        if (!a.plan && !a.legacy)
          die("E19", `${id}: write the plan first (--id ${id} --plan "<rule and numeric bar>") then record the result`);
        if (!arg("result")) die("E19", "a tested angle needs --result");
        a.result = arg("result");
        a.spawn = checkSpawn(s, id);
        s.rounds = (s.rounds ?? 0) + 1;
      }
      if (st === "blocked") {
        if (!arg("reason")) die("E19", "a blocked angle needs --reason");
        a.reason = arg("reason");
      }
      a.status = st;
    }
    console.log(`angle ${id} ${a.status}${a.plan ? " (plan locked)" : ""}`);
  } else {
    const dim = need("dim");
    if (!s.registry!.explore!.dimensions.includes(dim))
      die("E19", `unknown dimension '${dim}' (declared: ${s.registry!.explore!.dimensions.join(" | ")})`);
    const lens = arg("lens");
    if (lens !== undefined && !(lens in LENSES))
      die("E19", "unknown lens " + lens + " (have: " + Object.keys(LENSES).join(", ") + ")");
    if (
      lens !== undefined &&
      !lensOk({ lens, text: need("text"), result: arg("result"), plan: arg("plan") }) &&
      st === "tested"
    )
      die("E19", `lens ${lens} does not match the angle text/result (must mention: ${LENS_HINT[lens]})`);
    const a: any = {
      id: nextId("A", s.angles),
      dim,
      text: need("text"),
      status: st,
      result: arg("result"),
      reason: arg("reason"),
      plan: arg("plan"),
      legacy: arg("legacy"),
      lens,
    };
    if (a.plan && !nums(a.plan).length) die("E19", "a plan must state a numeric pass/fail bar");
    if (st === "tested") {
      if (!a.result) die("E19", "a tested angle needs --result");
      if (!a.plan && !a.legacy)
        die("E19", 'a tested angle needs --plan (written before) or --legacy "<where it was preregistered>"');
    }
    if (st === "blocked" && !a.reason) die("E19", "a blocked angle needs --reason");
    (s.angles ??= []).push(a);
    console.log(`angle ${a.id} (${dim}) ${st}`);
  }
  s.phase = "CAPTURING";
  s.auditOk = false;
  save(s);
}
export function cmdImplication() {
  // a second-order consequence; its --how is the locked plan; closing it needs --result and --spawn
  const s = exploreGuard();
  const id = arg("id");
  const st = (arg("status") ?? "untested") as any;
  if (!["tested", "untested"].includes(st)) die("E19", "--status tested|untested");
  if (id) {
    const x = (s.implications ?? []).find((y) => y.id === id);
    if (!x) die("E21", "unknown implication");
    if (st === "tested") {
      if (!arg("result")) die("E19", "a tested implication needs --result");
      x.result = arg("result");
      x.spawn = checkSpawn(s, id);
      s.rounds = (s.rounds ?? 0) + 1;
    }
    x.status = st;
    console.log(`implication ${id} -> ${st}`);
  } else {
    const hyp = need("hyp");
    if (!s.registry!.hypotheses.some((h) => h.id === hyp)) die("E32", "unknown hypothesis");
    const x: any = {
      id: nextId("I", s.implications),
      hyp,
      text: need("text"),
      how: need("how"),
      status: st,
      result: arg("result"),
    };
    if (st === "tested") {
      if (!x.result) die("E19", "a tested implication needs --result");
      if (!arg("legacy"))
        die("E19", 'adding an already-tested implication needs --legacy "<where it was preregistered>"');
      x.spawn = "legacy";
    }
    (s.implications ??= []).push(x);
    console.log(`implication ${x.id} (${hyp}) ${st}`);
  }
  s.phase = "CAPTURING";
  s.auditOk = false;
  save(s);
}
export function cmdPower() {
  const s = load();
  if (!s.registry?.explore) die("E19", "no explore block");
  const c = s.registry.claims.find((x) => x.id === need("claim"));
  if (!c) die("E21", "unknown claim");
  const planted = parseFloat(need("planted")),
    rate = parseFloat(need("rate"));
  if (!(planted > 0) || !(rate >= 0 && rate <= 1)) die("E19", "--planted >0 and --rate in [0,1]");
  (s.powers ??= {})[c.id] = { planted, rate };
  s.auditOk = false;
  save(s);
  console.log(`power recorded for ${c.id}: planted ${planted}, detected ${rate}`);
}
const RIVAL_KINDS = [
  "multiple_testing",
  "regime",
  "survivorship",
  "reverse_causality",
  "measurement",
  "confounder",
  "selection",
  "chance",
];
function probeOf(s: State) {
  // deterministic challenges derived from the registry and the work so far; each says why and what to do
  const r = s.registry!;
  const out: { id: string; why: string; do: string }[] = [];
  const A = s.angles ?? [],
    I = s.implications ?? [];
  const tested = [...A.filter((a) => a.status === "tested"), ...I.filter((i) => i.status === "tested")];
  const NEG = /(未通過|未優於|為負|無法|沒有|不顯著|反向|失敗|未改善)/;
  const negN = tested.filter((x) => NEG.test(x.result ?? "")).length;
  for (const c of r.claims) {
    if (/(所有|全部|每一|從不|總是|一定|永遠|\ball\b|\bnever\b|\balways\b)/i.test(c.text))
      out.push({
        id: `universal:${c.id}`,
        why: `主張 ${c.id} 用了全稱用語`,
        do: "主動找一個反例；找不到時，寫明搜尋了哪些範圍",
      });
    if (/(導致|造成|使得|引起|因為|\bcause)/i.test(c.text))
      out.push({
        id: `causal:${c.id}`,
        why: `主張 ${c.id} 有因果語氣`,
        do: "列出至少兩個混淆因子與一個反向因果，並指出哪個檢驗能區分它們（相關不等於因果）",
      });
  }
  const groups = new Set(r.claims.map((c) => c.data_group ?? c.domain ?? ""));
  if (r.claims.length >= 2 && groups.size <= 1)
    out.push({
      id: "single_source",
      why: "所有主張來自同一資料來源或網域",
      do: "找一個資料產生方式不同的獨立證據，否則結論只是同一份資料的重述",
    });
  if (tested.length >= 3 && negN === tested.length)
    out.push({
      id: "all_negative",
      why: `${tested.length} 個檢驗全是否定結果`,
      do: "確認偵測力：植入已知大小的效應，看流程能否偵測；否則「全部沒找到」可能只是看不見",
    });
  if (tested.length >= 3 && negN === 0)
    out.push({
      id: "never_failed",
      why: `${tested.length} 個檢驗沒有任何否定結果`,
      do: "從未失敗通常表示沒有真正挑戰自己：加一個你預期會失敗的對照或反例檢驗",
    });
  if (tested.length >= 5 && !(s.surprises ?? []).length)
    out.push({
      id: "no_surprise",
      why: `做了 ${tested.length} 個檢驗卻沒有任何意外`,
      do: "有意外才代表理解在更新；回頭看有沒有結果與預期不符、但被你合理化掉的地方",
    });
  const kinds = new Set(r.hypotheses.filter((h) => h.is_rival_explanation).map((h) => h.kind ?? ""));
  if (kinds.size < 3)
    out.push({
      id: "rival_kinds",
      why: `對立解釋只有 ${kinds.size} 種類型`,
      do: `再補一種尚未考慮的：${RIVAL_KINDS.filter((k) => !kinds.has(k))
        .slice(0, 4)
        .join("、")}`,
    });
  const fa = r.explore?.family_alpha ?? 0.05,
    T = Math.max(1, tested.length);
  for (const [id, f] of Object.entries(s.finals ?? {}))
    if (f.p !== undefined && f.p > (fa / T) * 0.5)
      out.push({
        id: `marginal:${id}`,
        why: `封存結果 ${id} 的 p=${f.p} 接近校正後門檻 ${(fa / T).toPrecision(3)}`,
        do: "邊緣結果最容易是偶然：不要加碼解讀，把它標成傾向，並等待更多獨立資料",
      });
  for (const c of r.claims)
    if (c.null_claim && typeof c.min_detectable === "number" && !s.powers?.[c.id])
      out.push({
        id: `power:${c.id}`,
        why: `「沒有效應」主張 ${c.id} 尚無偵測力記錄`,
        do: `植入大小 ${c.min_detectable} 的效應跑同一流程，記 --power；偵測率低於 0.8 就不能說不存在`,
      });
  try {
    const LS: { id: string; re: string; incident: string; do: string }[] = JSON.parse(
      readFileSync(join(__dirname, "lessons.json"), "utf8"),
    );
    const corpus = [
      s.question,
      ...r.hypotheses.map((h) => h.text + " " + h.falsify_if),
      ...r.claims.map((c) => c.text + " " + (c.bar ?? "")),
      ...A.map((a) => a.text + " " + (a.result ?? "") + " " + (a.plan ?? "")),
      ...I.map((i) => i.text + " " + (i.result ?? "")),
    ].join("\n");
    for (const l of LS)
      if (new RegExp(l.re, "i").test(corpus)) out.push({ id: `lesson:${l.id}`, why: l.incident, do: l.do });
  } catch {
    /* lessons optional */
  }
  out.push({
    id: "premortem",
    why: "任何結論都該先想它怎麼錯",
    do: "假設半年後證明這個結論是錯的：最可能的原因是什麼？它對應哪個還沒做的檢驗？",
  });
  return out;
}
function insightsOf(s: State) {
  // rule-derived structural insights; every item cites the state it came from. Not domain discoveries.
  const out: { id: string; evidence: string[]; finding: string; so_what: string }[] = [];
  const r = s.registry;
  if (!r) return out;
  const A = (s.angles ?? []).filter((a) => a.status === "tested");
  const I = (s.implications ?? []).filter((i) => i.status === "tested");
  const N = A.length + I.length;
  const alpha = r.explore?.family_alpha;
  if (alpha && N > 0) {
    const th = alpha / N;
    const fails = Object.entries(s.finals ?? {})
      .filter(([, f]) => typeof f.p === "number" && f.p > th && f.p <= alpha)
      .map(([id, f]) => `${id} (p=${f.p})`);
    out.push({
      id: "trials",
      evidence: [`tested=${N}`, `family_alpha=${alpha}`],
      finding: `已嘗試 ${N} 個角度，單一檢定門檻應為 ${th.toPrecision(3)}（不是 ${alpha}）`,
      so_what: fails.length
        ? `這些在未校正時會過、校正後不過：${fails.join("、")}；不能寫成「顯著」`
        : "目前封存結果的 p 值都在校正後門檻之內或原本就未過",
    });
  }
  const dimCount: Record<string, number> = {};
  for (const a of A) dimCount[a.dim] = (dimCount[a.dim] ?? 0) + 1;
  const top = Object.entries(dimCount).sort((x, y) => y[1] - x[1])[0];
  if (A.length >= 4 && top && top[1] / A.length > 0.5)
    out.push({
      id: "concentration",
      evidence: A.filter((a) => a.dim === top[0]).map((a) => a.id),
      finding: `${top[1]}/${A.length} 個已測角度集中在「${top[0]}」`,
      so_what: "探索偏在同一維度，其他維度的反例還沒被找過；結論的範圍只能寫到這個維度",
    });
  const neg = /(未|不|無|没有|沒有|負|為負|低於|接近 ?0\.5)/;
  if (A.length >= 4 && A.every((a) => neg.test(a.result ?? "")))
    out.push({
      id: "uniform_null",
      evidence: A.map((a) => a.id),
      finding: `${A.length} 個已測角度的結果全是否定或持平`,
      so_what:
        "全部否定有兩種可能：真的沒有效應，或流程看不見效應；後者要靠偵測力記錄（--power）區分，沒有的話不能寫「不存在」",
    });
  const nonum = A.filter((a) => /\d/.test(a.plan ?? "") && !/\d/.test(a.result ?? ""));
  if (nonum.length)
    out.push({
      id: "no_number",
      evidence: nonum.map((a) => a.id),
      finding: "計畫有數字門檻，但結果沒有數字",
      so_what: "結果無法對照事先鎖定的門檻，等於計畫沒被執行；補上實際數值",
    });
  for (const c of r.claims)
    if (c.null_claim) {
      const pw = s.powers?.[c.id];
      if (!pw)
        out.push({
          id: `nopower:${c.id}`,
          evidence: [c.id],
          finding: `「無效應」主張 ${c.id} 沒有偵測力記錄`,
          so_what: "未植入已知效應就無法知道流程看不看得見；結論只能寫「未偵測到」",
        });
      else if (pw.rate < 0.8)
        out.push({
          id: `lowpower:${c.id}`,
          evidence: [c.id, `rate=${pw.rate}`],
          finding: `${c.id} 的偵測率只有 ${pw.rate}`,
          so_what: "偵測率低於 0.8，這個陰性結果資訊量不足",
        });
    }
  if (N >= 5 && !(s.surprises ?? []).length)
    out.push({
      id: "no_surprise",
      evidence: [`tested=${N}`, "surprises=0"],
      finding: `測了 ${N} 個角度，從未記錄任何意外`,
      so_what: "要嘛事先沒有寫下預期（所以不可能被驚訝），要嘛意外被略過；回頭為每個角度補上「我原本預期什麼」",
    });
  const ctx = [s.question, ...r.hypotheses.map((h) => h.text), ...r.claims.map((c) => c.text)].join(" ");
  const g = agendaOf(s);
  const rel = g.unusedLenses
    .map((k) => ({ k, score: (ctx.match(new RegExp(LENS_HINT[k].source, "g")) ?? []).length }))
    .sort((x, y) => y.score - x.score)
    .slice(0, 3);
  if (rel.length)
    out.push({
      id: "blind_lens",
      evidence: rel.map((x) => x.k),
      finding: `還沒用過、且和問題文字最相關的鏡頭：${rel.map((x) => x.k + (x.score ? `(關鍵字命中 ${x.score})` : "")).join("、")}`,
      so_what: "這些是目前最可能的盲點；各自的問題見 --lenses",
    });
  return out;
}
export function cmdInsight() {
  const s = load();
  if (!s.registry) die("E19", "no registry (commit first)");
  const o = insightsOf(s);
  console.log(
    JSON.stringify({ note: "規則推導的結構性洞見，每條附證據；不是領域新發現，也不保證完整", insights: o }, null, 1),
  );
}
export function cmdSkeleton() {
  // a report template pre-filled from the state: every line the audit asks for, with <fill> only where a human judgement is needed
  const s = load();
  const r = s.registry;
  if (!r) die("E19", "no registry (commit first)");
  const T = trialsOf(s);
  const L: string[] = [];
  L.push(`結論 嘗試次數 ${T}。<一句話結論；每個數字要有來源，或標 [推斷]>`);
  for (const c of r.claims) {
    const cap = c.own_test
      ? c.sealed
        ? s.finals?.[c.id] && !(s.finals[c.id] as any).none
          ? "已驗證"
          : "假設"
        : (s.angles ?? []).some((a) => a.status === "tested")
          ? "傾向"
          : "假設"
      : c.fetched && (c.tier ?? 3) <= 2
        ? c.fetched_by === "program"
          ? "已驗證"
          : "傾向"
        : "假設";
    L.push(`${c.id}: [${cap}]  ← 上限；證據不足就往下降`);
  }
  for (const c of r.claims)
    if (c.null_claim && typeof c.min_detectable === "number") {
      const pw = s.powers?.[c.id];
      L.push(
        `${c.id} 可偵測下限：預先鎖定 ${c.min_detectable}${pw ? `；實測植入 ${pw.planted} 偵測率 ${pw.rate}` : "；<尚無偵測力記錄：先 --power>"}。比這弱的關係看不見，未偵測到不等於不存在。`,
      );
    }
  const lg = [...(s.angles ?? []), ...(s.implications ?? [])].filter(
    (x: any) => x.status === "tested" && x.legacy,
  ).length;
  if (lg) L.push(`事後登記 ${lg} 個角度（結果先於計畫，只算探索）`);
  if ((s.surprises ?? []).length)
    L.push(`事後發現：${(s.surprises ?? []).map((x) => `${x.id} ${x.text}`).join("；")}。只算 [假設]，需前瞻檢驗。`);
  if (r.explore) {
    const g = agendaOf(s);
    const open = [
      ...g.untestedDims,
      ...g.untestedAngles,
      ...g.untestedImpl,
      ...g.unusedLenses.slice(0, 3).map((k) => `鏡頭 ${k}`),
    ];
    L.push(`未探索：${open.length ? open.join("；") : "無（說明為何已足夠）"}`);
  }
  L.push(
    "置信度 <高／中／低：一句理由>",
    "最弱主張 <id>",
    "翻轉條件 <什麼證據會推翻結論，要有數字>",
    "盲點 <做不到或沒檢查的>",
    "決策含義 <所以該怎麼做／不該怎麼做>",
    "競爭解釋 <最強的對立解釋>",
  );
  console.log(L.join("\n"));
}
export function cmdProbe() {
  const s = load();
  if (!s.registry) die("E19", "no registry (commit first)");
  console.log(JSON.stringify(probeOf(s), null, 1));
}
export function cmdNext() {
  // the loop driver: which open item to work on next, and what must be written before running it
  const s = load();
  if (!s.registry?.explore) die("E19", "no explore block");
  const g = agendaOf(s);
  const hasPlan = (id: string) => !!(s.angles ?? []).find((a) => a.id === id)?.plan;
  const pick = g.openSurprises.length
    ? {
        kind: "surprise",
        id: g.openSurprises[0],
        do: `explain it: create an angle/implication that tests why, then --surprise --id ${g.openSurprises[0]} --follow <id>`,
      }
    : g.untestedDims.length
      ? {
          kind: "dimension",
          id: g.untestedDims[0],
          do: `add >=1 angle in '${g.untestedDims[0]}' (--angle --dim ...) or mark all its angles blocked with a reason`,
        }
      : (s.implications ?? []).find((x) => x.status === "untested")
        ? (() => {
            const x = (s.implications ?? []).find((y) => y.status === "untested")!;
            return {
              kind: "implication",
              id: x.id,
              do: `run: ${x.how}; then --implication --id ${x.id} --status tested --result "..." --spawn <id|none:reason>`,
            };
          })()
        : (s.angles ?? []).find((a) => a.status === "untested")
          ? (() => {
              const a = (s.angles ?? []).find((y) => y.status === "untested")!;
              return {
                kind: "angle",
                id: a.id,
                do: hasPlan(a.id)
                  ? `run the locked plan, then --angle --id ${a.id} --status tested --result "..." --spawn <id|none:reason>`
                  : `first lock a plan: --angle --id ${a.id} --plan "<rule + numeric bar>" (before any result)`,
              };
            })()
          : null;
  console.log(
    JSON.stringify(
      {
        rounds_closed: s.rounds ?? 0,
        open: g.total,
        lenses_used: g.usedLenses.length + "/" + Object.keys(LENSES).length,
        next:
          pick ??
          (g.unusedLenses.length && s.registry.explore.deep
            ? {
                kind: "lens",
                id: g.unusedLenses[0],
                question: LENSES[g.unusedLenses[0]],
                do: `think from this lens: add an angle with --lens ${g.unusedLenses[0]} (plan first) or state why it does not apply`,
              }
            : (() => {
                const pr = probeOf(s).filter((x) => x.id !== "premortem");
                return pr.length
                  ? { kind: "probe", id: pr[0].id, why: pr[0].why, do: pr[0].do }
                  : "agenda empty and no open challenge: the loop may close (state what was not explored)";
              })()),
      },
      null,
      1,
    ),
  );
}
export function cmdSurprise() {
  // a result that contradicted expectation must become a follow-up angle or implication, not be filed away
  const s = exploreGuard();
  const id = arg("id");
  const follow = arg("follow");
  if (follow && !(s.angles ?? []).some((a) => a.id === follow) && !(s.implications ?? []).some((i) => i.id === follow))
    die("E21", "--follow must name an existing angle or implication id");
  if (id) {
    const x = (s.surprises ?? []).find((y) => y.id === id);
    if (!x) die("E21", "unknown surprise");
    if (!follow) die("E02", "missing --follow");
    x.follow = follow;
    console.log(`surprise ${id} -> ${follow}`);
  } else {
    const x = { id: nextId("S", s.surprises), text: need("text"), follow };
    (s.surprises ??= []).push(x);
    console.log(`surprise ${x.id} recorded${follow ? " -> " + follow : " (needs --follow before audit)"}`);
  }
  s.phase = "CAPTURING";
  s.auditOk = false;
  save(s);
}
export function cmdAgenda() {
  const s = load();
  if (!s.registry?.explore) die("E19", "no explore block");
  const a = agendaOf(s);
  console.log(
    JSON.stringify(
      {
        rounds_closed: s.rounds ?? 0,
        open: a.total,
        dimensions_without_tested_angle: a.untestedDims,
        untested_angles: a.untestedAngles,
        untested_implications: a.untestedImpl,
        surprises_without_followup: a.openSurprises,
      },
      null,
      1,
    ),
  );
}