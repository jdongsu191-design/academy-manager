"""교육청·평가원 국어/영어 시험지 일괄 등록 (미발행). 사용: register.py [--only LABEL부분] [--limit N] [--go]"""
import sys, os, json, time, urllib.request, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
URL='https://qtpftloyumtffvgurvqv.supabase.co'; KEY='sb_publishable_XGP9n-2fuBQFuJlAA5MJ8w_R8JYIi9O'
ACTOR='46c806cb-16e7-4c85-ba10-287c418820dc'
H={'apikey':KEY,'Authorization':'Bearer '+KEY,'Content-Type':'application/json'}
def req(method,path,body=None,headers=None,raw=None,tries=4):
    for k in range(tries):
        try: return _req(method,path,body,headers,raw)
        except Exception as e:
            if k==tries-1 or ('40' in str(e)[:60] and ' 429' not in str(e)): raise
            print('  재시도',k+1,str(e)[:80]); time.sleep(3*(k+1))
def _req(method,path,body=None,headers=None,raw=None):
    h=dict(H); h.update(headers or {})
    data=raw if raw is not None else (json.dumps(body,ensure_ascii=False).encode() if body is not None else None)
    r=urllib.request.Request(URL+path,data=data,method=method,headers=h)
    try:
        with urllib.request.urlopen(r,timeout=120) as resp:
            t=resp.read().decode('utf-8','replace'); return json.loads(t) if t.strip() else None
    except urllib.error.HTTPError as e:
        raise RuntimeError(f'{method} {path} {e.code}: {e.read().decode("utf-8","replace")[:400]}')
def rpc(name,params): return req('POST','/rest/v1/rpc/'+name,params)
def session_for(subject,date,title):
    q=f"/rest/v1/weekend_sessions?program=eq.{subject}&session_date=eq.{date}&select=id,title"
    rows=req('GET',q)
    if rows: return rows[0]['id']
    r=req('POST','/rest/v1/weekend_sessions',{'program':subject,'session_date':date,'round_no':None,'is_closed':False,'title':title},{'Prefer':'return=representation'})
    return r[0]['id']
def upload(path,png):
    req('POST','/storage/v1/object/bety-exam/'+urllib.parse.quote(path),raw=png,headers={'Content-Type':'image/png','x-upsert':'true'})
    return path
def exam_title(p):
    g=f"고{p['grade']}"
    if p['src']=='평가원': ex=f"{p['year']} {int(p['month'])}월 {g} {'수능' if p['org']=='수능' else '모평(평가원)'}"
    else: ex=f"{p['year']} {int(p['month'])}월 {g} 학평({p['org']})"
    return ex+(' 영어' if p['subject']=='english' else ' 국어'+('' if p['elective']=='공통' else ' '+p['elective']))
def main():
    a=sys.argv[1:]; go='--go' in a; only=a[a.index('--only')+1] if '--only' in a else None; lim=int(a[a.index('--limit')+1]) if '--limit' in a else 999
    done=[]; log=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'register.log'),'a',encoding='utf-8')
    existing={ e['title']:e for e in rpc('ko_admin_catalog',{'p_actor_id':ACTOR})['exams'] }
    n=0
    for p in papers():
        t=exam_title(p)
        if only and only not in p['label']: continue
        if t in existing and existing[t]['question_count']: print('skip(있음)',t); continue
        if n>=lim: break
        n+=1; t0=time.time()
        r,notes=run_extract(p); ans,kpts=parse_answers(p)
        lo,hi=(1,45) if p['subject']=='korean' else (18,45)
        qs=[q for s in r['sets'] for q in s['qs']]; nos=sorted(q['no'] for q in qs)
        assert nos==list(range(lo,hi+1)), (t,'문항',nos)
        assert all(k in ans for k in nos), (t,'정답 누락',[k for k in nos if k not in ans])
        keys={str(q['no']):{'answer':str(ans[q['no']]),'points':int(q.get('pts') or 2)} for q in qs}
        print(('[실행]' if go else '[확인]'),t,'문항',len(qs),'만점',sum(v['points'] for v in keys.values()),notes or '')
        if not go: continue
        if t in existing: eid=existing[t]['id']; print('  이어서',eid)
        else: eid=rpc('ko_exam_upsert',{'p_actor_id':ACTOR,'p_exam_id':None,'p_session_date':p['date'],'p_school_level':'high','p_grade':p['grade'],
              'p_elective':p['elective'],'p_duration_min':80 if p['subject']=='korean' else 45,'p_title':t,'p_published':False,'p_opens_at':None,'p_subject':p['subject']})
        if t not in existing: rpc('ko_exam_meta_set',{'p_actor_id':ACTOR,'p_exam_ids':[eid],'p_meta':{'source':p['src'],'exam_year':int(p['year']),'exam_month':int(p['month']),'org':p['org']}})
        i=0; body=[]
        for s in r['sets']:
            item={'range':s['range'],'area':s['area'],'passage':None,'questions':[]}
            pb=compose(s['sourceRegions'])
            if pb: item['passage']=upload(f'ko-published/{eid}/{i}.png',pb); i+=1
            for q in s['qs']:
                qb=compose(q['sourceRegions']); assert qb, (t,q['no'])
                item['questions'].append({'no':q['no'],'points':keys[str(q['no'])]['points'],'image':upload(f'ko-published/{eid}/{i}.png',qb)}); i+=1
            body.append(item)
        res=rpc('ko_exam_save_body',{'p_actor_id':ACTOR,'p_exam_id':eid,'p_sets':body,'p_keys':keys,'p_pdf_name':os.path.basename(p['pdf'])})
        line=f"{t} | {eid} | {res} | 이미지 {i} | {round(time.time()-t0)}s"; print('  ->',line); log.write(line+'\n'); log.flush(); done.append(eid)
    print('완료',len(done))
if __name__=='__main__': main()
