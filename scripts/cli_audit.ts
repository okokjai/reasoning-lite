// cli_audit.ts — 稽核：--audit 與 auditReport。
// （自動由 lite.ts 機械式拆出；行為不變。架構說明見 ARCHITECTURE.md）
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { NUM_RE, PAGES, QUOTE_MIN, TAG_AFTER, agendaOf, close, die, ev, freshness, ideaAuditFails, isShort, load, need, norm10, nums, on, save, snapshotVerify, sourceValues, trialsOf } from "./cli_core.ts";
import type { Registry, State } from "./cli_core.ts";

const sourceSet = (vals: number[]) => new Set(vals.map(norm10));
function exploreTextsOf(s: State): string[] {
  return [
    `嘗試次數 ${trialsOf(s)}`,
    ...Object.values(s.finals ?? {}).map((f) => (f.p !== undefined ? `p ${f.p}` : "")),
    ...(s.angles ?? []).flatMap((a) => [a.result ?? "", a.text]),
    ...(s.implications ?? []).flatMap((i) => [i.result ?? "", i.text]),
    ...(s.surprises ?? []).map((x) => x.text),
    ...Object.entries(s.powers ?? {}).map(([id, p]) => `${id} 實測植入 ${p.planted} 偵測率 ${p.rate}`),
    ...(s.registry?.claims ?? []).map((c) => (c.min_detectable !== undefined ? `預先鎖定 ${c.min_detectable}` : "")),
  ];
}

