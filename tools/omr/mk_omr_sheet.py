# -*- coding: utf-8 -*-
"""베티 모의고사 OMR 답안지 인쇄용 PDF 생성기 (v5 원판 복원판)

원본 한/글 답안지(.hwp) → PDF 변환 → A4 가로에 0.95배로 얹고
촬영 인식용 요소(모서리 표식 4개·보조 표식 4개·유의사항 띠·하단 안내 문구·'청라관' 가림)를 덧그린다.
그 다음 완성된 PDF 에서 ⓪~⑨ 글자 중심을 읽어 칸 좌표(_coords.json)와
assets/omr-forms.json 용 양식 정의(_form.json)를 함께 만든다.

사용:
  python tools/omr/mk_omr_sheet.py --kind g12 --hwp "...답안지(청라).hwp" --out reports
  python tools/omr/mk_omr_sheet.py --kind g3  --hwp "...답안지_고3용(청라).hwp" --out reports
  python tools/omr/mk_omr_sheet.py --kind jk  --hwp "reports/베티모의고사 답안지_준킬러(원본).hwp" --out reports
  (--base-pdf 로 이미 변환된 PDF 를 줄 수도 있다. --hwp 는 한/글이 설치된 PC 에서만 동작)

좌표 단위: 설계값은 mm, 그리기는 pt(1/72in). 모서리·보조 표식은 기존 v5 원판(Chrome 로 찍은 것이라
px 격자에 맞춰져 있음)과 똑같은 pt 값을 그대로 쓴다 → 새로 찍어도 기존 인쇄물·omr-forms.json 과 일치.
"""
import argparse, json, os, shutil, sys, tempfile
import pymupdf as fitz

MM = 72 / 25.4
PAGE_W, PAGE_H = 297 * MM, 210 * MM      # A4 가로
SCALE = 0.95
OFFSET_MM = (7.43, 5.25)                 # 원본을 얹는 위치(좌상단, mm)
Y_SHIFT_PT = 0.316                       # 기존 원판 전체가 아래로 0.316pt 밀려 있음(Chrome 인쇄 흔적) → 그대로 맞춘다
FONT_DIR = 'C:/Windows/Fonts/'
FONT_BOLD = FONT_DIR + 'malgunbd.ttf'
FONT_REG = FONT_DIR + 'malgun.ttf'
FONT_SYM = FONT_DIR + 'seguisym.ttf'     # 맑은 고딕에 ⓪(U+24EA) 이 없어 Segoe UI Symbol 로 대체
CIRCLED = '⓪①②③④⑤⑥⑦⑧⑨'

KINDS = {
    'g12': dict(label='고1·2용', version='BETY-OMR-g12-v5', title='베티_OMR_답안지_고1·2용_인쇄용', offset=OFFSET_MM),
    'g3':  dict(label='고3용',   version='BETY-OMR-g3-v5',  title='베티_OMR_답안지_고3용_인쇄용', offset=OFFSET_MM),
    # 2026-12-07 코드번호(8자리) 칸이 들어간 새 양식: 원본 틀이 10.5~191mm 라 띠(21mm)와 안내문(200mm) 사이 가운데에 얹는다
    'code': dict(label='고1·2용(코드번호)', version='BETY-OMR-g12c-v6', title='베티_OMR_답안지_고1·2용_코드번호_인쇄용', offset=(7.0, 14.7),
                 foot_label='고1·2용'),   # 하단 줄이 길어지면 아래 보조 표식(x 146.8~150.3mm)과 겹친다
    # 2026-12-07 고3 코드번호 양식: 원본 틀이 x 13.3~290 · y 17.1~195.5mm 로 더 커서 0.95 배 뒤 세로 169.5mm → 띠(21mm)와 아래 보조 표식(199mm) 사이 가운데(위아래 4.2mm), 가로는 가운데
    'code3': dict(label='고3용(코드번호)', version='BETY-OMR-g3c-v6', title='베티_OMR_답안지_고3용_코드번호_인쇄용', offset=(4.4, 9.0),
                  foot_label='고3용'),
    # 2026-12-07 준킬러(18문항) 코드번호 양식: 원본 틀이 x 11.8~284.9 · y 10.5~199.0mm(188.5mm) 라 0.95 배로는 띠(21mm)~모서리 표식(199mm) 178mm 안에 못 들어간다
    #   → 이 양식만 0.91 배(세로 171.6mm, 위아래 3.2mm 여유, 가로 가운데). 코드표는 자리가 행·숫자가 열(g12c·g3c 와 반대 방향)
    'jk': dict(label='준킬러(코드번호)', version='BETY-OMR-jk-v6', title='베티_OMR_답안지_준킬러_코드번호_인쇄용', offset=(13.5, 14.2),
               scale=0.91, foot_label='준킬러'),
}

