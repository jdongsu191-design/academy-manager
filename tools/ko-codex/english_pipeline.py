"""영어 모의고사(수능형 1~45) 원본 영역 추출 — 국어 pipeline 과 같은 결과 형식(sets/qs/sourceRegions). DB 쓰기 없음.

실측 기준(2027 수능 영어, A3 2단 842×1191pt, 홀수형 8쪽 + 짝수형 8쪽):
  · 문항 시작 = 단 왼쪽 끝(x≈88 / 437)에서 'N. ' 로 시작하는 13pt 줄. 31~34(빈칸)는 번호 뒤에 영어 본문이 바로 온다
  · 묶음 머리 = '[41～42]' 11.4pt. '다음 글을 읽고 / 다음을 듣고' 면 공통 지문(세트 본문), 그 밖([31～34] 등)은 지시문이라 다음 문항 영역에 붙인다
  · [3점] 은 발문 끝에 붙는다(정답표 배점이 있으면 그쪽이 우선)
  · 쪽 머리(≤150pt)·꼬리(≥1075pt, '* 확인 사항')는 제외. 짝수형은 번호가 처음 되풀이되는 쪽부터 버린다
"""
import base64
import hashlib
import re

import pymupdf

RE_Q = re.compile(r'^\s*(\d{1,2})\.(\s|$)')        # 36~39 는 '36.' 번호만 한 줄
RE_SET = re.compile(r'^\s*\[(\d{1,2})\s*[~∼～\-]\s*(\d{1,2})\]')
TOP, BOTTOM = 150, 1075          # 본문 세로 범위(pt) — 머리·꼬리 제외
SHARED = ('다음 글을 읽고', '다음을 듣고')


def area_of(no):
    return '듣기' if no <= 17 else '독해'


