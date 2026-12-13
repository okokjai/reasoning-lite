// cli_evidence.ts — 證據指令：--commit/--capture/--fetch/--resolve/--negative/--compute/--answer/--final/--sources 與抓頁、引文、來源檢查。
// （自動由 lite.ts 機械式拆出；行為不變。架構說明見 ARCHITECTURE.md）
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { createHash } from "crypto";
import { join } from "path";
import { NUM_RE, PAGES, QUOTE_MIN, TAG_AFTER, TIME_RE, arg, calc, close, die, ev, isShort, load, lockHash, need, norm10, nowMs, nums, on, readTiers, save, snapshotVerify, sourceValues } from "./cli_core.ts";
import type { Claim, Registry, State } from "./cli_core.ts";

export const FETCH_BUDGET = 3; // a quote shorter than this (after trim) is trivially a substring of any page
const EVIDENCE_FIELDS = [
  "tier",
  "source",
  "domain",
  "quote",
  "date",
  "fetched",
  "negative_query",
  "negative_finding",
  "fetched_by",
  "page_sha256",
  "final_url",
] as const;
const PREFLIGHT_KEYS = ["power_first", "strong_defined", "collinearity", "lean_vs_proof", "no_loosening"];
const traceable = (v: number, vals: number[]) =>
  vals.some((p) => [p, p / 100, p / 1000, p * 100, p * 1000, 1 - p / 100, 100 - p].some((x) => close(v, x)));