# ── 인식용 표식 (pt, 기존 원판 실측값) ─────────────────────────────────────────
# 설계값: 모서리 표식 중심 (7.5,7.5)(289.5,7.5)(7.5,202.5)(289.5,202.5)mm, 한 변 7mm, 흰 띠 3.5mm, 중심점 1.4mm (TR 은 중심점 없음)
#         보조 표식 중심 (148.5,5.75)(148.5,204.25)(5.75,105)(291.25,105)mm, 한 변 3.5mm
FIDUCIAL_RECTS = [  # (x0,y0,x1,y1, 색) — y 에는 Y_SHIFT_PT 가 이미 포함
    (11.25, 11.566, 31.5, 31.816, 0), (16.5, 16.816, 26.25, 26.566, 1), (19.5, 19.816, 23.25, 23.566, 0),        # TL
    (810.75, 11.566, 830.25, 31.816, 0), (816.0, 16.816, 825.75, 26.566, 1),                                       # TR (점 없음)
    (11.25, 564.316, 31.5, 584.566, 0), (16.5, 569.566, 26.25, 579.316, 1), (19.5, 572.566, 23.25, 576.316, 0),  # BL
    (810.75, 564.316, 830.25, 584.566, 0), (816.0, 569.566, 825.75, 579.316, 1), (819.0, 572.566, 822.75, 576.316, 0),  # BR
    (416.25, 11.566, 426.0, 21.316, 0), (416.25, 574.066, 426.0, 584.566, 0),                                     # 보조 상·하
    (11.25, 292.816, 21.0, 302.566, 0), (820.5, 292.816, 830.25, 302.566, 0),                                     # 보조 좌·우
]
FIDUCIALS_META = {
    'TL': dict(cx=7.5, cy=7.5, size_mm=7.0, center_dot=True),
    'TR': dict(cx=289.5, cy=7.5, size_mm=7.0, center_dot=False),
    'BL': dict(cx=7.5, cy=202.5, size_mm=7.0, center_dot=True),
    'BR': dict(cx=289.5, cy=202.5, size_mm=7.0, center_dot=True),
}
AUX_META = [dict(cx=148.5, cy=5.75), dict(cx=148.5, cy=204.25), dict(cx=5.75, cy=105.0), dict(cx=291.25, cy=105.0)]

# ── 유의사항 띠 ───────────────────────────────────────────────────────────────
BAND_RECT = (45.375, 25.441, 796.125, 59.191)   # 선 중심 기준 pt (mm 로 16.0~280.9 × 9.0~20.9)
BAND_RADIUS_PT = 3.87
NBSP = chr(0xA0)
NOTICE = [
    # (x_mm, y_mm(baseline), size, [(text, font), ...])
    (20.261, 16.516, 11.5, [('유의사항', FONT_BOLD)]),
    (41.486, 13.87, 9.0, [('① 진한 검은색 컴퓨터용 사인펜으로 칠하세요. (연필은 아주 진하게)' + NBSP * 3 + ' ② 동그라미 안을 빈틈없이 꽉 채우세요. 체크·점·반만 칠하면 읽지 못합니다.', FONT_BOLD)]),
    # 둘째 줄은 글꼴이 섞여 조각마다 x 를 원판 실측값으로 고정(글꼴 폭 계산 차이로 겹치지 않게)
    (41.486, 18.368, 9.0, [('③ 주관식은 백·십·일 세 자리를 모두 칠하세요. 답이 한 자리면 백·십의 자리에 0을 칠합니다. ' + NBSP + '예) 7 → ', FONT_BOLD),
                           (188.028, '⓪', FONT_SYM), (192.319, '⓪', FONT_SYM),
                           (195.494, ' ⑦ ' + NBSP + '/' + NBSP + ' 42 → ', FONT_BOLD), (214.732, '⓪', FONT_SYM),
                           (217.907, ' ④ ② ' + NBSP + '/' + NBSP + ' 365 → ③ ⑥ ⑤', FONT_BOLD)]),
]
FOOT_SIZE = 6.3
FOOT_COLOR = (0x44 / 255,) * 3
FOOT1 = '컴퓨터용 사인펜 권장(연필도 가능, 진하게 칠하세요) · 접거나 구기지 마세요 · 표의 배점은 참고용(채점은 회차 설정 기준)'
FOOT2 = 'BMAPS 에서 회차를 고른 뒤, 밝은 곳에서 네 모서리 표식이 모두 보이게 정면에서 촬영하세요 · {version} · {label}'
FOOT_POS = [(15.999, 203.047), (15.999, 206.222)]   # mm (baseline)
COVER_WORD, COVER_PAD_MM = '청라관', 1.2


