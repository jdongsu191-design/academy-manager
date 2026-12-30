"""고등(2027, 2파일: 문제 PDF + 정답·해설 PDF) 일일N제 로컬 등록 — Codex 처리기 없이 (2026-12-30).

정답 PDF 에 빠른정답 쪽이 없는 파일(6·7주차)이 처리기에서 막혀서 만들었다. 규칙:
  - 문항 자르기 = tools/naje/high_crop.py (쪽마다 좌·우 열 1문항, 위=번호, 아래=첫 괘선 위)
  - 정답·QR    = tools/naje/high_answers.py (빠른정답 쪽 있으면 처리기와 같은 파서, 없으면 해설 머리 'n｜ 답')
  - 단계명     = nje.html NAJE_STAGES (8문항=1단계, 81~ 모고킬러) — DB 의 1~5주차와 같음
  - 저장       = naje_sets + naje_problems + homework-photos/naje/{set}/{n}.jpg (nje.html 과 같은 자리)

사용:  python -X utf8 tools/naje/register_high.py --dry-run --week 6 ...   /  --apply --week 6
"""
import argparse, io, json, os, re, sys, time, unicodedata, base64, urllib.parse
import pymupdf as fitz
from PIL import Image, ImageDraw, ImageFont
HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
from register_mid import sb, rest_get, rest_insert, rest_patch, upload_jpeg, to_jpeg, ADMIN_ID, PATH, NFC
import high_crop, high_answers

ROOT=r'N:/공유/공유받은/베스티안00/00 베스티안 공용/014 일일N제/2027년 일일N제(고등)/12 예비고1- 공통수학1 전범위'
FOLDER='2027 고1 일일N제 (공수1)'; GRADE='고1'
STAGES=[(1,8,'내신3점','내신'),(9,16,'내신3점','내신'),(17,24,'모고3점','모고'),(25,32,'모고3점','모고'),(33,40,'내신4점','내신'),(41,48,'내신4점','내신'),
        (49,56,'모고쉬사','모고'),(57,64,'모고어사','모고'),(65,72,'내신심화','내신'),(73,80,'내신심화','내신')]
def level(n):
    for lo,hi,nm,tp in STAGES:
        if lo<=n<=hi: return nm,tp
    return ('모고킬러','모고') if n>=81 else ('','')
def ans_val(a):
    m=re.fullmatch(r'-?\d+(\.\d+)?',a or ''); return float(a) if m else None

def find_week(week):
    fs=[f for f in os.listdir(ROOT) if NFC(f).endswith('_QR이동.pdf') and re.search(rf'_{week}주차', NFC(f))]
    assert len(fs)==1, fs
    prob=os.path.join(ROOT,fs[0]); ans=prob[:-4]+' 정답.pdf'; assert os.path.exists(ans), ans
    base=NFC(fs[0])[:-len('_QR이동.pdf')]
    m=re.match(r'(.*?_\d+주차[-_])(.*)$',base); title=m[1]+m[2].replace('_',' ')
    return prob, ans, title

def quick_image_from_table(prob_pdf):
    with fitz.open(prob_pdf) as doc:
        for pg in doc:
            if len([w for w in pg.get_text('words') if re.fullmatch(r'(\d{1,4})[｜|]',w[4])])>=20:
                pix=pg.get_pixmap(matrix=fitz.Matrix(2,2)); img=Image.frombytes('RGB',(pix.width,pix.height),pix.samples)
                return to_jpeg(img.resize((800,int(img.height*800/img.width))),85)
    return None
