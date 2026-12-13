#!/usr/bin/env python3
"""discover_panel.py — 面板版自動發現：同時用很多資產（獨立資料更多）搜尋可預測未來報酬的特徵。
兩種模式：ts = 每個資產自己的時間序列相關，跨資產取平均；xs = 每天的橫斷面排序相關（IC），跨日取平均。
流程與 discover.py 相同：發現期（循環位移 + 最大值校正，所有資產用同一個位移以保留跨資產相依）→ 確認期 → 封存期只跑一次；
並附「陽性對照」：已知的 30 日動量有沒有被找回來，用來判斷引擎在真實資料上到底看不看得見。"""
import argparse, glob, hashlib, json, os
import numpy as np, pandas as pd
from scipy.stats import rankdata, norm

WD = (1, 3, 7, 14, 30, 60, 90); WV = (7, 30, 90); LAGS = (0, 3, 7)
def feats_one(px):
    lp = np.log(px); r = lp.diff(); out = {}
    for w in WD: out[f"mom{w}"] = lp.diff(w)
    for w in WV: out[f"vol{w}"] = r.rolling(w).std()
    for w in (30, 90): out[f"z{w}"] = (lp - lp.rolling(w).mean()) / lp.rolling(w).std()
    out["dd90"] = lp - lp.rolling(90).max(); out["du90"] = lp - lp.rolling(90).min()
    res = {}
    for k, s in out.items():
        for l in LAGS: res[f"{k}|lag{l}"] = s.shift(l)
    return pd.DataFrame(res)

def load_prices(dirs, start, end, min_cover=0.97):
    P = {}
    for d in dirs:
        for f in sorted(glob.glob(os.path.join(d, "*.csv"))):
            nm = os.path.basename(f)[:-4]; x = pd.read_csv(f, low_memory=False); x["time"] = pd.to_datetime(x["time"], utc=True).dt.tz_localize(None).dt.normalize(); x = x.drop_duplicates("time").set_index("time")
            cs = [c for c in ("PriceUSD", "ReferenceRateUSD") if c in x]
            if not cs: continue
            c = max(cs, key=lambda c: pd.to_numeric(x[c], errors="coerce").notna().sum()); s = pd.to_numeric(x[c], errors="coerce"); s = s[s > 0].dropna()
            if nm in P: s = pd.concat([P[nm], s]); s = s[~s.index.duplicated(keep="last")].sort_index()
            P[nm] = s
    idx = pd.date_range(start, end); out = {}
    for nm, s in P.items():
        r = s.reindex(idx)
        if r.notna().mean() >= min_cover: out[nm] = r.interpolate(limit=3)
    return out

def rs(M, axis=0):
    R = rankdata(M, axis=axis); R = R - R.mean(axis=axis, keepdims=True); n = np.sqrt((R ** 2).sum(axis=axis, keepdims=True)); return R / np.where(n == 0, 1, n)

def shifts(n, smin, B, rng):  # exhaustive circular shifts when B covers them all (exact, no sampling noise)
    allv = np.arange(smin, n - smin)
    return allv if B >= len(allv) else rng.choice(allv, B, replace=False)
class Panel:
    def __init__(self, prices, h, mode):
        self.h = h; self.mode = mode; names = list(prices); F = {}; Y = {}
        for nm in names:
            F[nm] = feats_one(prices[nm]); Y[nm] = np.log(prices[nm].shift(-h) / prices[nm])
        self.names = names; self.fn = list(F[names[0]].columns)
        A = np.stack([F[nm].values for nm in names]); T = np.stack([Y[nm].values for nm in names])  # J x n x m, J x n
        ok = np.isfinite(A).all(axis=(0, 2)) & np.isfinite(T).all(axis=0); self.dates = prices[names[0]].index[ok]; self.A = A[:, ok, :]; self.T = T[:, ok]
        if mode == "xs": self.T = self.T - self.T.mean(axis=0, keepdims=True)
    def window(self, a, b):
        A = self.A[:, a:b, :]; T = self.T[:, a:b]; J, n, m = A.shape
        if self.mode == "ts":
            Fz = np.stack([rs(A[j], 0) for j in range(J)]); Yz = np.stack([rs(T[j], 0) for j in range(J)]); return Fz, Yz   # J x n x m, J x n
        Fz = np.stack([rs(A[:, t, :], 0) for t in range(n)], axis=1); Yz = np.stack([rs(T[:, t], 0) for t in range(n)], axis=1)  # J x n x m (rank across coins per date)
        return Fz, Yz
    def stat(self, Fz, Yz):
        J, n, m = Fz.shape
        return (np.einsum("jnm,jn->m", Fz, Yz) / J) if self.mode == "ts" else (np.einsum("jnm,jn->m", Fz, Yz) / n)
    def maxT(self, Fz, Yz, B, rng, smin, null="shift"):
        J, n, m = Fz.shape; r = self.stat(Fz, Yz)
        if null == "label":  # permute asset labels of the target (consistent over time): tests PERSISTENT cross-asset differences; power is limited by the number of assets
            B = min(B, 2000); R = np.empty((B, m))
            for i in range(B): R[i] = self.stat(Fz, Yz[rng.permutation(J)])
        else:
            sh = shifts(n, smin, B, rng); B = len(sh); R = np.empty((B, m))
            for i, s in enumerate(sh): R[i] = self.stat(Fz, np.roll(Yz, s, axis=1))
        mx = np.abs(R).max(1); p = (1 + (mx[None, :] >= np.abs(r)[:, None]).sum(1)) / (B + 1); return r, p, mx

