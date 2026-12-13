#!/usr/bin/env python3
"""discover.py — 自動發現引擎：在資料裡自己搜尋「沒有人事先指定」的關係，並用嚴格流程擋掉偶然。
流程（全部預先固定，無訓練、無黑箱）：
  1. 自動產生候選特徵（每欄 × 變化率/標準化 × 落後期），只用 t 以前的資訊
  2. 發現期：全部候選對目標算等級相關；用「循環位移」排列檢定 + 最大值校正（Westfall-Young maxT，家族錯誤率 alpha），位移保留自相關
  3. 確認期：只對發現期倖存者再檢（同號 + 校正 p）
  4. 封存期：只對確認倖存者跑一次（寫封存檔，不可重跑）
  5. 同族合併（相關 >= 0.8 視為同一個發現）、偵測力（植入已知相關，報告最小可偵測相關）
  6. --baseline：把已知訊號（如動量）扣掉，只報告「新」的發現
等級：已驗證（封存通過）／傾向（確認通過）／假設（只過發現期）。"""
import argparse, hashlib, json, os, sys
import numpy as np, pandas as pd
from scipy.stats import rankdata

def build_features(df, cols, lags=(0, 1, 3, 7), wd=(1, 7, 30), wz=(7, 30, 90)):
    out = {}
    for c in cols:
        x = df[c].astype(float).replace([np.inf, -np.inf], np.nan)
        pos = bool((x.dropna() > 0).all()) and x.notna().any()
        base = {}
        for w in wd: base[f"d{w}"] = np.log(x).diff(w) if pos else x.diff(w)
        for w in wz:
            sd = x.rolling(w).std(); base[f"z{w}"] = (x - x.rolling(w).mean()) / sd.where(sd > 0)
        for bn, s in base.items():
            for k in lags: out[f"{c}|{bn}|lag{k}"] = s.shift(k)
    return pd.DataFrame(out, index=df.index)

def make_target(df, col, mode, h):
    x = df[col].astype(float)
    return np.log(x.shift(-h) / x) if mode == "ret" else (x.shift(-h) - x if mode == "diff" else x.shift(-h))

def rstd(M):
    R = rankdata(M, axis=0) if M.ndim == 2 else rankdata(M)
    R = R - R.mean(0); nrm = np.sqrt((R ** 2).sum(0)); nrm = np.where(nrm == 0, 1, nrm); return R / nrm

def partial_out(y, b):  # remove the part of y explained by baseline b (both unit-norm rank vectors)
    r = y - (b @ y) * b; nr = np.linalg.norm(r); return r / (nr if nr > 0 else 1)

def maxT(F, y, B, rng, smin):
    n = len(y); r = F.T @ y; allv = np.arange(smin, n - smin); sh = allv if B >= len(allv) else rng.choice(allv, B, replace=False)
    Y = y[(np.arange(n)[:, None] - sh[None, :]) % n]; R = F.T @ Y; mx = np.abs(R).max(0)
    p = (1 + (mx[None, :] >= np.abs(r)[:, None]).sum(1)) / (len(sh) + 1)
    return r, p, mx

PROFILES = {"default": dict(lags=(0, 1, 3, 7), wd=(1, 7, 30), wz=(7, 30, 90), n_min=600, split=(0.5, 0.25, 0.25)), "personal": dict(lags=(0, 1, 2), wd=(1, 3), wz=(7, 14), n_min=80, split=(0.6, 0.4, 0.0))}  # personal: 個人日誌，資料少，不設封存期，最高只到「傾向」
def splits(n, h, frac):
    a = int(n * frac[0]); b = int(n * (frac[0] + frac[1])); return (0, a - h), (a, b - h), (b, n)

