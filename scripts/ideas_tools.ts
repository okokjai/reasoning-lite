// ideas_tools.ts — 對外門面（facade）：保持既有 import 路徑不變。實作請看 ARCHITECTURE.md。
export { mulberry32, mean, diffStat, permP, tsMaxT, zTwoSided } from "./stats.ts";
export { parseCsv, compile } from "./data.ts";
export { redundancy } from "./redundancy.ts";
export { refineRule } from "./expand.ts";
export { runCsv } from "./runcsv.ts";
export type { IdeaSpec, Opts } from "./types.ts";
export * from "./ledger.ts";