export function auditReport(
  r: Registry,
  text: string,
  computes?: Record<string, Record<string, number>>,
  assumed?: Record<string, boolean>,
  question = "",
  finals?: Record<string, { result: string }>,
  extra: string[] = [],
  st?: State,
): { fail: string[]; warn: string[]; unverified: string[] } {
  const fail: string[] = [],
    warn: string[] = [],
    unverified: string[] = [];
  const claims = r.claims;
  if (on("g.numbers")) {
    const pool = sourceSet(sourceValues(r, question, computes, assumed, finals, extra));
    text.split("\n").forEach((line, i) => {
      const verSpans = [...line.matchAll(/\bv?\d+\.\d+\.\d+\b/g)].map((x) => [x.index!, x.index! + x[0].length]);
      for (const m of line.matchAll(NUM_RE)) {
        if (verSpans.some(([a, b]) => m.index! >= a && m.index! < b)) continue; // x.y.z version strings are identifiers, not measurements
        const n = m[0].replace(/,/g, "");
        if (isShort(n) || /^(19|20)\d\d$/.test(n)) continue;
        if (pool.has(norm10(parseFloat(n)))) continue;
        if (TAG_AFTER.test(line.slice(m.index! + m[0].length))) {
          unverified.push(n);
          continue;
        }
        fail.push(
          `L${i + 1}: number ${n} not in any captured quote/negative finding/--compute result/question and not tagged (write ${n}[推斷] if it is your own estimate)`,
        );
      }
    });
    if (on("g.unverified") && unverified.length) {
      const m = /未驗證數字\s*[:：]?\s*(\d+)/.exec(text);
      if (!m || Number(m[1]) !== unverified.length)
        fail.push(
          `report must state "未驗證數字 ${unverified.length}" (numbers tagged as your own estimate: ${unverified.join(", ")})`,
        );
      else
        warn.push(
          `unverified numbers (tagged): ${unverified.join(", ")}; finish will give at most SUPPORTED_BUT_UNCERTAIN`,
        );
    }
  }
  if (r.empirical) {
    if (on("g.seal"))
      for (const c of claims)
        if (c.sealed && !finals?.[c.id])
          fail.push(
            `sealed claim ${c.id} has no --final result yet (the sealed run must happen exactly once before finishing)`,
          );
    if (on("g.power"))
      for (const c of claims)
        if (
          c.null_claim &&
          typeof c.min_detectable === "number" &&
          !nums(text).some((n) => close(parseFloat(n), c.min_detectable!))
        )
          fail.push(
            `null claim ${c.id}: report must state its minimum detectable effect ${c.min_detectable} (未偵測到 ≠ 不存在)`,
          );
  }
  if (r.explore && st) {
    const ag = agendaOf(st);
    if (on("g.coverage"))
      for (const c of claims)
        if (c.null_claim)
          for (const d of ag.untestedDims)
            fail.push(
              `null claim ${c.id} ('no effect found') not allowed: search dimension '${d}' has no tested angle (test one or mark all its angles blocked with a reason)`,
            );
    if (on("g.depth")) {
      const need = r.explore.min_implications ?? 2;
      for (const h of r.hypotheses)
        if (h.status === "selected") {
          const im = (st.implications ?? []).filter((x) => x.hyp === h.id);
          if (im.length < need)
            fail.push(
              `selected hypothesis ${h.id} has ${im.length}/${need} derived implications (--implication: what else must be true if ${h.id} holds?)`,
            );
          else if (!im.some((x) => x.status === "tested"))
            fail.push(
              `selected hypothesis ${h.id}: none of its derived implications has been tested (a headline-only test is shallow)`,
            );
        }
    }
    if (on("g.surprise"))
      for (const x of ag.openSurprises)
        fail.push(`surprise ${x} has no follow-up (--surprise --id ${x} --follow <angle|implication id>)`);
    if (on("g.agendaLine") && ag.total > 0 && !/未探索/.test(text))
      fail.push(`report must contain an 未探索 line listing the open agenda (${ag.total} items: run --agenda)`);
    if (r.explore.deep) {
      const T = trialsOf(st);
      if (on("g.lenses")) {
        const nd = r.explore.min_lenses ?? 6;
        for (const c of claims)
          if (c.null_claim && ag.usedLenses.length < nd)
            fail.push(
              `null claim ${c.id}: only ${ag.usedLenses.length}/${nd} thinking lenses covered by tested angles (unused: ${ag.unusedLenses.join(", ")}); 'nothing found' needs breadth`,
            );
      }
      if (on("g.trials")) {
        const fa = r.explore.family_alpha ?? 0.05,
          adj = fa / Math.max(1, T);
        const m = /嘗試次數\s*[:：]?\s*(\d+)/.exec(text);
        if (!m || Number(m[1]) !== T)
          fail.push(
            `report must state "嘗試次數 ${T}" (every angle/implication tested counts, not only the one that passed)`,
          );
        for (const [id, f] of Object.entries(st.finals ?? {}))
          if (f.p !== undefined && f.p > adj && new RegExp(id + "\\s*[:：]\\s*\\[已驗證\\]").test(text))
            fail.push(
              `sealed result ${id}: p=${f.p} exceeds trial-adjusted alpha ${adj.toPrecision(3)} (family alpha ${fa} / ${T} trials); a claim that failed its sealed test must be labelled [假設], not [已驗證]`,
            );
      }
      if (on("g.power2"))
        for (const c of claims)
          if (c.null_claim && typeof c.min_detectable === "number") {
            const pw = st.powers?.[c.id];
            if (!pw)
              fail.push(
                `null claim ${c.id}: no power record (--power --claim ${c.id} --planted ${c.min_detectable} --rate <detected share>)`,
              );
            else if (pw.planted < c.min_detectable || pw.rate < 0.8) {
              const msg = `null claim ${c.id}: underpowered (planted ${pw.planted}, detected ${pw.rate}; need planted >= ${c.min_detectable}, detection >= 0.8): not detecting means 看不見, not 不存在`;
              if (new RegExp(c.id + "\\s*[:：]\\s*\\[假設\\]").test(text))
                warn.push(msg + " (labelled 假設: no non-existence claim is made)");
              else fail.push(msg + "; label the claim [假設] to report that it could not be tested");
            }
          }
      if (on("g.grade")) {
        const rank: Record<string, number> = { 假設: 0, 傾向: 1, 已驗證: 2 };
        for (const c of claims) {
          const m = new RegExp(c.id + "\\s*[:：]\\s*\\[(已驗證|傾向|假設)\\]").exec(text);
          const cap = c.own_test
            ? c.sealed
              ? st.finals?.[c.id] && !(st.finals[c.id] as any).none
                ? "已驗證"
                : "假設"
              : (st.angles ?? []).some((a) => a.status === "tested")
                ? "傾向"
                : "假設"
            : c.fetched && (c.tier ?? 3) <= 2
              ? c.fetched_by === "program"
                ? "已驗證"
                : "傾向"
              : "假設";
          if (!m) fail.push(`report must label claim ${c.id} as "${c.id}: [已驗證|傾向|假設]" (max allowed: ${cap})`);
          else if (rank[m[1]] > rank[cap])
            fail.push(`claim ${c.id} labelled [${m[1]}] but evidence supports at most [${cap}] (lean is not proof)`);
        }
      }
    }
    if (ag.total > 0) warn.push(`agenda open: ${ag.total} item(s)`);
  }
  const good = claims.filter((c) => c.fetched && (c.tier ?? 3) <= 2);
  if (on("g.tier2x") && !(r.empirical && claims.every((c) => c.own_test))) {
    const doms = new Set(good.map((c) => c.domain));
    if (doms.size < 2)
      fail.push(`need >=2 distinct root domains at Tier1/2 fetched (have ${doms.size}; same-domain pages count once)`);
  }
  if (on("g.key"))
    for (const c of claims)
      if (c.key && !c.own_test && (c.tier ?? 3) >= 3)
        fail.push(`key claim ${c.id} rests on Tier3/4 or uncaptured source`);
  if (on("g.negative") && !claims.some((c) => c.negative_query))
    fail.push("no negative (counter-evidence) query recorded");
  if (on("g.resolved"))
    for (const h of r.hypotheses)
      if (h.status !== "selected" && h.status !== "rejected")
        fail.push(`hypothesis ${h.id} unresolved (use --resolve --hyp ${h.id} --status selected|rejected)`);
  if (on("g.flip"))
    for (const h of r.hypotheses)
      if (h.status === "selected" && !h.flip_if) fail.push(`selected hypothesis ${h.id} missing flip_if`);
  if (on("g.weakest") && !/最弱主張/.test(text)) fail.push("report lacks a 最弱主張 line in the conclusion card");
  if (on("g.card"))
    for (const [k, re] of [
      ["置信度", /置信度|信心/],
      ["翻轉條件", /翻轉條件/],
      ["盲點", /盲點/],
      ["決策含義", /決策含義|決策意涵/],
    ] as [string, RegExp][])
      if (!re.test(text)) fail.push(`conclusion card lacks ${k}`);
  for (const c of claims)
    if (c.key && c.fetched) {
      const f = freshness(c);
      if (f !== "ok")
        warn.push(
          `freshness: claim ${c.id} (key) is ${f}${f === "stale" ? ` (source ${c.date}, max_age_days ${c.max_age_days})` : ""}; finish will give at most SUPPORTED_BUT_UNCERTAIN`,
        );
    }
  if (on("g.rival") && !/競爭解釋/.test(text)) warn.push("report body lacks a 競爭解釋 section");
  return { fail, warn, unverified };
}