def discover(df, cfg):
    rng = np.random.default_rng(cfg.get("seed", 1)); h = cfg.get("h", 7); alpha = cfg.get("alpha", 0.05); min_r = cfg.get("min_r", 0.08); B = cfg.get("B", 1000)
    cols = [c for c in df.columns if c != cfg["time"] and pd.api.types.is_numeric_dtype(df[c]) and (c != cfg["target"] or cfg.get("self_features", True))]
    prof = PROFILES[cfg.get("profile", "default")]; lags = tuple(cfg.get("lags", prof["lags"]))
    F = build_features(df, cols, lags, prof["wd"], prof["wz"]); y = make_target(df, cfg["target"], cfg.get("mode", "ret"), h)
    warm = max(prof["wz"]) + max(lags) + 1; F = F.iloc[warm:]; y = y.iloc[warm:]
    ok = F.columns[F.isna().mean() <= 0.05]; F = F[ok]; M = pd.concat([F, y.rename("__y")], axis=1).replace([np.inf, -np.inf], np.nan).dropna()
    names = list(M.columns[:-1]); X = M[names].values; Y = M["__y"].values; n = len(Y); idx = M.index
    if n < prof["n_min"]: raise SystemExit(f"資料太少（可用列 {n} < {prof['n_min']}）：再累積資料，不要硬跑")
    wins = splits(n, h, cfg.get("split", prof["split"])); smin = max(2 * h, 30)
    base_name = cfg.get("baseline"); basev = {}
    def window(w):
        a, b = w; Fw = rstd(X[a:b]); yw = rstd(Y[a:b]); bw = None
        if base_name:
            bw = Fw[:, names.index(base_name)].copy(); yw = partial_out(yw, bw)
        return Fw, yw, bw
    res = {"n_rows": int(n), "windows": [([str(idx[a].date()), str(idx[b - 1].date())] if b > a else None) for a, b in wins], "candidates": len(names), "trials": len(names), "config": {k: cfg.get(k) for k in ("target", "mode", "h", "alpha", "min_r", "B", "baseline")}}
    Fd, yd, bd = window(wins[0]); keep = np.ones(len(names), bool)
    if base_name:
        bi = names.index(base_name); keep &= np.abs(Fd.T @ bd) < 0.9; keep[bi] = False  # same-signal variants are not new
        res["removed_as_baseline_variants"] = int((~keep).sum())
    Fk = Fd[:, keep]; nk = [nm for nm, k in zip(names, keep) if k]; kidx = np.where(keep)[0]
    r, p, mx = maxT(Fk, yd, B, rng, smin); sel = np.where((p <= alpha) & (np.abs(r) >= min_r))[0]
    res["null_max_q95"] = float(np.quantile(mx, 0.95)); res["null_max_q50"] = float(np.quantile(mx, 0.5))
    found = [{"feature": nk[i], "r_disc": float(r[i]), "p_disc": float(p[i]), "j": int(kidx[i])} for i in sel]; found.sort(key=lambda d: -abs(d["r_disc"]))
    found = found[: cfg.get("max_found", 40)]
    # cluster
    clusters = []
    for f in found:
        for c in clusters:
            if abs(Fd[:, f["j"]] @ Fd[:, c["j"]]) >= 0.8: c["members"].append(f["feature"]); f["cluster"] = c["feature"]; break
        else: f["members"] = []; f["cluster"] = None; clusters.append(f)
    for c in clusters: c["members"] = c.get("members", [])
    reps = clusters
    def stage(win, items, key):
        if not items: return
        Fw, yw, _ = window(win); J = [it["j"] for it in items]; rr, pp, _ = maxT(Fw[:, J], yw, B, rng, smin)
        for it, a, b in zip(items, rr, pp): it["r_" + key] = float(a); it["p_" + key] = float(b); it["pass_" + key] = bool(np.sign(a) == np.sign(it["r_disc"]) and b <= alpha and abs(a) >= min_r * 0.5)
    stage(wins[1], reps, "conf"); surv = [c for c in reps if c.get("pass_conf")]
    seal_path = cfg.get("seal_path"); sealed_done = None
    if cfg.get("run_sealed") and wins[2][1] - wins[2][0] >= 100:
        if seal_path and os.path.exists(seal_path): sealed_done = json.load(open(seal_path)); res["sealed_already_used"] = True
        else:
            stage(wins[2], surv, "sealed")
            if seal_path: json.dump({"ts": pd.Timestamp.now().isoformat(), "items": [{k: v for k, v in s.items() if k.startswith(("feature", "r_", "p_", "pass_"))} for s in surv]}, open(seal_path, "w"), ensure_ascii=False, indent=1)
    for c in reps:
        if "pass_sealed" in c: c["grade"] = "已驗證" if c["pass_sealed"] else "封存未通過（撤回）"
        elif c.get("pass_conf"): c["grade"] = "傾向"
        else: c["grade"] = "假設（確認期未通過）"
    # ---- insight layer: near-misses with winner's-curse shrinkage, forward-sample planning, reverse-lead and stability diagnostics
    from scipy.stats import norm
    tg = df[cfg["target"]].astype(float); past = (np.log(tg / tg.shift(h)) if cfg.get("mode", "ret") == "ret" else tg - tg.shift(h)).reindex(idx)
    pw_ = rstd(past.values[wins[0][0]:wins[0][1]]) if past.iloc[wins[0][0]:wins[0][1]].notna().all() else None
    half = (wins[0][1] - wins[0][0]) // 2
    def diag(j, rr):
        d = {"r_past": float(Fd[:, j] @ pw_) if pw_ is not None else None}
        a = rstd(X[wins[0][0]:wins[0][0] + half, j]); b = rstd(Y[wins[0][0]:wins[0][0] + half]); c = rstd(X[wins[0][0] + half:wins[0][1], j]); e = rstd(Y[wins[0][0] + half:wins[0][1]])
        d["half_signs_agree"] = bool(np.sign(a @ b) == np.sign(c @ e) == np.sign(rr)); q50 = res["null_max_q50"]; shr = max(0.0, abs(rr) - q50); d["r_shrunk"] = float(np.sign(rr) * shr)
        need = lambda r_: float(((norm.ppf(0.975) + norm.ppf(0.8)) / r_) ** 2 * h / 365) if r_ > 0.02 else None
        d["years_to_confirm_optimistic"] = need(abs(rr)); d["years_to_confirm_conservative"] = need(shr)
        if d["r_past"] is not None and abs(d["r_past"]) >= abs(rr): d["warning"] = "與過去同期變動的相關不低於領先相關：可能是同一走勢的延續或反向因果"
        return d
    for f in found: f.update(diag(f["j"], f["r_disc"]))
    order = np.argsort(-np.abs(r)); sel_set = set(sel.tolist()); near = []
    for i in order:
        if len(near) >= 5: break
        if int(i) in sel_set: continue
        dd = {"feature": nk[i], "r_disc": float(r[i]), "p_disc": float(p[i])}; dd.update(diag(int(kidx[i]), float(r[i]))); near.append(dd)
    res["near_miss"] = near
    res["findings"] = [{k: v for k, v in c.items() if k != "j"} for c in reps]; res["n_found_disc"] = len(sel); res["n_clusters"] = len(reps)
    res["_internal"] = {"yd": yd, "Fk": Fk, "mx": mx, "smin": smin}
    return res