def hwp_to_pdf(src, out_pdf):
    """한/글 COM 으로 변환. 네트워크 경로는 열리지 않을 수 있어 로컬에 복사해서 연다."""
    import win32com.client
    tmp = os.path.join(tempfile.mkdtemp(), 'src.hwp')
    shutil.copy(src, tmp)
    hwp = win32com.client.Dispatch('HWPFrame.HwpObject')
    try:
        hwp.RegisterModule('FilePathCheckDLL', 'FilePathCheckerModule')
    except Exception:
        pass
    assert hwp.Open(tmp, 'HWP', 'forceopen:true'), '한/글 열기 실패: ' + src
    try:
        assert hwp.SaveAs(out_pdf, 'PDF', ''), 'PDF 저장 실패'
    finally:
        hwp.Quit()
    return out_pdf


def _font(path):
    return fitz.Font(fontfile=path)


def compose(base_pdf, kind):
    meta = KINDS[kind]
    src = fitz.open(base_pdf)
    sp = src[0]
    doc = fitz.open()
    page = doc.new_page(width=PAGE_W, height=PAGE_H)
    scale = meta.get('scale', SCALE)
    ox, oy = meta['offset'][0] * MM, meta['offset'][1] * MM + Y_SHIFT_PT
    target = fitz.Rect(ox, oy, ox + sp.rect.width * scale, oy + sp.rect.height * scale)
    page.show_pdf_page(target, src, 0)

    sh = page.new_shape()
    # '청라관' 가림 (원본 글자 위치를 변환해 흰 상자)
    for r in sp.search_for(COVER_WORD):
        rr = fitz.Rect(r.x0 * scale + ox, r.y0 * scale + oy, r.x1 * scale + ox, r.y1 * scale + oy)
        pad = COVER_PAD_MM * MM
        sh.draw_rect(fitz.Rect(rr.x0 - pad, rr.y0 - pad, rr.x1 + pad, rr.y1 + pad))
        sh.finish(fill=(1, 1, 1), color=None)
    # 모서리·보조 표식
    for x0, y0, x1, y1, c in FIDUCIAL_RECTS:
        sh.draw_rect(fitz.Rect(x0, y0, x1, y1))
        sh.finish(fill=(c, c, c), color=None)
    # 유의사항 띠
    br = fitz.Rect(*BAND_RECT)
    sh.draw_rect(br, radius=BAND_RADIUS_PT / min(br.width, br.height))
    sh.finish(fill=(1, 1, 1), color=(0, 0, 0), width=0.75)
    sh.commit()

    # 문구
    fonts = {}
    def put(x_mm, y_mm, size, pieces, color=(0, 0, 0)):
        x = x_mm * MM
        y = y_mm * MM
        for piece in pieces:
            if len(piece) == 3:            # (x_mm, text, font) → 지정 위치에서 시작
                x = piece[0] * MM
                piece = piece[1:]
            text, fpath = piece
            if fpath not in fonts:
                fonts[fpath] = _font(fpath)
            extra = dict(render_mode=2, border_width=0.025) if fpath == FONT_SYM else {}   # 대체 글꼴 ⓪ 은 가늘어서 살짝 굵게
            page.insert_text(fitz.Point(x, y), text, fontsize=size, fontname='F' + os.path.basename(fpath).split('.')[0], fontfile=fpath, color=color, **extra)
            x += fonts[fpath].text_length(text, fontsize=size)
    for x_mm, y_mm, size, pieces in NOTICE:
        put(x_mm, y_mm, size, pieces)
    put(FOOT_POS[0][0], FOOT_POS[0][1], FOOT_SIZE, [(FOOT1, FONT_REG)], FOOT_COLOR)
    put(FOOT_POS[1][0], FOOT_POS[1][1], FOOT_SIZE, [(FOOT2.format(version=meta['version'], label=meta.get('foot_label', meta['label'])), FONT_REG)], FOOT_COLOR)
    return doc


