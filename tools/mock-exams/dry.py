import sys, os, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'dry.json'); SAMP=os.path.join(os.path.dirname(os.path.abspath(__file__)),'samples')
res=[]
for i,p in enumerate(papers()):
    t=time.time(); row=dict(label=p['label'],src=p['src'],subject=p['subject'],grade=p['grade'],date=p['date'],elective=p['elective'])
    try:
        r,notes=run_extract(p); nos=sorted(q['no'] for s in r['sets'] for q in s['qs'])
        lo,hi=(1,45) if p['subject']=='korean' else (18,45)
        ans,kpts=parse_answers(p)
        row.update(sets=len(r['sets']),qs=len(nos),missing=[n for n in range(lo,hi+1) if n not in nos],extra=[n for n in nos if n<lo or n>hi],
                   ans=len([n for n in ans if lo<=n<=hi]),ans_missing=[n for n in range(lo,hi+1) if n not in ans],
                   pts3=[q['no'] for s in r['sets'] for q in s['qs'] if q.get('pts')==3],total=sum(q.get('pts') or 2 for s in r['sets'] for q in s['qs']),
                   nobody=[s['range'] for s in r['sets'] if not s['sourceRegions'] and s['from']!=s['to']],notes=notes,pts_mismatch=[q['no'] for s in r['sets'] for q in s['qs'] if kpts and kpts.get(q['no'])!=q.get('pts')],sec=round(time.time()-t,1))
        if i%12==0 or any(k in p['label'] for k in ('2024 07월 고3 인천 영어','2024 04월 고3 경기 국어_화법','2026 06월 고2 부산 국어','2026 03월 고1 서울 국어')):
            for s in r['sets'][:2]:
                if s['sourceRegions']: open(os.path.join(SAMP,f"{i:03d}_set{s['range']}.png"),'wb').write(compose(s['sourceRegions']))
                for q in s['qs'][:3]: open(os.path.join(SAMP,f"{i:03d}_q{q['no']}.png"),'wb').write(compose(q['sourceRegions']))
    except Exception as e:
        row.update(error=repr(e)[:300])
    res.append(row); print(i,row.get('label'),row.get('qs'),row.get('ans'),row.get('missing'),row.get('error',''),row.get('notes',''),flush=True)
    json.dump(res,open(OUT,'w',encoding='utf-8'),ensure_ascii=False,indent=1)
print('DONE')