const SLD = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "co.jp",
  "com.cn",
  "gov.cn",
  "com.hk",
  "gov.hk",
  "edu.hk",
]);
export function rootDomain(url: string): string {
  const h = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  const p = h.split(".");
  if (p.length <= 2) return h;
  return SLD.has(p.slice(-2).join(".")) ? p.slice(-3).join(".") : p.slice(-2).join(".");
}
function tierFor(host: string, map: Record<string, number>): { tier: number; entry?: string } {
  const parts = host
    .toLowerCase()
    .replace(/^www\./, "")
    .split(".");
  for (let i = 0; i < parts.length; i++) {
    const cand = parts.slice(i).join(".");
    if (map[cand] !== undefined) return { tier: map[cand], entry: cand };
  }
  return { tier: 3 };
}
function validDate(d: string | undefined): void {
  if (
    d !== undefined &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(d) ||
      isNaN(Date.parse(d)) ||
      new Date(Date.parse(d)).toISOString().slice(0, 10) !== d ||
      Date.parse(d) > nowMs() + 864e5)
  )
    die("E28", "--date must be a real YYYY-MM-DD, not in the future");
}
function checkQuote(quote: string, page: string) {
  if (!on("g.quote")) return;
  if (quote.length > 40) die("E24", "quote too long (<=40 chars)");
  if (quote.trim().length < QUOTE_MIN) die("E24", `quote too short (>=${QUOTE_MIN} chars after trim)`);
  if (!page.includes(quote)) die("E25", "quote not a verbatim substring of the captured page");
}
export function cmdCommit() {
  const s = load();
  if (s.phase !== "ROUTED") die("E10", `commit only from ROUTED (now ${s.phase})`);
  if (s.route !== "open" && on("g.routeOpen"))
    die("E11", `route=${s.route}; registry only for open route (override: LITE_GATES_OFF=g.routeOpen)`);
  const r: Registry = JSON.parse(readFileSync(need("file"), "utf8"));
  const errs: string[] = [];
  if (on("g.commitShape")) {
    if ((r.hypotheses ?? []).length < 2) errs.push("need >=2 hypotheses");
    for (const h of r.hypotheses ?? []) if (!h.falsify_if?.trim()) errs.push(`${h.id}: falsify_if empty`);
    if (!(r.hypotheses ?? []).some((h) => h.is_rival_explanation)) errs.push("need >=1 is_rival_explanation");
    const n = (r.claims ?? []).length;
    if (n < 3 || n > 5) errs.push(`claims must be 3-5 (got ${n})`);
    if (!(r.claims ?? []).some((c) => c.key)) errs.push("need >=1 key claim (weakest/most decisive)");
    for (const c of r.claims ?? [])
      if (!["C3", "C4", "C5"].includes(c.class)) errs.push(`${c.id}: class must be C3/C4/C5`);
    if (!r.unlisted_failure_mode?.trim()) errs.push("unlisted_failure_mode empty (write '經檢查無' + scope if none)");
  }
  if (on("g.noPrefill")) {
    for (const c of r.claims ?? []) {
      const pre = EVIDENCE_FIELDS.filter((f) => {
        const v = (c as any)[f];
        return v !== undefined && v !== "" && v !== false && v !== null;
      });
      if (pre.length)
        errs.push(
          `${c.id}: evidence fields must not be pre-filled at commit (${pre.join(",")}); --capture/--negative set them`,
        );
    }
    for (const h of r.hypotheses ?? []) {
      if (h.status !== undefined && (h.status as string) !== "" && (h.status as string) !== "open")
        errs.push(`${h.id}: status must be set by --resolve after evidence, not at commit`);
      if (h.flip_if?.trim())
        errs.push(`${h.id}: flip_if must be set by --resolve --flip after evidence, not at commit`);
    }
  }
  if (on("g.fresh")) {
    const keys = (r.claims ?? []).filter((c) => c.key);
    for (const c of keys) {
      if (c.time_sensitive === false && c.max_age_days !== undefined)
        errs.push(`${c.id}: time_sensitive:false conflicts with max_age_days`);
      else if (c.time_sensitive !== false && !(typeof c.max_age_days === "number" && c.max_age_days > 0))
        errs.push(
          `${c.id}: key claim must declare max_age_days (>0) or time_sensitive:false (declared now, locked at commit)`,
        );
    }
    if (keys.length && TIME_RE.test(s.question) && keys.every((c) => c.time_sensitive === false))
      errs.push(
        "question looks time-sensitive but every key claim declares time_sensitive:false; at least one key claim needs max_age_days",
      );
  }
  if (r.empirical) {
    // statistical / own-test claims: the pass bar must be numeric, sized and locked BEFORE any result exists
    if (on("g.numFalsify"))
      for (const h of r.hypotheses ?? []) {
        if (!nums(h.falsify_if ?? "").length)
          errs.push(`E14 ${h.id}: empirical falsify_if must contain a numeric threshold`);
        if (!(typeof h.min_n === "number" && h.min_n > 0))
          errs.push(
            `E14 ${h.id}: empirical hypothesis must declare min_n (>0): below it the verdict is 樣本不足, never "holds"`,
          );
      }
    if (on("g.bar"))
      for (const c of r.claims ?? [])
        if (c.key && !(c.bar && nums(c.bar).length))
          errs.push(
            `E15 ${c.id}: key claim in an empirical registry must declare a numeric 'bar' (pass criterion fixed before the test)`,
          );
    if (on("g.power"))
      for (const c of r.claims ?? [])
        if (c.null_claim && !(typeof c.min_detectable === "number" && c.min_detectable > 0))
          errs.push(
            `E16 ${c.id}: a null claim ("no effect found") must declare min_detectable (>0): not detecting is not the same as absent`,
          );
    if (r.explore?.deep && on("g.preflight")) {
      const pf = r.preflight ?? {};
      for (const k of PREFLIGHT_KEYS)
        if ((pf[k] ?? "").trim().length < 8)
          errs.push(
            `E73 preflight.${k} missing: answer the self-reflection checklist BEFORE building (${PREFLIGHT_KEYS.join(", ")})`,
          );
      if ((pf.strong_defined ?? "").trim() && !nums(pf.strong_defined).length)
        errs.push("E73 preflight.strong_defined must define what counts as strong with a number");
    }
    for (const c of r.claims ?? []) {
      if (c.sealed && !c.own_test) errs.push(`E17 ${c.id}: sealed:true applies to own_test claims only`);
      if (c.own_test && c.key && !c.sealed)
        errs.push(`E17 ${c.id}: a key own_test claim must be sealed:true (its evidence is the single sealed run)`);
    }
  }
  if (r.explore) {
    // exploration contract: declared search dimensions + rival explanations of different kinds
    if (!(r.explore.dimensions ?? []).length || (r.explore.dimensions ?? []).length < 3)
      errs.push(
        "E18 explore.dimensions must list >=3 search dimensions (data source, target, signal construction, regime, usage ...)",
      );
    const kinds = new Set(
      (r.hypotheses ?? [])
        .filter((h) => h.is_rival_explanation)
        .map((h) => h.kind)
        .filter(Boolean),
    );
    const need = r.explore.min_rival_kinds ?? 2;
    if (on("g.rivalKinds") && kinds.size < need)
      errs.push(
        `E18 rival explanations must cover >=${need} distinct kinds (field 'kind': data_artifact | regime | selection | multiple_testing | reverse_causality | other); have ${kinds.size}`,
      );
  }
  const snapPath = (r as any).snapshot?.manifest as string | undefined;
  let bound: any;
  if (snapPath) {
    const v = snapshotVerify(snapPath);
    for (const e of v.errs) errs.push(`E21 snapshot: ${e}`);
    bound = v.bound;
  }
  if (errs.length) die("E12", errs.join("; "));
  for (const c of r.claims ?? []) for (const f of EVIDENCE_FIELDS) delete (c as any)[f];
  for (const h of r.hypotheses ?? []) {
    if (!h.status || (h.status as string) === "open") delete h.status;
    if (!h.flip_if) delete h.flip_if;
  }
  s.registry = r;
  (s as any).snapshot = bound;
  s.commitHash = lockHash(r);
  s.tiersHash = readTiers().hash;
  s.phase = "COMMITTED";
  ev(s, "commit", { hash: s.commitHash });
  save(s);
  console.log(
    `committed ${s.commitHash}; falsify_if now locked${bound ? `; data snapshot bound (mcp ${bound.mcp_version}, manifest ${bound.manifest_sha})` : ""}`,
  );
}