# ── 칸 좌표 추출 ──────────────────────────────────────────────────────────────
def _chars(page, refine=True):
    out = []
    for b in page.get_text('rawdict')['blocks']:
        for l in b.get('lines', []):
            for s in l['spans']:
                for ch in s['chars']:
                    bb = ch['bbox']
                    out.append(dict(c=ch['c'], font=s['font'], size=s['size'],
                                    cx=(bb[0] + bb[2]) / 2 / MM, cy=(bb[1] + bb[3]) / 2 / MM,
                                    x0=bb[0] / MM, x1=bb[2] / MM, y0=bb[1] / MM, y1=bb[3] / MM))
    if refine:
        _refine_circles(page, [c for c in out if c['c'] in CIRCLED])
    return out


REFINE_DPI = 600


def _refine_circles(page, circ):
    """글자 상자 중심은 폰트 메트릭에 따라 0.1~0.4mm 흔들린다 → 실제로 찍힌 동그라미의 어두운 픽셀 무게중심으로 보정."""
    import numpy as np
    pix = page.get_pixmap(dpi=REFINE_DPI, colorspace=fitz.csGRAY)
    img = 255 - np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.h, pix.w).astype(float)
    px = REFINE_DPI / 25.4
    R = 2.7 * px   # 동그라미 바깥 반지름 ≈2.2mm + 시작점 오차. 이웃 칸(6mm 이상)은 들어오지 않는다
    for c in circ:
        cx, cy = c['cx'] * px, c['cy'] * px   # 글자 상자 중심에서 시작해 원형 창으로 3번 다시 잰다
        for _ in range(3):
            x0, x1 = int(cx - R), int(cx + R) + 2
            y0, y1 = int(cy - R), int(cy + R) + 2
            win = img[y0:y1, x0:x1].copy()
            # 창을 끝까지 가로지르는 어두운 줄(표 테두리)은 지운다 — 맨 오른쪽 열은 테두리가 2.7mm 안에 있다
            win[:, (win > 96).mean(axis=0) > 0.9] = 0
            win[(win > 96).mean(axis=1) > 0.9, :] = 0
            ys, xs = np.indices(win.shape)
            mask = np.hypot(xs + x0 + 0.5 - cx, ys + y0 + 0.5 - cy) <= R
            w = (win * mask).sum()
            if w <= 0:
                break
            cx = x0 + ((win * mask) * xs).sum() / w + 0.5
            cy = y0 + ((win * mask) * ys).sum() / w + 0.5
        c['cx'], c['cy'] = cx / px, cy / px


def _cluster(vals, gap):
    """값을 정렬해 간격이 gap 보다 큰 곳에서 끊는다(반올림 버킷 대신)."""
    vals = sorted(vals)
    groups, cur = [], [vals[0]]
    for v in vals[1:]:
        if v - cur[-1] > gap:
            groups.append(cur); cur = [v]
        else:
            cur.append(v)
    groups.append(cur)
    return groups