def quick_image_generated(answers, title):
    nums=sorted(answers); cols=8; rows=(len(nums)+cols-1)//cols
    img=Image.new('RGB',(820,60+rows*30+20),'white'); d=ImageDraw.Draw(img)
    try: f=ImageFont.truetype('C:/Windows/Fonts/malgun.ttf',16); fb=ImageFont.truetype('C:/Windows/Fonts/malgunbd.ttf',18)
    except Exception: f=fb=ImageFont.load_default()
    d.text((16,12),title+' 빠른정답 (해설 머리 정답에서 생성)',fill='black',font=fb)
    for i,n in enumerate(nums):
        x=16+(i%cols)*100; y=56+(i//cols)*30
        d.text((x,y),f'{n}｜',fill='#64748b',font=f); d.text((x+34,y),answers[n],fill='black',font=f)
    return to_jpeg(img,85)

def main():
    ap=argparse.ArgumentParser(); ap.add_argument('--week',type=int,required=True)
    ap.add_argument('--dry-run',action='store_true'); ap.add_argument('--apply',action='store_true'); a=ap.parse_args()
    if a.dry_run==a.apply: ap.error('--dry-run 또는 --apply')
    prob,ans,title=find_week(a.week); print('▶',title); print('  문제',os.path.basename(prob)); print('  정답',os.path.basename(ans))
    doc=fitz.open(prob); probs=high_crop.page_problems(doc)
    r=high_answers.parse_answers(open(ans,'rb').read()); A={int(k):v for k,v in r['answers'].items()}; Q=r['qr']
    nums=sorted(probs); print(f'  문항 {len(nums)} ({nums[0]}~{nums[-1]}) 정답 {len(A)} QR {len(Q)} 정답출처 {r["mode"]} issues {r["issues"]}')
    assert set(nums)==set(range(1,nums[-1]+1)), '문항 번호 빠짐'
    assert set(nums)==set(A)==set(Q), f'문항/정답/QR 번호 불일치: 정답만 {set(A)-set(nums)} QR만 {set(Q)-set(nums)} 문항만 {set(nums)-set(A)} {set(nums)-set(Q)}'
    assert all(re.fullmatch(r'[①②③④⑤]|-?\d+(\.\d+)?|\S{1,20}',v) for v in A.values())
    tbl=high_answers.table_answers(prob)
    if tbl:
        bad={n:(A[n],tbl.get(n)) for n in A if tbl.get(n)!=A[n]}; assert not bad, f'문제 PDF 정답표와 불일치 {bad}'; print(f'  문제 PDF 정답표 {len(tbl)}개와 전부 일치')
    imgs={n:high_crop.render(doc,probs[n]) for n in nums}
    if r['answerPages']: qa=base64.b64decode(r['answerPages'][0].split(',',1)[1]); qsrc='정답 PDF 빠른정답 쪽'
    else:
        qa=quick_image_from_table(prob); qsrc='문제 PDF 정답표'
        if not qa: qa=quick_image_generated(A,title); qsrc='해설 정답으로 생성'
    print('  빠른정답 이미지:',qsrc, len(qa)//1024,'KB')
    exist=rest_get('naje_sets',f'select=id,total_problems&title=eq.{urllib.parse.quote(title)}&course=eq.high&limit=1')
    have=set()
    if exist:
        set_id=exist[0]['id']; have={x['problem_number'] for x in rest_get('naje_problems',f'select=problem_number&set_id=eq.{set_id}')}
        print(f'  세트 있음 {set_id} 문항 {len(have)}')
        if len(have)>=len(nums): print('  이미 등록됨 → 중단'); return
    if a.dry_run:
        out=os.path.join(HERE,'out',f'high_{a.week}'); os.makedirs(out,exist_ok=True)
        for n in nums: imgs[n].save(os.path.join(out,f'{n:02d}_{A[n]}.jpg'),'JPEG',quality=88)
        open(os.path.join(out,'quick_answer.jpg'),'wb').write(qa)
        sz=[len(to_jpeg(i)) for i in imgs.values()]; print(f'  [dry-run] {out} 평균 {sum(sz)//len(sz)//1024}KB 최대 {max(sz)//1024}KB'); return
    t0=time.time()
    if not exist:
        row=rest_insert('naje_sets',[{'title':title,'target_grade':GRADE,'folder_name':FOLDER,'course':'high','week_number':a.week,'teacher_id':ADMIN_ID,'total_problems':0}]); set_id=row[0]['id']; print('  세트 생성',set_id)
    rows=[]
    for n in nums:
        if n in have: continue
        url=upload_jpeg(f'{PATH}/{set_id}/{n}.jpg',to_jpeg(imgs[n])); nm,tp=level(n)
        rows.append({'set_id':set_id,'problem_number':n,'level_name':nm,'level_type':tp,'image_url':url,'page_number':probs[n]['page'],'qr_url':Q[n],'correct_answer':A[n],'answer_value':ans_val(A[n])})
    if rows: rest_insert('naje_problems',rows,'minimal')
    qa_url=upload_jpeg(f'{PATH}/quick_answer_{set_id}_r{int(time.time()*1000)}.jpg',qa)
    rest_patch('naje_sets',f'id=eq.{set_id}',{'total_problems':len(nums),'quick_answer_image_url':qa_url})
    print(f'  ✅ 등록 {set_id} 문항 {len(rows)} ({time.time()-t0:.0f}초)')
if __name__=='__main__': main()