function prepEvidence(s: State): Claim {
  if (on("g.order") && !(s.phase === "COMMITTED" || s.phase === "CAPTURING" || s.phase === "AUDITED"))
    die("E20", `capture before commit (phase ${s.phase})`);
  if (!s.registry) die("E13", "no registry (commit first)");
  const c = s.registry.claims.find((x) => x.id === need("claim"));
  if (!c) die("E21", "unknown claim");
  if (on("g.budget") && s.fetches >= FETCH_BUDGET) die("E22", `fetch budget ${FETCH_BUDGET} used`);
  return c;
}
function parseUrl(url: string): URL {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) throw 0;
    return u;
  } catch {
    die("E26", "invalid url (http/https only)");
  }
}
function storeEvidence(
  s: State,
  c: Claim,
  e: {
    url: string;
    final?: string;
    tier: number;
    domain: string;
    quote: string;
    page: string;
    by: "program" | "caller";
  },
) {
  mkdirSync(PAGES, { recursive: true });
  writeFileSync(join(PAGES, `${c.id}.txt`), e.page);
  Object.assign(c, {
    source: e.url,
    final_url: e.final ?? e.url,
    domain: e.domain,
    tier: e.tier,
    quote: e.quote,
    fetched: true,
    fetched_by: e.by,
    page_sha256: createHash("sha256").update(e.page).digest("hex"),
    date: arg("date") ?? c.date,
  });
  s.fetches++;
  s.phase = "CAPTURING";
  s.auditOk = false;
  save(s);
  console.log(
    `${e.by === "program" ? "fetched" : "captured"} ${c.id} tier${e.tier} ${e.domain} by=${e.by} (fetches ${s.fetches}/${FETCH_BUDGET})`,
  );
}
export function cmdCapture() {
  // caller-attested page: tier is capped by the whitelist and the claim is marked fetched_by=caller
  const s = load();
  const c = prepEvidence(s);
  const url = need("url");
  const u = parseUrl(url);
  const tier = Number(need("tier"));
  if (![1, 2, 3, 4].includes(tier)) die("E23", "tier 1-4");
  const pageFile = need("pageFile");
  if (!existsSync(pageFile)) die("E27", `pageFile not found: ${pageFile}`);
  const page = readFileSync(pageFile, "utf8");
  const quote = need("quote");
  checkQuote(quote, page);
  validDate(arg("date"));
  const wl = tierFor(u.hostname, readTiers().map);
  const eff = Math.max(tier, wl.tier);
  if (eff !== tier)
    console.log(
      `NOTE: tier ${tier} declared, whitelist gives ${wl.tier}${wl.entry ? ` (${wl.entry})` : " (unlisted)"}; using ${eff}`,
    );
  storeEvidence(s, c, { url, tier: eff, domain: wl.entry ?? rootDomain(url), quote, page, by: "caller" });
}
const PRIVATE_RE = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i;
async function guardHost(host: string) {
  if (process.env.LITE_ALLOW_PRIVATE === "1") return;
  const { lookup } = await import("node:dns/promises");
  let addrs: { address: string }[];
  try {
    addrs = await lookup(host, { all: true });
  } catch {
    die("E92", `cannot resolve ${host}`);
  }
  for (const a of addrs)
    if (PRIVATE_RE.test(a.address) || a.address === "::")
      die("E91", `${host} resolves to a private/loopback address (${a.address}); blocked`);
}
export function htmlToText(h: string): string {
  return h
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}
export async function cmdFetch() {
  // the program fetches the page itself: tier comes from the whitelist, domain from the final URL
  const s = load();
  const c = prepEvidence(s);
  let url = need("url");
  parseUrl(url);
  const quoteRaw = need("quote").replace(/\s+/g, " ");
  validDate(arg("date"));
  let res: Response | undefined,
    hops = 0;
  for (;;) {
    const u = parseUrl(url);
    await guardHost(u.hostname);
    try {
      res = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
        headers: { "user-agent": "lite.ts/1 (+evidence fetch)" },
      });
    } catch (e: any) {
      die("E92", `fetch failed: ${e?.message ?? e}`);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      if (++hops > 5) die("E92", "too many redirects");
      url = new URL(res.headers.get("location")!, url).toString();
      continue;
    }
    break;
  }
  if (!res.ok) die("E92", `http ${res.status} for ${url}`);
  const ct = (res.headers.get("content-type") ?? "").toLowerCase();
  if (!/^(text\/(html|plain|xml)|application\/(xhtml\+xml|xml|json))/.test(ct))
    die(
      "E91",
      `unsupported content-type '${ct || "none"}' (PDF etc.: use --capture with a pageFile; it is then caller-attested)`,
    );
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > 2_000_000) die("E91", "page larger than 2 MB");
  const raw = new TextDecoder("utf-8").decode(buf);
  const text = /html/.test(ct) ? htmlToText(raw) : raw.replace(/\s+/g, " ").trim();
  checkQuote(quoteRaw, text);
  const f = new URL(url);
  const wl = tierFor(f.hostname, readTiers().map);
  storeEvidence(s, c, {
    url: need("url"),
    final: url,
    tier: wl.tier,
    domain: wl.entry ?? rootDomain(url),
    quote: quoteRaw,
    page: text,
    by: "program",
  });
}

