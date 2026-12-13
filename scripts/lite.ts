#!/usr/bin/env bun
/** lite.ts — Lite evidence-core state machine（入口）。Zero deps. State: <scripts dir>/.lite_state.json (override LITE_STATE_FILE).
 *  Gates can be switched off individually: LITE_GATES_OFF="g.quote,g.budget" (for ablation probes).
 *  實作分在 cli_*.ts：見 ARCHITECTURE.md。 */
import { readFileSync, existsSync, mkdirSync, appendFileSync, rmSync, statSync } from "fs";
import { createHash } from "crypto";
import { join, dirname } from "path";
import { steer } from "./ideas_tools.ts";
import { EVENTS, cmdAbort, cmdBatch, cmdFingerprint, cmdFinish, cmdGate, cmdLenses, cmdMetrics, cmdSnapshotCheck, cmdStart, cmdGo } from "./cli_flow.ts";
import { FETCH_BUDGET, cmdAnswer, cmdCapture, cmdCommit, cmdCompute, cmdFetch, cmdFinal, cmdNegative, cmdResolve, cmdSources } from "./cli_evidence.ts";
import { LOCK, LiteError, OFF, STATE, die, load, peekState, save } from "./cli_core.ts";
import { cmdAgenda, cmdAngle, cmdImplication, cmdInsight, cmdNext, cmdPower, cmdProbe, cmdSkeleton, cmdSurprise } from "./cli_explore.ts";
import { cmdAudit } from "./cli_audit.ts";
import { cmdConfidenceAdjust, cmdIdeasCalib, cmdIdeasSteer, cmdLedgerAdd, cmdLedgerReport, cmdPCalibrate } from "./cli_ledger.ts";
import { cmdCreate, cmdIdea, cmdIdeaResult, cmdIdeaRm, cmdIdeas, cmdIdeasHtml, cmdIdeasResultsFrom, cmdInventory } from "./cli_ideas.ts";
import { cmdIdeaDeepTest, cmdIdeaDiagnose, cmdIdeaScreen, cmdIdeasBudget, cmdIdeasFreeze, cmdIdeasGap, cmdIdeasNext, cmdIdeasPower, cmdIdeasQuality, cmdIdeasRound, cmdIdeasTemplate } from "./cli_ideas_quality.ts";
import { cmdOverfitDsr, cmdOverfitPbo } from "./cli_overfit.ts";
import { cmdDiscoverExplain } from "./cli_explain.ts";
import { cmdMapTemplate, cmdMapCheck, cmdMapRender } from "./cli_map.ts";
import { cmdVersion, cmdMigrate, cmdSelfcheck } from "./cli_release.ts";
import { cmdDecisionLog, cmdDecisionDue, cmdDecisionClose, cmdDecisionReport } from "./cli_decisions.ts";
import { cmdIntakeTemplate, cmdIntakeCheck, cmdIntakeRender, cmdIntakeApply } from "./cli_intake.ts";
import { cmdBriefTemplate, cmdBriefCheck, cmdBriefRender, cmdDecisionMix, cmdBriefSensitivity } from "./cli_brief.ts";
import { cmdAnswerTemplate, cmdAnswerCheck, cmdAnswerRender } from "./cli_answer.ts";
import { cmdBoardTemplate, cmdBoardCheck, cmdBoardRender } from "./cli_board.ts";
import { cmdIdeasReport } from "./cli_report.ts";
import { cmdForecastTemplate, cmdForecastSeal, cmdForecastCheck, cmdForecastResolve, cmdForecastScore } from "./cli_forecast.ts";
import { cmdIdeasDiscover, cmdIdeasImport, cmdIdeasRunCsv, cmdTsDiscover } from "./cli_discover.ts";
export { LENSES, LENS_HINT, freshness, calc } from "./cli_core.ts";
export { rootDomain, htmlToText } from "./cli_evidence.ts";
export { route, tokenize } from "./cli_flow.ts";
export { CREATIVE, CREATIVE_HINT } from "./cli_ideas.ts";
export { auditReport } from "./cli_audit.ts";