def read_doc(doc):
    pages = []
    for pn, page in enumerate(doc, 1):
        # Compare layout in reference-page units; convert crops back before rendering.
        sx, sy = page.rect.width / 842, page.rect.height / 1191
        mid = 421
        def box(rect):
            return (rect[0]/sx, rect[1]/sy, rect[2]/sx, rect[3]/sy)
        lines, figs = [], []
        for b in page.get_text('dict')['blocks']:
            if b['type'] == 1:
                x0, y0, x1, y1 = box(b['bbox'])
                if y1 > TOP and y0 < BOTTOM and y0 > 200:                      # 쪽 머리 로고 제외
                    figs.append({'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1, 'c': 0 if x0 < mid else 1})
                continue
            for l in b.get('lines', []):
                s = ''.join(sp['text'] for sp in l['spans']).strip()
                if not s:
                    continue
                x0, y0, x1, y1 = box(l['bbox'])
                if y1 <= TOP or y0 >= BOTTOM or (l['spans'][0]['size'] / sx) >= 18:   # 쪽 번호·제목·홀수형 배지
                    continue
                lines.append({'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1, 'size': (l['spans'][0]['size'] / sx), 's': s, 'c': 0 if x0 < mid else 1})
        for dr in page.get_drawings():                       # 표·상자 테두리(듣기 10번 표 등)
            r = pymupdf.Rect(box(dr['rect']))
            if r.width > 30 and r.height > 10 and r.y0 > 200 and r.y0 < BOTTOM and r.width < 842 * 0.6:
                figs.append({'x0': r.x0, 'y0': r.y0, 'x1': r.x1, 'y1': r.y1, 'c': 0 if r.x0 < mid else 1})
        lines.sort(key=lambda l: (l['c'], l['y0'], l['x0']))
        pages.append({'no': pn, 'mid': mid, 'lines': lines, 'figs': figs, 'width': 842, 'sx': sx, 'sy': sy})
    return pages


def col_left(page, c):
    xs = [l['x0'] for l in page['lines'] if l['c'] == c]
    return min(xs) if xs else (90 if c == 0 else page['mid'] + 15)


def find_events(pages):
    """문항·공통지문 시작점. 반환: events[(page, col, y, owner)], sets, last_page"""
    seen, sets, events, byno = set(), [], [], {}
    last_page = len(pages)
    for pg in pages:
        pending = {0: None, 1: None}                         # 단별 지시문 머리([31～34] 등) — 다음 문항 시작점을 끌어올린다
        dup = False
        for l in pg['lines']:
            left = col_left(pg, l['c'])
            if l['x0'] > left + 20:
                continue
            m = RE_SET.match(l['s'])
            if m and l['size'] < 12.5:
                a, b = int(m[1]), int(m[2])
                if any(s['from'] == a and s['to'] == b for s in sets):
                    dup = True; break
                if any(k in l['s'] for k in SHARED):
                    s = {'range': f'{a}~{b}', 'area': area_of(a), 'from': a, 'to': b, 'body': True, 'qs': [], 'sourceRegions': []}
                    sets.append(s); events.append((pg['no'], l['c'], l['y0'], s))
                else:
                    pending[l['c']] = l['y0']
                continue
            m = RE_Q.match(l['s'])
            if m and l['size'] >= 12.5:
                no = int(m[1])
                if no in seen:
                    dup = True; break
                seen.add(no)
                y = pending[l['c']] if pending[l['c']] is not None else l['y0']
                pending[l['c']] = None
                q = {'no': no, 'pts': 2, 'p': pg['no'], 'c': l['c'], 'y': y, 'sourceRegions': []}
                byno[no] = q
                shared = next((s for s in sets if s['body'] and s['from'] <= no <= s['to']), None)
                if shared:
                    shared['qs'].append(q)
                else:
                    s = {'range': str(no), 'area': area_of(no), 'from': no, 'to': no, 'body': False, 'qs': [q], 'sourceRegions': []}
                    sets.append(s)
                events.append((pg['no'], l['c'], y, q))
        if dup:
            last_page = pg['no'] - 1
            break
    sets = [s for s in sets if s['qs']]
    events = [e for e in events if e[0] <= last_page]
    events.sort(key=lambda e: e[:3])
    return events, sets, last_page


def extract_english(pdf, lo=1, hi=99):
    doc = pymupdf.open(stream=pdf, filetype='pdf')
    if doc.page_count > 40 or doc.is_encrypted:
        raise ValueError('암호 없는 40쪽 이하 PDF를 사용하세요.')
    pages = read_doc(doc)
    events, sets, last_page = find_events(pages)
    if not events:
        raise ValueError('문항을 찾지 못했습니다. 글자 추출이 되는 영어 문제지 PDF 인지 확인하세요.')
    pages = pages[:last_page]
    for i, (pn, col, y, owner) in enumerate(events):
        np_, nc, ny = events[i + 1][:3] if i + 1 < len(events) else (last_page + 1, 0, 0)
        start, end = (pn - 1) * 2 + col, (np_ - 1) * 2 + nc
        for ci in range(start, min(end + 1, last_page * 2)):
            p, c = ci // 2 + 1, ci % 2
            pg = pages[p - 1]
            lines = [l for l in pg['lines'] if l['c'] == c]
            figs = [f for f in pg['figs'] if f['c'] == c]
            if not lines and not figs:
                continue
            top = y - 5 if ci == start else min([l['y0'] for l in lines] + [f['y0'] for f in figs]) - 6
            bottom = max([l['y1'] for l in lines] + [f['y1'] for f in figs]) + 8
            if ci == end:
                bottom = min(bottom, ny - 7)
            footer = [l['y0'] - 12 for l in lines if '확인 사항' in l['s']]
            if footer:
                bottom = min(bottom, min(footer))
            content = [l for l in lines if l['y0'] >= top - 1 and l['y1'] <= bottom + 1]
            images = [f for f in figs if top - 1 <= f['y0'] < bottom]
            if not content and not images:
                continue
            bottom = min(bottom, max([l['y1'] for l in content] + [f['y1'] for f in images]) + 8)
            x = max(0, min([l['x0'] for l in lines] + [f['x0'] for f in figs]) - 7)
            X = min(pg['width'], max([l['x1'] for l in lines] + [f['x1'] for f in figs]) + 7)
            if c == 0:
                X = min(X, pg['mid'] - 5)
            else:
                x = max(x, pg['mid'] + 5)
            if bottom <= top:
                raise ValueError('원본 영역 경계 오류: ' + str(owner.get('no') or owner.get('range')))
            owner['sourceRegions'].append({'page': p, 'column': c, 'rect': [x, top, X, bottom]})
            if 'no' in owner and any('[3점]' in l['s'] for l in content):
                owner['pts'] = 3
    selected = []
    for s in sets:
        qs = [q for q in s['qs'] if lo <= q['no'] <= hi]
        if qs:
            selected.append({**s, 'qs': qs})
    if not selected:
        raise ValueError('선택한 범위에 문항이 없습니다.')
    for s in selected:
        for owner in [s] + s['qs']:
            for r in owner['sourceRegions']:
                pg = pages[r['page'] - 1]
                r['rect'] = [v * (pg['sx'] if i % 2 == 0 else pg['sy']) for i, v in enumerate(r['rect'])]
                blob = doc[r['page'] - 1].get_pixmap(matrix=pymupdf.Matrix(1.5, 1.5), clip=pymupdf.Rect(r['rect'])).tobytes('png')
                r['image'] = 'data:image/png;base64,' + base64.b64encode(blob).decode()
        for q in s['qs']:
            if not q['sourceRegions']:
                raise ValueError('문항 영역 누락: ' + str(q['no']))
    nums = sorted(q['no'] for s in selected for q in s['qs'])
    missing = sorted(set(range(max(lo, nums[0]), min(hi, nums[-1]) + 1)) - set(nums))
    warnings = ['문항 번호 누락 확인 필요: ' + ', '.join(map(str, missing))] if missing else []
    return {'warnings': warnings, 'sets': selected, 'sourceHash': hashlib.sha256(pdf).hexdigest(),
            'stats': {'pages': len(doc), 'used_pages': last_page, 'qs': sum(len(s['qs']) for s in selected)}, 'draft': True, 'subject': 'english'}


def parse_answers_english(pdf):
    """정답표(문항 번호·정답·배점 표, 홀수형 1쪽) → rows[{no, answer, points, elective:'공통'}]"""
    doc = pymupdf.open(stream=pdf, filetype='pdf')
    if doc.page_count > 4:
        raise ValueError('정답표 PDF 가 아닙니다.')
    circ = '①②③④⑤'
    words = [w[4] for w in doc[0].get_text('words')]
    found = {}
    for i in range(len(words) - 2):
        a, b, c = words[i], words[i + 1], words[i + 2]
        if a.isdecimal() and a.isascii() and 1 <= int(a) <= 45 and b in circ and c.isdecimal() and c.isascii() and int(a) not in found:
            found[int(a)] = {'no': int(a), 'answer': circ.index(b) + 1, 'points': int(c), 'elective': '공통'}
    if len(found) < 10:
        raise ValueError('정답표에서 문항·정답·배점을 읽지 못했습니다.')
    return {'rows': [found[k] for k in sorted(found)], 'pages': doc.page_count, 'subject': 'english'}