def extract_cells(page):
    chars = _chars(page)
    # 유의사항 띠(y<22mm)의 예시 글자는 제외
    circ = [c for c in chars if c['c'] in CIRCLED and c['cy'] > 22]
    nums = [c for c in chars if c['c'].isdigit() and c['c'] in '0123456789' and c['cy'] > 22]
    # 숫자 글자 → 토큰(같은 줄, 이웃한 자리)
    nums.sort(key=lambda c: (round(c['cy'], 1), c['cx']))
    tokens = []
    for c in nums:
        if tokens and abs(tokens[-1]['cy'] - c['cy']) < 0.8 and -0.6 < c['x0'] - tokens[-1]['x1'] < c['size'] / MM * 0.6:   # 글자 상자가 살짝 겹치는 글꼴도 있다
            tokens[-1]['t'] += c['c']; tokens[-1]['x1'] = c['x1']; tokens[-1]['cx'] = (tokens[-1]['x0'] + c['x1']) / 2
        else:
            tokens.append(dict(t=c['c'], cx=c['cx'], cy=c['cy'], x0=c['x0'], x1=c['x1']))

    choice, short, code = {}, {}, {}
    used = set()
    # 코드번호(가로형): 한 줄에 ⓪~⑨ 10개가 나란히 있고 왼쪽에 자리 숫자(1~8)가 있는 줄 — 준킬러 양식.
    # 객관식보다 먼저 걸러낸다(이 줄의 ①~⑤ 가 객관식 줄로 잡히지 않게). 세로형 코드표(g12c·g3c)는 아래 열 단계에서 잡힌다
    for g in _cluster([c['cy'] for c in circ], 2.0):
        row = sorted([c for c in circ if g[0] <= c['cy'] <= g[-1]], key=lambda c: c['cx'])
        if ''.join(c['c'] for c in row) != CIRCLED:
            continue
        ry = sum(g) / len(g)
        left = [t for t in tokens if abs(t['cy'] - ry) < 2.5 and t['x1'] < row[0]['x0']]
        left.sort(key=lambda t: -t['x1'])
        if not left or not (1 <= int(left[0]['t']) <= 8):
            continue
        code[left[0]['t']] = [dict(v=k, x=round(c['cx'], 2), y=round(c['cy'], 2)) for k, c in enumerate(row)]
        used.update(id(c) for c in row)
    # 객관식: 같은 줄의 ①~⑤
    five = [c for c in circ if c['c'] in '①②③④⑤' and id(c) not in used]
    rows = []
    for g in _cluster([c['cy'] for c in five], 2.0):   # 줄 간격 ≈7mm
        rows.append((sum(g) / len(g), [c for c in five if g[0] <= c['cy'] <= g[-1]]))
    for ry, cs in rows:
        xs = _cluster([c['cx'] for c in cs], 25)   # 객관식 칸 간격 ≈12mm(준킬러 18mm), 표 사이 ≈38mm 이상 → 표 단위로 끊는다
        for g in xs:
            grp = sorted([c for c in cs if c['cx'] in g], key=lambda c: c['cx'])
            if ''.join(c['c'] for c in grp) != '①②③④⑤':
                continue
            left = [t for t in tokens if abs(t['cy'] - ry) < 2.5 and t['x1'] < grp[0]['x0']]
            left.sort(key=lambda t: -t['x1'])
            assert len(left) >= 2, f'객관식 줄 y={ry} 왼쪽 숫자 부족'
            q = int(left[1]['t'])   # 가장 가까운 것은 배점, 그 다음이 문번
            choice[str(q)] = [dict(v=i + 1, x=round(c['cx'], 2), y=round(c['cy'], 2)) for i, c in enumerate(grp)]
            used.update(id(c) for c in grp)
    # 주관식: 같은 x 의 ⓪~⑨ 10개 열 → 3열씩(백·십·일)
    rest = [c for c in circ if id(c) not in used]
    col_list = []
    for g in _cluster([c['cx'] for c in rest], 2.0):   # 열 간격 ≈8.4mm, 같은 열 안의 흔들림 <0.5mm
        colall = sorted([c for c in rest if g[0] <= c['cx'] <= g[-1]], key=lambda c: c['cy'])
        # 같은 x 에 코드번호 열(위)과 주관식 열(아래)이 겹칠 수 있어 y 간격 8mm 로 토막 낸다(열 안 간격 ≈6mm)
        for yg in _cluster([c['cy'] for c in colall], 8.0):
            cs = [c for c in colall if yg[0] <= c['cy'] <= yg[-1]]
            i = next((i for i in range(len(cs) - 9) if ''.join(c['c'] for c in cs[i:i + 10]) == CIRCLED), None)
            if i is None:   # 머리글의 ①② 같은 낱글자만 있는 토막
                continue
            if True:
                col = cs[i:i + 10]
                cx = sum(g) / len(g)
                # 열 바로 위 머리글: 백·십·일 이면 주관식, 숫자면 코드번호 자리(1~8)
                head = [c for c in chars if abs(c['cx'] - cx) < 2.5 and col[0]['y0'] - 9 < c['cy'] < col[0]['y0'] and c['c'].strip()]
                head.sort(key=lambda c: -c['cy'])
                if head and head[0]['c'] in '0123456789':
                    code[head[0]['c']] = [dict(v=k, x=round(c['cx'], 2), y=round(c['cy'], 2)) for k, c in enumerate(col)]
                else:
                    col_list.append((cx, col))
    col_list.sort()
    assert len(col_list) % 3 == 0, f'주관식 열 {len(col_list)}개(3의 배수 아님)'
    for i in range(0, len(col_list), 3):
        trio = col_list[i:i + 3]
        x_lo, x_hi = trio[0][1][0]['x0'], trio[2][1][0]['x1']
        top = trio[0][1][0]['y0']
        above = [t for t in tokens if t['cy'] < top and x_lo - 1 < t['cx'] < x_hi + 1]
        above.sort(key=lambda t: -t['cy'])
        assert above, f'주관식 열 x={trio[0][0]} 위 문번 없음'
        q = int(above[0]['t'])
        short[str(q)] = {}
        for name, (cx, cs) in zip(('백', '십', '일'), trio):
            short[str(q)][name] = [dict(v=k, x=round(c['cx'], 2), y=round(c['cy'], 2)) for k, c in enumerate(cs)]
    return choice, short, code