export function cmdAudit() {
  const s = load();
  if (s.route === "medium" && (s.phase === "ROUTED" || s.phase === "AUDITED")) {
    // medium: card check only, no registry
    const text = readFileSync(need("report"), "utf8");
    const fail: string[] = [];
    if (on("g.weakest") && !/最弱主張/.test(text)) fail.push("report lacks a 最弱主張 line in the conclusion card");
    if (on("g.card"))
      for (const [k, re] of [
        ["置信度", /置信度|信心/],
        ["翻轉條件", /翻轉條件/],
        ["盲點", /盲點/],
        ["決策含義", /決策含義|決策意涵/],
      ] as [string, RegExp][])
        if (!re.test(text)) fail.push(`conclusion card lacks ${k}`);
    s.auditOk = fail.length === 0;
    s.phase = "AUDITED";
    save(s);
    if (fail.length) {
      console.log(`FAIL ${fail.length}`);
      fail.forEach((f) => console.log("  -", f));
      process.exit(1);
    }
    console.log("OK (medium: card check only)");
    return;
  }
  if (s.phase !== "CAPTURING" && s.phase !== "AUDITED") die("E40", `phase ${s.phase}`);
  if (!s.registry) die("E13", "no registry (commit first)");
  const { fail, warn, unverified } = auditReport(
    s.registry,
    readFileSync(need("report"), "utf8"),
    s.computes,
    s.assumed,
    s.question,
    s.finals,
    exploreTextsOf(s),
    s,
  );
  s.unverified = unverified.length;
  if (on("g.quote"))
    for (const c of s.registry.claims)
      if (c.fetched) {
        const pf = join(PAGES, `${c.id}.txt`);
        if (!existsSync(pf)) fail.push(`claim ${c.id} marked fetched but no stored page`);
        else if (
          !c.quote ||
          c.quote.trim().length < QUOTE_MIN ||
          c.quote.length > 40 ||
          !readFileSync(pf, "utf8").includes(c.quote)
        )
          fail.push(`claim ${c.id}: quote is not a verbatim substring of the stored page`);
      }
  if ((s as any).snapshot) {
    const v = snapshotVerify((s as any).snapshot.manifest);
    for (const e of v.errs) fail.push(`snapshot changed or unreadable since commit: ${e}`);
    if (v.bound && v.bound.manifest_sha !== (s as any).snapshot.manifest_sha)
      fail.push("snapshot manifest changed since commit");
  }
  for (const m of ideaAuditFails(s, readFileSync(need("report"), "utf8"))) fail.push(m);
  const lg = [...(s.angles ?? []), ...(s.implications ?? [])].filter(
      (x: any) => x.status === "tested" && x.legacy,
    ).length,
    tt = trialsOf(s);
  if (lg)
    warn.push(
      `${lg}/${tt} tested items were registered with --legacy (result before a locked plan): they count as exploration, not as pre-registered tests; say so in the report ("事後登記 ${lg}")`,
    );
  warn.forEach((w) => console.log("WARN:", w));
  s.auditOk = fail.length === 0;
  s.phase = "AUDITED";
  ev(s, "audit", { fail: fail.length });
  save(s);
  if (fail.length) {
    console.log(`FAIL ${fail.length}`);
    fail.forEach((f) => console.log("  -", f));
    process.exit(1);
  }
  console.log("OK");
}