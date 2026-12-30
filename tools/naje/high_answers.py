"""정답 PDF: 빠른정답 쪽이 있으면 naje_answers.parse_answer_pdf, 없으면 해설 머리 'n｜ 답' 으로 폴백 + QR 매핑. 문제 PDF 끝의 표(있으면)와 대조."""
import sys, re, collections
sys.path.insert(0,'C:/Users/wlsdn/Documents/GitHub/academy-manager/tools/ko-codex')
import pymupdf, naje_answers as NA
from naje_answers import normalize, page_qrs, map_qrs
def parse_answers(pdf_bytes, log=print):
    try:
        r=NA.parse_answer_pdf(pdf_bytes, progress=lambda s:None); r['mode']='quick'; return r
    except ValueError as e:
        if '빠른정답을 찾지' not in str(e): raise
    answers={}; urls=collections.defaultdict(set); issues=[]
    with pymupdf.open(stream=pdf_bytes,filetype='pdf') as doc:
        for pn,pg in enumerate(doc,1):
            words=pg.get_text('words'); markers=[(int(m[1]),pymupdf.Rect(w[:4])) for w in words if (m:=re.fullmatch(r'(\d{1,4})[｜|]',w[4]))]
            mapped,warn=map_qrs(markers,page_qrs(pg),pn); issues+=warn
            for n,v in mapped.items(): urls[n].update(v)
            for n,mr in markers:
                near=sorted((w[0],w[4]) for w in words if mr.x1<=w[0]<mr.x1+85 and abs((w[1]+w[3])/2-(mr.y0+mr.y1)/2)<8)
                if near:
                    a=normalize(near[0][1])
                    if n in answers and answers[n]!=a: raise ValueError(f'{n}번 해설 정답 중복 충돌 {answers[n]} / {a}')
                    answers[n]=a
    for n,v in urls.items():
        if len(v)>1: raise ValueError(f'{n}번에 서로 다른 QR')
    return {'answers':{str(n):a for n,a in answers.items()},'qr':{n:next(iter(v)) for n,v in urls.items()},'issues':issues,'answerPages':[],'mode':'head'}
def table_answers(prob_pdf):
    """문제 PDF 뒤쪽 정답표(쪽에 'n｜' 가 20개 이상) → {n: 답}"""
    out={}
    with pymupdf.open(prob_pdf) as doc:
        for pg in doc:
            words=pg.get_text('words'); mk=[(int(m[1]),w) for w in words if (m:=re.fullmatch(r'(\d{1,4})[｜|]',w[4]))]
            if len(mk)<20: continue
            for n,w in mk:
                near=sorted((x[0],x[4]) for x in words if w[2]<=x[0]<w[2]+60 and abs((x[1]+x[3])/2-(w[1]+w[3])/2)<6)
                if near: out[n]=normalize(near[0][1])
    return out
if __name__=='__main__':
    import json
    for w,(pp,ap) in {'6':('prob.pdf','ans.pdf'),'7':('prob7.pdf','ans7.pdf'),'8':('prob8.pdf','ans8.pdf')}.items():
        r=parse_answers(open(ap,'rb').read()); t=table_answers(pp)
        A={int(k):v for k,v in r['answers'].items()}
        diff={n:(A.get(n),t.get(n)) for n in set(A)|set(t) if A.get(n)!=t.get(n)}
        print(f'== {w}주차 mode={r["mode"]} 정답 {len(A)} QR {len(r["qr"])} issues {r["issues"]} | 문제PDF 표 {len(t)} | 불일치 {diff}')
        print('   정답 예', {n:A[n] for n in list(sorted(A))[:6]}, '특이', {n:a for n,a in A.items() if not re.fullmatch(r'[①②③④⑤]|-?\d+(\.\d+)?',a)})
        json.dump(r, open(f'ans{w}.json','w',encoding='utf-8'), ensure_ascii=False)