def power(res, cfg, sims=60, grid=(0.04, 0.06, 0.08, 0.10, 0.13, 0.16, 0.20, 0.25)):
    rng = np.random.default_rng(cfg.get("seed", 1) + 7); yd = res["_internal"]["yd"]; mx = res["_internal"]["mx"]; smin = res["_internal"]["smin"]; n = len(yd); B = len(mx); alpha = cfg.get("alpha", 0.05); min_r = cfg.get("min_r", 0.08); out = {}
    for rho in grid:
        hit = 0
        for _ in range(sims):
            x = rstd(rho * yd * np.sqrt(n) + np.sqrt(1 - rho ** 2) * rng.standard_normal(n))
            r = x @ yd; sh = rng.integers(smin, n - smin, size=B); nul = np.abs(np.array([x @ np.roll(yd, s) for s in sh])); m2 = np.maximum(mx, nul)
            p = (1 + (m2 >= abs(r)).sum()) / (B + 1); hit += (p <= alpha and abs(r) >= min_r)
        out[rho] = hit / sims
    mind = next((r for r in grid if out[r] >= 0.8), None); return {"detect_rate": out, "min_detectable_r": mind}

def render(res, pw=None):
    L = [f"# 自動發現報告（目標 {res['config']['target']}，{res['config']['mode']}，h={res['config']['h']}）", "", f"- 可用列數 {res['n_rows']}；窗口（發現／確認／封存）：{res['windows']}", f"- **嘗試次數 {res['trials']}**（全部候選都計入，用最大值校正控制家族錯誤率 {res['config']['alpha']}）"]
    if pw: L.append(f"- 偵測力：" + ("最小可偵測等級相關約 **%.2f**（80%% 偵測率）；比這弱的關係在此資料下看不見" % pw["min_detectable_r"] if pw["min_detectable_r"] else "格點內達不到 80% 偵測率，沒有發現不能解讀為不存在") + "（" + "、".join(f"{k:.2f}:{v:.0%}" for k, v in pw["detect_rate"].items()) + "）")
    if res.get("removed_as_baseline_variants") is not None: L.append(f"- 已扣除基準訊號 {res['config']['baseline']}，並移除其變體 {res['removed_as_baseline_variants']} 個")
    L += ["", "| 發現（代表特徵） | 發現期 r | 確認期 r | 封存期 r | 等級 | 同族成員 |", "|---|---|---|---|---|---|"]
    for f in res["findings"]:
        fmt = lambda k: ("%.3f" % f[k]) if k in f else "—"
        L.append(f"| {f['feature']} | {fmt('r_disc')} | {fmt('r_conf')} | {fmt('r_sealed')} | {f['grade']} | {len(f['members'])} 個 |")
    if not res["findings"]: L.append("| （無） | | | | 未發現 | |")
    if res.get("near_miss"):
        L += ["", "## 最接近的候選（未通過，只能當線索，不是發現）", "", "| 候選 | r | 校正 p | 選擇偏誤折減後 | 要確認約需（樂觀／保守） | 診斷 |", "|---|---|---|---|---|---|"]
        for d in res["near_miss"]:
            yo = d["years_to_confirm_optimistic"]; yc = d["years_to_confirm_conservative"]; fy = lambda v: ("%.1f 年" % v) if v is not None else "無法估"
            L.append(f"| {d['feature']} | {d['r_disc']:.3f} | {d['p_disc']:.3f} | {d['r_shrunk']:.3f} | {fy(yo)}／{fy(yc)} | {'前後半同號' if d['half_signs_agree'] else '前後半不同號（不穩）'}{('；' + d['warning']) if d.get('warning') else ''} |")
        L.append("折減：贏家詛咒，從 N 個候選裡挑最大的，r 必然被高估；以純噪音下最大值的中位數為估計。確認年數：預先指定這單一假設，80% 偵測力、alpha 0.05、有效樣本 = 天數 / h。")
    L += ["", f"發現期過關 {res['n_found_disc']} 個候選，合併為 {res['n_clusters']} 個獨立發現。" + ("" if res["n_clusters"] else "在上述偵測力下，沒有任何候選通過；這是「此候選集內沒有夠強的關係」，不是「完全沒有關係」。")]
    return "\n".join(L)

