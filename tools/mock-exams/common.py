import sys, os, re, io, json, base64, glob
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'ko-codex'))   # 저장소의 tools/ko-codex 파서를 그대로 쓴다
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pymupdf
from PIL import Image
from pipeline import extract
from english_pipeline import extract_english
import patches
from answers import parse_answers as kice_answers
ROOT=r'N:\개인\BMAPS 데이터\모의고사 기출'
KICE_DATE={'2027학년도_수능':'2026-11-19','2027학년도_9월':'2026-09-02','2027학년도_6월':'2026-06-04',
 '2026학년도_수능':'2025-11-13','2026학년도_9월':'2025-09-03','2026학년도_6월':'2025-06-04',
 '2025학년도_수능':'2024-11-14','2025학년도_9월':'2024-09-04','2025학년도_6월':'2024-06-04'}
EL={'국어':'공통','국어_화법과작문':'화법과 작문','국어_언어와매체':'언어와 매체','영어':'공통'}
def papers():
    out=[]
    for y in ('2024','2025','2026'):
        for fo in sorted(glob.glob(os.path.join(ROOT,'교육청_문제지',y,'*'))):
            b=os.path.basename(fo); m=re.match(r'(\d\d)월_고(\d)_(\S+?)\((\d\d)(\d\d)\)',b)
            mo,g,reg,m2,d=m.groups(); date=f'{y}-{m2}-{d}'
            for base in ('국어','국어_화법과작문','국어_언어와매체','영어'):
                p=os.path.join(fo,base+'_문제지.pdf')
                if os.path.exists(p):
                    out.append(dict(src='교육청',year=y,month=mo,grade=int(g),date=date,org=reg,subject='english' if base=='영어' else 'korean',
                        elective=EL[base],base=base,pdf=p,sol=os.path.join(fo,base+'_해설.pdf'),label=f'{y} {mo}월 고{g} {reg} {base}'))
    for fo,date in KICE_DATE.items():
        y,mo=date[:4],date[5:7]
        for base in ('국어_화법과작문','국어_언어와매체','영어'):
            p=os.path.join(ROOT,'평가원',fo,base+'_문제지(EBSi홀수형).pdf')
            out.append(dict(src='평가원',year=y,month=mo,grade=3,date=date,org=fo.split('_')[1],subject='english' if base=='영어' else 'korean',
                elective=EL[base],base=base,pdf=p,sol=os.path.join(ROOT,'평가원',fo,base+'_해설(EBSi).pdf'),label=f'{fo} {base}'))
    return out
CIRC={'①':1,'②':2,'③':3,'④':4,'⑤':5,'➀':1,'➁':2,'➂':3,'➃':4,'➄':5}
def parse_answers(p):
    if p['src']=='평가원':
        d=pymupdf.open(p['sol']); t='\n'.join(pg.get_text() for pg in d)
        ans={}; nxt=1
        for m in re.finditer(r'(?<![\d.])(\d{2})\.\s*([①②③④⑤])',t):
            n=int(m.group(1))
            if n==nxt: ans[n]=CIRC[m.group(2)]; nxt+=1
            if nxt>45: break
        cur=None
        for ln in t.splitlines():
            m=re.match(r'\s*(\d{1,2})\.\s',ln)
            if m and 1<=int(m.group(1))<=45: cur=int(m.group(1)); continue
            m=re.search(r'^\s*정답\s*[:：]?\s*([①②③④⑤])',ln)
            if m and cur and cur not in ans: ans[cur]=CIRC[m.group(1)]
        kpts=None
        try:
            f=os.path.join(os.path.dirname(p['sol']),('영어영역' if p['subject']=='english' else '국어영역')+'_정답표.pdf')
            rows=kice_answers(open(f,'rb').read())['rows']; kpts={r['no']:r['points'] for r in rows if r['elective'] in ('공통',p['elective'])}
        except Exception: pass
        return ans, kpts
    d=pymupdf.open(p['sol']); t='\n'.join(pg.get_text() for pg in d)
    ans={}; nxt=1
    for m in re.finditer(r'(?<![\d.])(\d{1,2})\s*([①②③④⑤➀➁➂➃➄])',t):
        n=int(m.group(1))
        if n==nxt: ans[n]=CIRC[m.group(2)]; nxt+=1
        if nxt>45: break
    return ans, None
def run_extract(p):
    pdf=open(p['pdf'],'rb').read()
    if p['subject']=='korean':
        r=patches.ko_extract(pdf); return r, r['notes']
    r=extract_english(pdf,18,45); return r, []
def compose(regions,gap=10):
    ims=[Image.open(io.BytesIO(base64.b64decode(x['image'].split(',',1)[1]))).convert('RGB') for x in regions]
    if not ims: return None
    w=max(i.width for i in ims); h=sum(i.height for i in ims)+gap*(len(ims)-1)
    cv=Image.new('RGB',(w,h),'white'); y=0
    for im in ims: cv.paste(im,(0,y)); y+=im.height+gap
    b=io.BytesIO(); cv.save(b,'PNG',optimize=True); return b.getvalue()
