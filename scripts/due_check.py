# 列出已到期、尚未結算的預測題。用法：python3 dev/due_check.py [fc4 fc5 ...]（預設掃描上層目錄下所有 fc*/ 與 *.json）
import json,glob,os,sys,datetime
root=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..')
dirs=sys.argv[1:] or sorted(glob.glob(root+'/fc*/'))
today=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).date()
due=[];later=[];resolved=[]
for d in dirs:
    for f in sorted(glob.glob(os.path.join(d,'*.json'))):
        if os.path.basename(f) in('p0_base.json',): continue
        try: j=json.load(open(f))
        except Exception: continue
        if isinstance(j,dict) and 'resolution' in j and 'outcome' in j:
            try: resolved.append((float(j['p0']),float(j['p1']),int(j['outcome'])))
            except Exception: pass
            continue
        if not isinstance(j,dict) or 'resolution' not in j: continue
        dt=datetime.date.fromisoformat(j['resolution']['date'])
        (due if dt<=today else later).append((dt,os.path.relpath(f,root),j['question'][:60],j['p0'],j['p1']))
print('今天（新加坡）',today,'；到期未結算：',len(due))
for r in sorted(due): print('  到期',r[0],r[1],'|',r[2],'| p0',r[3],'p1',r[4])
print('尚未到期：',len(later))
for r in sorted(later)[:30]: print('  ',r[0],r[1])

# 開工檢查（A56）：決策複查與「距離可校準還差多少」
import subprocess
here=os.path.dirname(os.path.abspath(__file__)); lite=os.path.join(here,'lite.ts')
dec_open=dec_due=dec_closed=0
if os.path.exists(lite):
    try:
        r=json.loads(subprocess.run(['bun',lite,'--decision-due'],capture_output=True,text=True).stdout)
        dec_open=r['open']; print('決策複查：到期',len(r['due']),'項；未到期',r['open']-len(r['due']),'項')
        for x in r['due']: print('  到期',x['review_on'],x['id'],'|',x['question'][:40],'| 停損：',(x.get('stop_loss') or '')[:50])
        dec_closed=json.loads(subprocess.run(['bun',lite,'--decision-report'],capture_output=True,text=True).stdout)['followed_counted']
    except Exception as e: print('決策檢查失敗：',e)
n=len(resolved)
print('校準證據：預測題已結算',n,'題（至少 30 題才有意義，還差',max(0,30-n),'）；決策已結案且列入校準',dec_closed,'筆（至少 20 筆，還差',max(0,20-dec_closed),'）')
if n:
    b0=sum((p0-o)**2 for p0,p1,o in resolved)/n; b1=sum((p1-o)**2 for p0,p1,o in resolved)/n
    print('  已結算預測的平均 Brier：直覺 p0 %.4f／查證後 p1 %.4f（n=%d，只能看方向，不能下結論）'%(b0,b1,n))
