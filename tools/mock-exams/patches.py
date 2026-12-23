"""파서 보정(저장소 무수정, 런타임 몽키패치)."""
import re, base64, hashlib, sys
import pymupdf
import ko_parse, english_pipeline as ep, pipeline as kp
# 1) 국어 묶음 머리줄: '∼'(U+223C) 허용
ko_parse.RE_SET = re.compile(r'^\s*[\[［\]］]{0,2}\s*(\d+)\s*[～~〜⁓∼]\s*(\d+)\s*[\]］]')
# 2) 영어: 줄 크기는 공백이 아닌 첫 span 기준, 묶음 머리줄 13.5pt 허용(인천)
TOP, BOTTOM = ep.TOP, ep.BOTTOM
def read_doc(doc):
    pages = []
    for pn, page in enumerate(doc, 1):
        sx, sy = page.rect.width / 842, page.rect.height / 1191
        mid = 421
        def box(rect): return (rect[0]/sx, rect[1]/sy, rect[2]/sx, rect[3]/sy)
        lines, figs = [], []
        for b in page.get_text('dict')['blocks']:
            if b['type'] == 1:
                x0, y0, x1, y1 = box(b['bbox'])
                if y1 > TOP and y0 < BOTTOM and y0 > 200: figs.append({'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1, 'c': 0 if x0 < mid else 1})
                continue
            for l in b.get('lines', []):
                s = ''.join(sp['text'] for sp in l['spans']).strip()
                if not s: continue
                x0, y0, x1, y1 = box(l['bbox'])
                sp0 = next((sp for sp in l['spans'] if sp['text'].strip()), l['spans'][0])
                size = sp0['size'] / sx
                if y1 <= TOP or y0 >= BOTTOM or size >= 18: continue
                lines.append({'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1, 'size': size, 's': s, 'c': 0 if x0 < mid else 1})
        for dr in page.get_drawings():
            r = pymupdf.Rect(box(dr['rect']))
            if r.width > 30 and r.height > 10 and r.y0 > 200 and r.y0 < BOTTOM and r.width < 842 * 0.6:
                figs.append({'x0': r.x0, 'y0': r.y0, 'x1': r.x1, 'y1': r.y1, 'c': 0 if r.x0 < mid else 1})
        lines.sort(key=lambda l: (l['c'], l['y0'], l['x0']))
        pages.append({'no': pn, 'mid': mid, 'lines': lines, 'figs': figs, 'width': 842, 'sx': sx, 'sy': sy})
    return pages
ep.read_doc = read_doc
import inspect, textwrap
src = inspect.getsource(ep.find_events)
assert src.count("if m and l['size'] < 12.5:") == 1
src = src.replace("if m and l['size'] < 12.5:", "if m and l['size'] < 14:")
ns = {}; exec(textwrap.dedent(src), ep.__dict__, ns); ep.find_events = ns['find_events']
# 3) 국어: 영역 계산 전에 중복 번호 문항 제거(선지 5개짜리를 남김, 같으면 읽기 순서 앞)
def ko_extract(pdf, lo=1, hi=99):
    doc = pymupdf.open(stream=pdf, filetype='pdf')
    if doc.page_count > 40 or doc.is_encrypted: raise ValueError('암호 없는 40쪽 이하 PDF를 사용하세요.')
    pages = ko_parse.read_doc(doc)
    sets = ko_parse.parse_sets(pages)
    if not sets: raise ValueError('문항을 찾지 못했습니다.')
    notes = []
    # 교육청 쪽 머리띠('고1'·'국어영역3', y1<155) 제거 — 영역 계산에만 반영(평가원 본문은 159pt 부터)
    for pg in pages:
        pg['lines'] = [l for l in pg['lines'] if not (l['y1'] < 160 and re.fullmatch(r'\s*(고\s*\d|국어\s*영역\s*\d*|영어\s*영역\s*\d*|\d{1,2})\s*', l['s']))]
    allq = [(s, q) for s in sets for q in s['qs']]
    byno = {}
    for s, q in allq: byno.setdefault(q['no'], []).append((s, q))
    for no, lst in byno.items():
        if len(lst) < 2: continue
        lst_sorted = sorted(lst, key=lambda sq: (-(sq[0]['from'] != sq[0]['to'] and sq[0]['from'] <= no <= sq[0]['to']), sq[1]['p'], sq[1]['c'], sq[1]['y']))
        keep = lst_sorted[0]
        for s, q in lst:
            if q is keep[1]: continue
            s['qs'].remove(q); notes.append(f"dup {no} dropped (set {s['range']}, p{q['p']}, choices {len(q.get('choices') or [])})")
    sets = [s for s in sets if s['qs']]
    events = []
    for si, s in enumerate(sets):
        s['sourceRegions'] = []
        for q in s['qs']:
            q['sourceRegions'] = []; events.append((q['p'], q['c'], q['y'], q))
        if s['body']:
            candidates = [l for p in pages if p['no'] in s['pages'] for l in p['lines']
                          if (m := ko_parse.RE_SET.match(l['s'])) and int(m[1]) == s['from'] and int(m[2]) == s['to']]
            if candidates:
                l = candidates[0]; events.append((l['p'], l['c'], l['y0'], s))
            else: notes.append(f"set {s['range']} header line not found")
    events.sort(key=lambda x: x[:3])
    for i, (pn, col, y, owner) in enumerate(events):
        np_, nc, ny = events[i+1][:3] if i+1 < len(events) else (len(doc)+1, 0, 0)
        start, end = (pn-1)*2+col, (np_-1)*2+nc
        for ci in range(start, min(end+1, len(doc)*2)):
            p, c = ci//2+1, ci%2
            pg = pages[p-1]
            lines = [l for l in pg['lines'] if l['c'] == c]; figs = [f for f in pg['figs'] if f['c'] == c]
            if not lines: continue
            top = y-5 if ci == start else min(l['y0'] for l in pg['lines'])-6
            bottom = max([l['y1'] for l in lines]+[f['y1'] for f in figs])+8
            if ci == end: bottom = min(bottom, ny-7)
            footer = [l['y0']-12 for l in lines if '확인 사항' in l['s']]
            if footer: bottom = min(bottom, min(footer))
            content = [l for l in lines if l['y0'] >= top-1 and l['y1'] <= bottom+1]
            images = [f for f in figs if top-1 <= f['y0'] < bottom]
            if not content and not images: continue
            bottom = min(bottom, max([l['y1'] for l in content]+[f['y1'] for f in images])+8)
            x = max(0, min([l['x0'] for l in lines]+[f['x0'] for f in figs])-7)
            X = min(doc[p-1].rect.width, max([l['x1'] for l in lines]+[f['x1'] for f in figs])+7)
            if c == 0: X = min(X, pg['mid']-5)
            else: x = max(x, pg['mid']+5)
            if bottom <= top: raise ValueError('원본 영역 경계 오류')
            owner['sourceRegions'].append({'page':p, 'column':c, 'rect':[x,top,X,bottom]})
    selected = [s for s in sets if s['from'] >= lo and s['to'] <= hi]
    for s in selected:
        s.pop('pages', None)
        for owner in [s]+s['qs']:
            for r in owner['sourceRegions']:
                blob = doc[r['page']-1].get_pixmap(matrix=pymupdf.Matrix(1.5,1.5), clip=pymupdf.Rect(r['rect'])).tobytes('png')
                r['image'] = 'data:image/png;base64,'+base64.b64encode(blob).decode()
        for q in s['qs']:
            if not q['sourceRegions']: raise ValueError('문항 영역 누락: '+str(q['no']))
    return {'sets':selected, 'notes':notes}
