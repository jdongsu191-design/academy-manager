"""Local answer/QR parser for high-school two-PDF Nje. No AI or database writes."""
import re
from collections import defaultdict
from urllib.parse import urlsplit
import pymupdf
from naje_pipeline import picture, data_url

MARK = re.compile(r'(\d{1,4})[｜|]')
def normalize(answer):
    return re.sub(r'\s+', '', answer).translate(str.maketrans('➀➁➂➃➄', '①②③④⑤'))

def page_qrs(page):
    import zxingcpp
    from PIL import Image
    found = {}
    # Always include 5x: a successful 3x page can still be missing some QR codes.
    for scale in (3, 5):
        pix = picture(page, scale=scale)
        for code in zxingcpp.read_barcodes(Image.frombytes('RGB',(pix.width,pix.height),pix.samples), formats=zxingcpp.BarcodeFormat.QRCode):
            u=code.text.strip(); parsed=urlsplit(u)
            if parsed.scheme not in ('https','http') or not parsed.hostname or parsed.username:continue
            corners=[code.position.top_left,code.position.top_right,code.position.bottom_left,code.position.bottom_right]
            r=pymupdf.Rect(min(p.x for p in corners)/scale,min(p.y for p in corners)/scale,max(p.x for p in corners)/scale,max(p.y for p in corners)/scale)
            # Deduplicate across scales by position, not URL (one URL can be printed twice).
            key=next((k for k,(url,box) in found.items() if url==u and abs(box.x0-r.x0)<5 and abs(box.y0-r.y0)<5),len(found))
            found[key]=(u,r)
    return list(found.values())

def map_qrs(markers, qrs, page_number):
    mapped=defaultdict(set); issues=[]
    for url,r in qrs:
        cx,cy=(r.x0+r.x1)/2,(r.y0+r.y1)/2
        candidates=sorted((abs((mr.y0+mr.y1)/2-cy),n) for n,mr in markers if mr.x1<=cx and cx-mr.x1<120)
        if not candidates or candidates[0][0]>=30 or (len(candidates)>1 and abs(candidates[0][0]-candidates[1][0])<.1):
            issues.append(f'정답 PDF {page_number}쪽 QR 문항 연결 실패');continue
        mapped[candidates[0][1]].add(url)
    return mapped,issues

def parse_answer_pdf(pdf,progress=lambda s:None):
    answers={};urls=defaultdict(set);issues=[];images=[];head_answers={}
    with pymupdf.open(stream=pdf,filetype='pdf') as doc:
        if doc.is_encrypted or not 1<=len(doc)<=120:raise ValueError('정답 PDF는 암호 없는 120쪽 이하 파일이어야 합니다.')
        for pn,pg in enumerate(doc,1):
            text=pg.get_text().replace('\x01',' ')
            if '빠른정답' in text:
                images.append(data_url(picture(pg)))
                for m in re.finditer(r'(\d{1,4})[｜|]\s*(\S+)',text):
                    n=int(m[1]);a=normalize(m[2])
                    if not 1<=n<=9999 or len(a)>300 or re.search(r'[\ue000-\uf8ff]',a):
                        issues.append(f'{n}번 빠른정답 문자 확인 필요');continue
                    if n in answers and answers[n]!=a:raise ValueError(f'{n}번 빠른정답 중복 충돌')
                    answers[n]=a
                continue
            progress(f'정답 PDF QR 인식 {pn}/{len(doc)}쪽')
            words=pg.get_text('words');markers=[(int(m[1]),pymupdf.Rect(w[:4])) for w in words if (m:=re.fullmatch(r'(\d{1,4})[｜|]',w[4]))]
            mapped,warnings=map_qrs(markers,page_qrs(pg),pn);issues+=warnings
            for n,values in mapped.items():urls[n].update(values)
            for n,mr in markers:
                near=sorted((w[0],w[4]) for w in words if mr.x1<=w[0]<mr.x1+85 and abs((w[1]+w[3])/2-(mr.y0+mr.y1)/2)<8)
                if near:
                    a=normalize(near[0][1])
                    if re.fullmatch(r'[①②③④⑤0-9+−\-./]+',a):head_answers[n]=a
    if not answers:raise ValueError('정답 PDF에서 빠른정답을 찾지 못했습니다.')
    for n,values in urls.items():
        if len(values)>1:raise ValueError(f'{n}번에 서로 다른 QR이 연결됐습니다.')
    for n,a in head_answers.items():
        if n in answers and answers[n]!=a:issues.append(f'{n}번 정답 불일치(빠른정답 {answers[n]}, 해설 {a})')
    return {'answers':{str(n):a for n,a in answers.items()},'qr':{n:next(iter(v)) for n,v in urls.items()},'issues':issues,'answerPages':images}

def merge_answers(result, parsed):
    numbers={p['number'] for p in result['problems']}
    result['answers']=parsed['answers'];result['answerPages']=parsed['answerPages']
    result['issues']=[s for s in result['issues'] if not re.match(r'^\d+번 정답 미인식:',s)]+parsed['issues']
    for p in result['problems']:
        n=p['number'];p['qrUrl']=parsed['qr'].get(n)
        if not p['qrUrl']:result['issues'].append(f'{n}번 QR을 읽지 못했습니다. 원본 확인 필요')
        if not result['answers'].get(str(n)):result['issues'].append(f'{n}번 정답 미인식: 직접 확인/입력 필요')
    extra=(set(map(int,parsed['answers']))|set(parsed['qr']))-numbers
    if extra:result['issues'].append('정답/QR만 있고 문항이 없는 번호: '+','.join(map(str,sorted(extra))))
    result['twoFile']=True
    return result