def build_jsons(kind, choice, short, source_name, code=None):
    meta = KINDS[kind]
    questions = sorted(set(map(int, choice)) | set(map(int, short)))
    cells = []
    for q in questions:
        k = str(q)
        if k in choice:
            cells += [dict(key=f'q{q}:{c["v"]}', cx=c['x'], cy=c['y']) for c in choice[k]]
        else:
            for name in ('백', '십', '일'):
                cells += [dict(key=f'q{q}:{name}:{c["v"]}', cx=c['x'], cy=c['y']) for c in short[k][name]]
    if code:
        for pos in sorted(code, key=int):
            cells += [dict(key=f'code:{pos}:{c["v"]}', cx=c['x'], cy=c['y']) for c in code[pos]]
    coords = dict(version=meta['version'], page_mm=[297, 210], source=source_name, scale=meta.get('scale', SCALE),
                  offset_mm=list(meta['offset']), bubble_r_mm=2.0, fiducials=FIDUCIALS_META, aux_marks=AUX_META,
                  questions=questions, cells=cells)
    form = dict(version=meta['version'], label=meta['label'], page_mm=[297, 210], r_mm=1.45,
                fiducials=FIDUCIALS_META, aux_marks=AUX_META, choice=choice, short=short)
    if code:
        form['code'] = {pos: code[pos] for pos in sorted(code, key=int)}   # 코드번호 자리(1~8) → ⓪~⑨ 칸
    return coords, form


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--kind', required=True, choices=list(KINDS))
    ap.add_argument('--hwp', help='원본 한/글 답안지')
    ap.add_argument('--base-pdf', help='이미 PDF 로 변환된 원본')
    ap.add_argument('--out', default='reports')
    a = ap.parse_args()
    assert a.hwp or a.base_pdf, '--hwp 또는 --base-pdf 필요'
    os.makedirs(a.out, exist_ok=True)
    base = a.base_pdf or hwp_to_pdf(os.path.abspath(a.hwp), os.path.join(tempfile.mkdtemp(), 'base.pdf'))
    doc = compose(base, a.kind)
    title = KINDS[a.kind]['title']
    pdf_path = os.path.join(a.out, title + '.pdf')
    doc.save(pdf_path, garbage=3, deflate=True)
    page = fitz.open(pdf_path)[0]
    choice, short, code = extract_cells(page)
    coords, form = build_jsons(a.kind, choice, short, os.path.basename(a.hwp or a.base_pdf), code)
    with open(os.path.join(a.out, title + '_coords.json'), 'w', encoding='utf-8') as f:
        json.dump(coords, f, ensure_ascii=False)
    with open(os.path.join(a.out, title + '_form.json'), 'w', encoding='utf-8') as f:
        json.dump(form, f, ensure_ascii=False)
    print(f'{pdf_path}: 객관식 {len(choice)}문항, 주관식 {len(short)}문항, 코드번호 {len(code)}자리, 칸 {len(coords["cells"])}개')


if __name__ == '__main__':
    main()