def lite_cmds(res, pw, src):  # 把這次發現登記進 lite.ts：結果與「嘗試次數」可被審計
    tag = hashlib.sha256(json.dumps(res["config"], default=str).encode()).hexdigest()[:8]; cfg = res["config"]; md = pw["min_detectable_r"] if pw else None
    L = ["# --- lite.ts 指令（貼上執行；角度的結果由本引擎產生）", f"bun lite.ts --angle --dim 資料來源 --text \"自動發現引擎：{cfg['target']} {cfg['mode']} h={cfg['h']}，候選 {res['trials']} 個，目標噪音與落後期全掃描 嘗試次數 {res['trials']}\" --status tested --result \"發現期倖存 {res['n_found_disc']} 個、獨立 {res['n_clusters']} 個；最小可偵測等級相關 {md}\" --legacy \"discover.py 設定雜湊 {tag}（預先固定流程）\" --lens target_noise"]
    if md is not None: L.append(f"bun lite.ts --power --claim <null_claim_id> --planted {md} --rate 0.8   # 偵測力記錄（本引擎植入實驗得出）")
    for f in res["findings"]: L.append(f"# 發現 [{f['grade']}] {f['feature']} r_disc={f['r_disc']:.3f}" + (f" r_sealed={f['r_sealed']:.3f}" if 'r_sealed' in f else ""))
    return "\n".join(L)
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("csv"); ap.add_argument("--time", default="time"); ap.add_argument("--target", required=True); ap.add_argument("--mode", default="ret", choices=["ret", "diff", "raw"]); ap.add_argument("--h", type=int, default=7)
    ap.add_argument("--start"); ap.add_argument("--end"); ap.add_argument("--alpha", type=float, default=0.05); ap.add_argument("--min-r", type=float, default=0.08); ap.add_argument("--perm", type=int, default=100000, help="排列數；大於可能位移數時窮盡全部位移（精確）"); ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--profile", default="default", choices=list(PROFILES)); ap.add_argument("--lite", action="store_true", help="輸出可貼進 lite.ts 的預先登記與結果指令"); ap.add_argument("--baseline"); ap.add_argument("--no-self", action="store_true"); ap.add_argument("--seal", action="store_true", help="對確認倖存者跑一次封存檢驗（只能一次）"); ap.add_argument("--no-power", action="store_true"); ap.add_argument("--json")
    a = ap.parse_args(); df = pd.read_csv(a.csv, low_memory=False); df[a.time] = pd.to_datetime(df[a.time], utc=True).dt.tz_localize(None).dt.normalize(); df = df.drop_duplicates(a.time).set_index(a.time).sort_index()
    if a.start: df = df[df.index >= a.start]
    if a.end: df = df[df.index <= a.end]
    df = df.asfreq("D")
    dh = hashlib.sha256(pd.util.hash_pandas_object(df.fillna(-1)).values.tobytes()).hexdigest()[:10]
    cfg = dict(time=a.time, target=a.target, mode=a.mode, h=a.h, alpha=a.alpha, min_r=a.min_r, B=a.perm, seed=a.seed, baseline=a.baseline, profile=a.profile, self_features=not a.no_self, run_sealed=a.seal, seal_path=f"{a.csv}.{a.target}.{a.mode}{a.h}.{dh}.seal.json")
    res = discover(df, cfg); pw = None if a.no_power else power(res, cfg)
    print(render(res, pw))
    if a.lite: print("\n" + lite_cmds(res, pw, a.csv))
    res.pop("_internal")
    if a.json: json.dump({"result": res, "power": pw}, open(a.json, "w"), ensure_ascii=False, indent=1, default=str)
if __name__ == "__main__": main()