def run(P, cfg):
    rng = np.random.default_rng(cfg.get("seed", 1)); h = cfg["h"]; alpha = cfg.get("alpha", 0.05); B = cfg.get("B", 100000); min_r = cfg.get("min_r", 0.02)
    n = len(P.dates); smin = max(2 * h, 30); a = int(n * 0.5); b = int(n * 0.75); wins = [(0, a - h), (a, b - h), (b, n)]
    res = {"mode": P.mode, "h": h, "coins": len(P.names), "rows": n, "windows": [[str(P.dates[x].date()), str(P.dates[y - 1].date())] for x, y in wins], "trials": len(P.fn), "config": {k: cfg.get(k) for k in ("mode", "h", "alpha", "min_r", "B")}}
    Fz, Yz = P.window(*wins[0]); null = cfg.get("null", "shift"); r, p, mx = P.maxT(Fz, Yz, B, rng, smin, null); res["null"] = null; res["null_max_q50"] = float(np.quantile(mx, .5)); res["null_max_q95"] = float(np.quantile(mx, .95))
    sel = np.where((p <= alpha) & (np.abs(r) >= min_r))[0]; found = [{"feature": P.fn[i], "r_disc": float(r[i]), "p_disc": float(p[i]), "i": int(i)} for i in sel]; found.sort(key=lambda d: -abs(d["r_disc"]))
    def stage(win, items, key):
        if not items: return
        Fw, Yw = P.window(*win); J = [it["i"] for it in items]; Fs = Fw[:, :, J]; Pn = Panel.__new__(Panel); Pn.mode = P.mode
        rr, pp, _ = Pn.maxT(Fs, Yw, B, rng, smin, null)
        for it, x, y in zip(items, rr, pp): it["r_" + key] = float(x); it["p_" + key] = float(y); it["pass_" + key] = bool(np.sign(x) == np.sign(it["r_disc"]) and y <= alpha and abs(x) >= min_r * 0.5)
    stage(wins[1], found, "conf"); surv = [f for f in found if f.get("pass_conf")]
    if cfg.get("run_sealed"):
        sp = cfg.get("seal_path")
        if sp and os.path.exists(sp): res["sealed_already_used"] = True
        else:
            stage(wins[2], surv, "sealed")
            if sp: json.dump({"ts": pd.Timestamp.now().isoformat(), "items": [{k: v for k, v in s.items() if k != "i"} for s in surv]}, open(sp, "w"), ensure_ascii=False, indent=1)
    for f in found: f["grade"] = ("已驗證" if f.get("pass_sealed") else "封存未通過（撤回）") if "pass_sealed" in f else ("傾向" if f.get("pass_conf") else "假設（確認期未通過）")
    # positive control: the known 30-day momentum
    kc = [i for i, nm in enumerate(P.fn) if nm.startswith("mom30|lag0")]
    res["positive_control"] = {"feature": "mom30|lag0", "r_disc": float(r[kc[0]]), "p_disc": float(p[kc[0]]), "found": bool(kc[0] in set(sel.tolist())), "applicable": P.mode == "ts"}
    res["findings"] = [{k: v for k, v in f.items() if k != "i"} for f in found]; res["n_found_disc"] = len(sel)
    order = np.argsort(-np.abs(r)); res["near_miss"] = [{"feature": P.fn[i], "r_disc": float(r[i]), "p_disc": float(p[i]), "years_to_confirm_if_true": float(((norm.ppf(.975) + norm.ppf(.8)) / abs(r[i])) ** 2 * h / 365 / max(1, 1)) if abs(r[i]) > 0.005 else None} for i in order[:6] if int(i) not in set(sel.tolist())]
    # persistence diagnostic: if a feature's cross-asset ranking barely changes over time, a circular shift cannot separate persistent differences from time-aligned ones
    def persist(i):
        if P.mode != "xs": return None
        A_ = Fz[:, :, i]; return float(np.mean([np.corrcoef(A_[:, t], A_[:, t + 60])[0, 1] for t in range(0, A_.shape[1] - 60, 20)]))
    for d in res["near_miss"] + res["findings"]:
        j = P.fn.index(d["feature"]); d["rank_persistence_60d"] = persist(j)
        if d["rank_persistence_60d"] is not None and d["rank_persistence_60d"] > 0.7: d["warning"] = "特徵的資產排名很穩定（60 日後仍相似）：時間位移檢定分不開「長期差異」與「時間對齊」，請同時看 --null label"
    res["_i"] = {"Yz": Yz, "mx": mx, "smin": smin, "P": P, "Fz": Fz}
    return res