export function cmdResolve() {
  const s = load();
  if (!["CAPTURING", "AUDITED"].includes(s.phase))
    die("E31", `resolve only after evidence is captured (phase ${s.phase})`);
  if (!s.registry) die("E13", "no registry (commit first)");
  const h = s.registry.hypotheses.find((x) => x.id === need("hyp"));
  if (!h) die("E32", "unknown hypothesis");
  const st = need("status");
  if (st !== "selected" && st !== "rejected") die("E33", "status must be selected|rejected");
  h.status = st;
  const f = arg("flip");
  if (f) h.flip_if = f;
  s.phase = "CAPTURING";
  s.auditOk = false;
  save(s);
  console.log(`${h.id} -> ${st}`);
}
export function cmdFinal() {
  // sealed final run: ONE result per sealed claim, recorded once, cannot be re-run or replaced
  const s = load();
  if (!s.registry) die("E13", "no registry (commit first)");
  if (!s.registry.empirical) die("E95", "--final is for empirical registries only");
  if (!["COMMITTED", "CAPTURING", "AUDITED"].includes(s.phase)) die("E30", `phase ${s.phase}`);
  const c = s.registry.claims.find((x) => x.id === need("claim"));
  if (!c) die("E21", "unknown claim");
  if (!c.sealed) die("E95", `${c.id} is not declared sealed:true at commit`);
  const none = arg("none");
  if (none !== undefined) {
    if (none.trim().length < 8) die("E98", "--none needs a reason (>= 8 chars): why there was nothing to seal");
    if (s.finals?.[c.id]) die("E96", `sealed final already recorded for ${c.id}`);
    (s.finals ??= {})[c.id] = {
      result: `無倖存者，未執行封存：${none}`,
      ts: new Date().toISOString(),
      none: true,
    } as any;
    s.phase = "CAPTURING";
    s.auditOk = false;
    save(s);
    console.log(`sealed final for ${c.id}: nothing to seal (recorded; this claim can be graded at most 假設)`);
    return;
  }
  const result = need("result");
  if (!result.trim() || !nums(result).length)
    die("E98", "--result must state the result with at least one number (verbatim from the single sealed run)");
  if (s.finals?.[c.id])
    die("E96", `sealed final already run for ${c.id}; the final test runs once and the result cannot be replaced`);
  const pv = arg("p");
  if (pv !== undefined && !(parseFloat(pv) > 0 && parseFloat(pv) <= 1)) die("E98", "--p must be in (0,1]");
  (s.finals ??= {})[c.id] = { result, ts: new Date().toISOString(), p: pv !== undefined ? parseFloat(pv) : undefined };
  s.phase = "CAPTURING";
  s.auditOk = false;
  save(s);
  console.log(`sealed final recorded for ${c.id}`);
}
export function cmdNegative() {
  const s = load();
  if (!["CAPTURING", "COMMITTED", "AUDITED"].includes(s.phase)) die("E30", `phase ${s.phase}`);
  if (!s.registry) die("E13", "no registry (commit first)");
  const c = s.registry.claims.find((x) => x.id === need("claim"));
  if (!c) die("E21", "unknown claim");
  const nq = need("query"),
    nf = need("finding");
  if (!nq.trim() || !nf.trim())
    die("E29", "--query and --finding must be non-blank (write 未找到 if nothing was found)");
  c.negative_query = nq;
  c.negative_finding = nf;
  s.phase = "CAPTURING";
  s.auditOk = false;
  ev(s, "negative", { claim: c.id });
  save(s);
  console.log("negative query recorded");
}
const agree = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