export const cmds: Record<string, () => void> = {
  "--start": cmdStart,
  "--commit": cmdCommit,
  "--capture": cmdCapture,
  "--fetch": cmdFetch,
  "--negative": cmdNegative,
  "--resolve": cmdResolve,
  "--audit": cmdAudit,
  "--finish": cmdFinish,
  "--compute": cmdCompute,
  "--final": cmdFinal,
  "--angle": cmdAngle,
  "--implication": cmdImplication,
  "--surprise": cmdSurprise,
  "--agenda": cmdAgenda,
  "--power": cmdPower,
  "--probe": cmdProbe,
  "--insight": cmdInsight,
  "--skeleton": cmdSkeleton,
  "--batch": cmdBatch,
  "--snapshot-check": cmdSnapshotCheck,
  "--idea": cmdIdea,
  "--idea-diagnose": cmdIdeaDiagnose,
  "--ideas-budget": cmdIdeasBudget,
  "--ideas-power": cmdIdeasPower,
  "--ideas-calib": cmdIdeasCalib,
  "--ideas-next": cmdIdeasNext,
  "--ideas-quality": cmdIdeasQuality,
  "--ledger-add": cmdLedgerAdd,
  "--ledger-report": cmdLedgerReport,
  "--confidence-adjust": cmdConfidenceAdjust,
  "--ideas-steer": cmdIdeasSteer,
  "--ideas-template": cmdIdeasTemplate,
  "--ideas-import": cmdIdeasImport,
  "--ideas-run-csv": cmdIdeasRunCsv,
  "--ideas-discover": cmdIdeasDiscover,
  "--discover-explain": cmdDiscoverExplain,
  "--go": cmdGo,
  "--map-template": cmdMapTemplate,
  "--map-check": cmdMapCheck,
  "--map-render": cmdMapRender,
  "--brief-template": cmdBriefTemplate,
  "--brief-check": cmdBriefCheck,
  "--brief-render": cmdBriefRender,
  "--decision-mix": cmdDecisionMix,
  "--brief-sensitivity": cmdBriefSensitivity,
  "--decision-log": cmdDecisionLog,
  "--decision-due": cmdDecisionDue,
  "--decision-close": cmdDecisionClose,
  "--decision-report": cmdDecisionReport,
  "--version": cmdVersion,
  "--migrate": cmdMigrate,
  "--selfcheck": cmdSelfcheck,
  "--intake-template": cmdIntakeTemplate,
  "--intake-check": cmdIntakeCheck,
  "--intake-render": cmdIntakeRender,
  "--intake-apply": cmdIntakeApply,
  "--answer-template": cmdAnswerTemplate,
  "--answer-check": cmdAnswerCheck,
  "--answer-render": cmdAnswerRender,
  "--ideas-report": cmdIdeasReport,
  "--board-template": cmdBoardTemplate,
  "--board-check": cmdBoardCheck,
  "--board-render": cmdBoardRender,
  "--forecast-template": cmdForecastTemplate,
  "--forecast-seal": cmdForecastSeal,
  "--forecast-check": cmdForecastCheck,
  "--forecast-resolve": cmdForecastResolve,
  "--forecast-score": cmdForecastScore,
  "--ts-discover": cmdTsDiscover,
  "--overfit-dsr": cmdOverfitDsr,
  "--overfit-pbo": cmdOverfitPbo,
  "--idea-deep-test": cmdIdeaDeepTest,
  "--inventory": cmdInventory,
  "--ideas-gap": cmdIdeasGap,
  "--p-calibrate": cmdPCalibrate,
  "--idea-screen": cmdIdeaScreen,
  "--ideas-round": cmdIdeasRound,
  "--ideas-freeze": cmdIdeasFreeze,
  "--idea-result": cmdIdeaResult,
  "--idea-rm": cmdIdeaRm,
  "--ideas-results-from": cmdIdeasResultsFrom,
  "--create": cmdCreate,
  "--ideas-html": cmdIdeasHtml,
  "--ideas": cmdIdeas,
  "--fingerprint": cmdFingerprint,
  "--lenses": cmdLenses,
  "--next": cmdNext,
  "--answer": cmdAnswer,
  "--gate": cmdGate,
  "--metrics": cmdMetrics,
  "--abort": cmdAbort,
  "--sources": cmdSources,
  "--status": () => console.log(JSON.stringify((({ registry, ...x }) => x)(load()), null, 1)),
};
function acquire() {
  mkdirSync(dirname(STATE), { recursive: true });
  const wait = Number(process.env.LITE_LOCK_WAIT_MS ?? 5000),
    t0 = Date.now();
  for (;;) {
    try {
      mkdirSync(LOCK);
      return;
    } catch (e: any) {
      if (e.code !== "EEXIST") return;
      try {
        if (Date.now() - statSync(LOCK).mtimeMs > 30000) {
          rmSync(LOCK, { recursive: true, force: true });
          continue;
        }
      } catch {}
      if (Date.now() - t0 > wait)
        die("E90", "state is locked by another lite.ts process (stale locks clear after 30s)");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}
async function run(name: string) {
  if (name === "--batch") {
    try {
      cmdBatch();
    } catch (e) {
    if (e instanceof LiteError) {
        console.error(`ERROR ${e.code}: ${e.message}`);
        process.exit(1);
      }
      throw e;
    }
    return;
  } // children take the state lock themselves
  const f = cmds[name];
  if (!f) {
    console.error("ERROR E00: commands: " + Object.keys(cmds).join(" "));
    process.exit(1);
  }
  const before = peekState();
  let ok = true,
    code: string | undefined,
    exit = 0;
  const origExit = process.exit; // audit uses exit(1) for FAIL; capture it so the event is still logged
  (process as any).exit = (c?: number) => {
    throw Object.assign(new Error("exit"), { exitCode: c ?? 0 });
  };
  const needsLock = ![
    "--status",
    "--metrics",
    "--gate",
    "--sources",
    "--agenda",
    "--next",
    "--lenses",
    "--probe",
    "--fingerprint",
    "--overfit-dsr",
    "--overfit-pbo",
    "--discover-explain",
    "--go",
    "--map-template",
    "--map-check",
    "--map-render",
    "--brief-template",
    "--brief-check",
    "--brief-render",
    "--decision-mix",
    "--brief-sensitivity",
    "--decision-log",
    "--decision-due",
    "--decision-close",
    "--decision-report",
    "--version",
    "--migrate",
    "--selfcheck",
    "--intake-template",
    "--intake-check",
    "--intake-render",
    "--intake-apply",
    "--answer-template",
    "--answer-check",
    "--answer-render",
    "--board-template",
    "--board-check",
    "--board-render",
    "--forecast-template",
    "--forecast-seal",
    "--forecast-check",
    "--forecast-resolve",
    "--forecast-score",
  ].includes(name);
  let locked = false;
  try {
    if (needsLock) {
      acquire();
      locked = true;
    }
    await f();
  } catch (e: any) {
    ok = false;
    if (e?.liteCode && !(e instanceof LiteError)) e = new LiteError(e.liteCode, e.message);
    if (e instanceof LiteError) {
      code = e.code;
      console.error(`ERROR ${e.code}: ${e.message}`);
      exit = 1;
    } else if (e?.message === "exit") {
      exit = e.exitCode;
      if (exit === 0) ok = true;
      else code = "AUDIT_FAIL";
    } else {
      ok = false;
      code = "INTERNAL";
      exit = 1;
      console.error(`ERROR INTERNAL: ${e?.message ?? e}`);
    }
  }
  (process as any).exit = origExit;
  const unlock = () => {
    if (locked) rmSync(LOCK, { recursive: true, force: true });
  };
  const readOnly = [
    "--status",
    "--metrics",
    "--gate",
    "--sources",
    "--start",
    "--agenda",
    "--next",
    "--lenses",
    "--probe",
    "--fingerprint",
    "--overfit-dsr",
    "--overfit-pbo",
    "--discover-explain",
    "--go",
    "--map-template",
    "--map-check",
    "--map-render",
    "--brief-template",
    "--brief-check",
    "--brief-render",
    "--decision-mix",
    "--brief-sensitivity",
    "--decision-log",
    "--decision-due",
    "--decision-close",
    "--decision-report",
    "--version",
    "--migrate",
    "--selfcheck",
    "--intake-template",
    "--intake-check",
    "--intake-render",
    "--intake-apply",
    "--answer-template",
    "--answer-check",
    "--answer-render",
    "--board-template",
    "--board-check",
    "--board-render",
    "--forecast-template",
    "--forecast-seal",
    "--forecast-check",
    "--forecast-resolve",
    "--forecast-score",
  ].includes(name);
  if (!readOnly && existsSync(STATE)) {
    try {
      const st = JSON.parse(readFileSync(STATE, "utf8"));
      st.errStreak = ok ? 0 : (st.errStreak ?? 0) + 1;
      save(st);
      if (!ok && st.errStreak >= 3)
        console.error(
          `NOTE: ${st.errStreak} failed commands in a row; re-read the error, fix the cause, or --abort --reason "..."`,
        );
    } catch {}
  }
  const after = peekState();
  const argsHash = createHash("sha256").update(process.argv.slice(3).join("\u0000")).digest("hex").slice(0, 10);
  if (name !== "--metrics" && name !== "--status" && name !== "--gate") {
    mkdirSync(dirname(EVENTS), { recursive: true });
    const seq = existsSync(EVENTS) ? readFileSync(EVENTS, "utf8").split("\n").filter(Boolean).length + 1 : 1;
    appendFileSync(
      EVENTS,
      JSON.stringify({
        seq,
        ts: new Date().toISOString(),
        from: before?.phase ?? null,
        event: name,
        argsHash,
        ok,
        code,
        to: after?.phase ?? null,
        gatesOff: [...OFF],
        budget: after ? `${after.fetches}/${FETCH_BUDGET}` : null,
        terminal: after?.terminal,
      }) + "\n",
    );
  }
  unlock();
  process.exit(exit);
}
if (process.argv[1]?.endsWith("lite.ts")) run(process.argv[2] ?? "");