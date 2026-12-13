// 資料層：CSV 解析、規則字串編譯。無統計。
export function parseCsv(txt: string): { cols: string[]; rows: Record<string, any>[] } {
  const lines = txt.split(/\r?\n/).filter((l) => l.length);
  if (lines.length < 2) throw Object.assign(new Error("CSV 至少需要標題列加一列資料（目前讀到 " + lines.length + " 行）"), { liteCode: "E106" });
  const split = (l: string) => {
    const o: string[] = [];
    let cur = "",
      q = false;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (c === '"') {
        if (q && l[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = !q;
      } else if (c === "," && !q) {
        o.push(cur);
        cur = "";
      } else cur += c;
    }
    o.push(cur);
    return o;
  };
  const cols = split(lines[0]).map((s) => s.trim());
  const rows = lines.slice(1).map((l) => {
    const v = split(l);
    const r: Record<string, any> = {};
    cols.forEach((c, i) => {
      const x = v[i]?.trim();
      r[c] = x !== undefined && x !== "" && Number.isFinite(Number(x)) ? Number(x) : x;
    });
    return r;
  });
  return { cols, rows };
}
export function compile(expr: string, cols: string[]): (r: any) => boolean {
  const f = new Function("r", `with(r){ return !!(${expr}); }`) as any;
  return (r: any) => {
    try {
      return f(r);
    } catch {
      return false;
    }
  };
}
