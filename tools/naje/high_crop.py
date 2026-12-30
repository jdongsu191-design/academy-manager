"""고등 2파일 N제(2027) 로컬 자르기 시험: 쪽마다 좌·우 열 1문항, 위=번호 글자, 아래=첫 괘선 위(없으면 바닥글 위) → 뒤 흰 여백 다듬기"""
import sys, os, re, io
import pymupdf as fitz
from PIL import Image
SCALE=3.0
def page_problems(doc):
    """{number: dict(page, col, x1,x2, top, cut)} — pt 단위"""
    out={}
    for pn,pg in enumerate(doc,1):
        W,H=pg.rect.width,pg.rect.height
        words=pg.get_text('words')
        mks=[]
        for w in words:
            m=re.match(r'^(\d{1,3})[｜|]',w[4])
            if m and w[1]>60 and w[1]<H*0.9: mks.append((int(m[1]),fitz.Rect(w[:4])))
        if not mks or len(mks)>4: continue   # 빠른정답/체크표 쪽 제외
        # 괘선(답 쓰는 줄): 열 폭의 90% 이상이 연한 회색(150~245)인 얇은 가로 띠 — 픽셀로 찾는다(그리기 객체로는 안 잡힘)
        pix=pg.get_pixmap(matrix=fitz.Matrix(1.5,1.5),colorspace=fitz.csGRAY); img=Image.frombytes('L',(pix.width,pix.height),pix.samples); px=img.load()
        gx=W/2
        for n,mr in mks:
            col=0 if mr.x0<W*0.45 else 1
            x1,x2=(gx-4,W-18) if col else (18,gx-6)
            L,R=int((x1+12)*1.5),int((x2-12)*1.5); first=None
            S=1.5; y0,y1=int((mr.y1+2)*S), int(H*0.92*S)
            def rowkind(y):
                vals=[px[x,y] for x in range(L,R,2)]
                if sum(1 for v in vals if v<150)>=3: return 'dark'
                if sum(1 for v in vals if 150<=v<=245)/len(vals)>=0.9: return 'line'
                if sum(1 for v in vals if v>=245)/len(vals)>=0.98: return 'white'
                return 'ink'
            kinds=[rowkind(y) for y in range(y0,y1)]
            # 괘선 줄: 'line' 행 뒤에 흰 행만 이어지다가 다음 'line' 이 10~25pt 안에 오는 첫 자리 (조건 상자 테두리는 안에 글자가 있어 제외)
            lines=[i for i in range(len(kinds)) if kinds[i]=='line' and (i==0 or kinds[i-1]!='line')]
            def clean(a,b):   # a~b 사이에 글자 없음: dark 없음, ink 는 괘선 번짐(연속 3행 이하)만
                run=0
                for k in kinds[a:b]:
                    if k=='dark': return False
                    run=run+1 if k=='ink' else 0
                    if run>3: return False
                return True
            idx=None
            for i in range(len(lines)-1):
                if 8<=(lines[i+1]-lines[i])/S<=40 and clean(lines[i],lines[i+1]): idx=i; break
            if idx is not None:
                while idx>0 and 8<=(lines[idx]-lines[idx-1])/S<=40 and clean(lines[idx-1],lines[idx]): idx-=1   # 앞쪽 괘선으로 거슬러 올라감
                first=y0/S+lines[idx]/S
            cut=(first-3) if first else H*0.92
            out[n]=dict(page=pn,col=col,x1=x1,x2=x2,top=max(0,mr.y0-6),cut=cut,ruled=bool(first))
    return out
def render(doc,p):
    pg=doc[p['page']-1]
    pix=pg.get_pixmap(matrix=fitz.Matrix(SCALE,SCALE),clip=fitz.Rect(p['x1'],p['top'],p['x2'],p['cut']))
    img=Image.frombytes('RGB',(pix.width,pix.height),pix.samples)
    g=img.convert('L'); W,H=g.size; px=g.load()
    last=0
    for y in range(H):
        if any(px[x,y]<235 for x in range(0,W,2)): last=y
    img=img.crop((0,0,W,min(H,last+int(8*SCALE))))
    return img
if __name__=='__main__':
    src,out=sys.argv[1],sys.argv[2]; os.makedirs(out,exist_ok=True)
    doc=fitz.open(src); probs=page_problems(doc)
    nums=sorted(probs); print('문항',len(nums),nums[0],'~',nums[-1],'빠짐',sorted(set(range(1,nums[-1]+1))-set(nums)))
    hs=[]
    for n in nums:
        img=render(doc,probs[n]); hs.append((img.height/SCALE,n))
        img.save(f'{out}/{n:02d}.jpg','JPEG',quality=88)
    hs.sort(); print('높이 pt 최소',hs[:5],'최대',hs[-5:], '괘선없음',[n for n in nums if not probs[n]['ruled']])