export function cmdCompute() {
  const s = load();
  if (s.phase === "FINISHED") die("E60", "already finished");
  const label = need("label"),
    method = need("method"),
    v = calc(need("expr"));
  const assume = arg("assume");
  if (assume !== undefined && !assume.trim()) die("E69", "--assume needs a reason");
  if (s.route === "open" && on("g.provenance")) {
    const vals = sourceValues(s.registry, s.question, s.computes, s.assumed);
    const bad = nums(need("expr")).filter((n) => !isShort(n) && !traceable(parseFloat(n), vals));
    if (bad.length && assume === undefined)
      die(
        "E69",
        `literal(s) ${bad.join(", ")} in the expression are not traceable to a captured quote, negative finding, date, the question or an earlier compute; add --assume "<reason>" to mark this result as an assumption (it then cannot source report numbers)`,
      );
  }
  if (assume !== undefined) (s.assumed ??= {})[label] = true;
  const norm = need("expr").replace(/\s+/g, "");
  const ex = ((s.exprs ??= {})[label] ??= {});
  if (on("g.dualCompute"))
    for (const [m2, e2] of Object.entries(ex))
      if (m2 !== method && e2 === norm)
        die("E68", `method '${method}' has the same expression as '${m2}'; two methods must differ`);
  ex[method] = norm;
  (s.computes ??= {})[label] ??= {};
  s.computes[label][method] = v;
  s.auditOk = false;
  if (s.phase === "AUDITED" && s.route !== "medium") s.phase = "CAPTURING";
  save(s);
  console.log(`${label}[${method}] = ${v}`);
}
export function cmdAnswer() {
  const s = load();
  if (s.route !== "closed") die("E66", `--answer is for the closed route only (route=${s.route})`);
  if (s.phase === "FINISHED") die("E60", "already finished");
  const label = need("label");
  const m = s.computes?.[label] ?? {};
  const ks = Object.keys(m);
  if (on("g.dualCompute")) {
    if (ks.length < 2) die("E64", `closed answer needs >=2 different methods for '${label}' (have ${ks.length})`);
    for (let a = 0; a < ks.length; a++)
      for (let b = a + 1; b < ks.length; b++)
        if (!agree(m[ks[a]], m[ks[b]]))
          die("E65", `methods disagree on '${label}': ${ks.map((k) => `${k}=${m[k]}`).join(", ")}`);
  }
  if (s.route === "closed") {
    s.phase = "FINISHED";
    s.terminal = "COMPUTED_AGREED";
    save(s);
  }
  console.log(`answer ${label} = ${m[ks[0]]}`);
}
export function cmdSources() {
  const s = load();
  const text = readFileSync(need("report"), "utf8");
  const rows: string[] = [];
  const srcs: [string, string][] = [];
  for (const c of s.registry?.claims ?? []) {
    for (const f of ["quote", "negative_finding"] as const)
      if (c[f]) for (const n of nums(c[f]!)) srcs.push([norm10(parseFloat(n)), `${c.id}.${f}@${c.domain ?? "?"}`]);
    if (c.date) for (const n of nums(c.date)) srcs.push([norm10(parseFloat(n)), `${c.id}.date`]);
  }
  for (const n of nums(s.question)) srcs.push([norm10(parseFloat(n)), "question"]);
  for (const [l, m] of Object.entries(s.computes ?? {}))
    if (!s.assumed?.[l])
      for (const [k, v] of Object.entries(m)) {
        for (const x of [v, +v.toFixed(4), +v.toFixed(2)]) srcs.push([norm10(x), `compute:${l}/${k}`]);
      }
  text.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(NUM_RE)) {
      const n = m[0].replace(/,/g, "");
      if (isShort(n)) continue;
      const hit = srcs.filter(([x]) => x === norm10(parseFloat(n))).map(([, w]) => w);
      const tagged = TAG_AFTER.test(line.slice(m.index! + m[0].length));
      rows.push(`L${i + 1}\t${n}\t${hit.length ? [...new Set(hit)].join(",") : tagged ? "tagged" : "UNSOURCED"}`);
    }
  });
  console.log(rows.join("\n") || "(no numbers >2 digits)");
}