def power(res, cfg, sims=40, grid=(0.01, 0.02, 0.03, 0.04, 0.06, 0.08, 0.10)):
    rng = np.random.default_rng(cfg.get("seed", 1) + 3); I = res["_i"]; Yz = I["Yz"]; mx = I["mx"]; smin = I["smin"]; J, n = Yz.shape; B = len(mx); alpha = cfg.get("alpha", .05); out = {}; Pn = I["P"]
    for rho in grid:
        hit = 0
        for _ in range(sims):
            if Pn.mode == "ts": X = np.stack([rs(rho * Yz[j] * np.sqrt(n) + np.sqrt(1 - rho ** 2) * rng.standard_normal(n)) for j in range(J)])
            else: X = np.stack([rs(rho * Yz[:, t] * np.sqrt(J) + np.sqrt(1 - rho ** 2) * rng.standard_normal(J)) for t in range(n)], axis=1)
            Fz = X[:, :, None]; r0 = Pn.stat(Fz, Yz)[0]; sh = shifts(n, smin, 200, rng); nul = np.abs([Pn.stat(Fz, np.roll(Yz, s, axis=1))[0] for s in sh])
            m2 = np.maximum(mx[:len(nul)], nul); p = (1 + (m2 >= abs(r0)).sum()) / (len(nul) + 1); hit += (p <= alpha and abs(r0) >= cfg.get("min_r", .02))
        out[rho] = hit / sims
    return {"detect_rate": out, "min_detectable_r": next((r for r in grid if out[r] >= 0.8), None)}

def render(res, pw):
    pc = res["positive_control"]; L = [f"# 面板自動發現（{res['mode']}／{res.get('null','shift')} 虛無，h={res['h']}，{res['coins']} 個資產，{res['rows']} 天）", "", f"- 窗口（發現／確認／封存）：{res['windows']}", f"- **嘗試次數 {res['trials']}**；純噪音下最大統計量第 95 百分位 {res['null_max_q95']:.4f}"]
    if pw: L.append("- 偵測力：" + (f"最小可偵測平均相關約 **{pw['min_detectable_r']:.2f}**（80%）" if pw["min_detectable_r"] else "格點內達不到 80%") + "（" + "、".join(f"{k:.2f}:{v:.0%}" for k, v in pw["detect_rate"].items()) + "）")
    L.append(f"- 陽性對照（已知 30 日動量，時間序列訊號）：r={pc['r_disc']:.4f}，校正 p={pc['p_disc']:.3f}，**{'被引擎找回' if pc['found'] else '沒有被引擎找回'}**" if pc.get("applicable") else "- 陽性對照：橫斷面模式不適用（已知動量是時間序列訊號，請用 --mode ts）")
    L += ["", "| 發現 | 發現期 r | 確認期 r | 封存期 r | 等級 |", "|---|---|---|---|---|"]
    for f in res["findings"]: L.append(f"| {f['feature']} | {f['r_disc']:.4f} | {f.get('r_conf', float('nan')):.4f} | {f.get('r_sealed', float('nan')):.4f} | {f['grade']} |")
    if not res["findings"]: L.append("| （無） | | | | 未發現 |")
    L += ["", "最接近的候選（未通過，只當線索）：" + "；".join(f"{d['feature']} r={d['r_disc']:.4f} p={d['p_disc']:.2f}" for d in res["near_miss"][:4])]
    return "\n".join(L)

def main():
    ap = argparse.ArgumentParser(description=__doc__); ap.add_argument("dirs", nargs="+"); ap.add_argument("--start", default="2019-01-01"); ap.add_argument("--end", default="2026-05-23"); ap.add_argument("--mode", choices=["ts", "xs"], default="ts"); ap.add_argument("--h", type=int, default=7)
    ap.add_argument("--min-r", type=float, default=0.02); ap.add_argument("--perm", type=int, default=100000, help="排列數；大於可能位移數時改為窮盡全部位移（精確、無抽樣誤差）"); ap.add_argument("--null", choices=["shift", "label"], default="shift", help="shift=時間對齊（循環位移）；label=資產標籤置換（檢驗長期穩定的跨資產差異，資產少時力度很低）"); ap.add_argument("--seal", action="store_true"); ap.add_argument("--no-power", action="store_true"); ap.add_argument("--seed", type=int, default=1); ap.add_argument("--json")
    a = ap.parse_args(); P = Panel(load_prices(a.dirs, a.start, a.end), a.h, a.mode)
    tag = hashlib.sha256((a.mode + str(a.h) + str(P.names) + a.start + a.end).encode()).hexdigest()[:8]
    cfg = dict(null=a.null, mode=a.mode, h=a.h, B=a.perm, min_r=a.min_r, seed=a.seed, run_sealed=a.seal, seal_path=f"panel_{a.mode}_{a.null}_h{a.h}_{tag}.seal.json"); res = run(P, cfg); pw = None if a.no_power else power(res, cfg)
    print(render(res, pw)); res.pop("_i")
    if a.json: json.dump({"result": res, "power": pw}, open(a.json, "w"), ensure_ascii=False, indent=1, default=str)
if __name__ == "__main__": main()
