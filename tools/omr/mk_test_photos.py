# -*- coding: utf-8 -*-
"""OMR 엔진 회귀용 합성 사진 만들기 → tools/omr/test/*.jpg + 정답 *.json
   인쇄용 PDF 를 160dpi 로 찍어 omr-forms.json 좌표에 검은 원(사인펜) 또는 회색 원(연필)을 칠하고,
   책상 배경·원근 왜곡·흐림·잡음·조명 기울기를 더한다. 확인은 tools/omr/omr_engine_test.html 로.
   실행: python tools/omr/mk_test_photos.py  (저장소 루트에서)"""
import json, numpy as np, pymupdf as fitz
from PIL import Image, ImageDraw, ImageFilter

OUT = 'tools/omr/test/'
FORMS = json.load(open('assets/omr-forms.json', encoding='utf-8'))
PDF = {'g12': 'reports/베티_OMR_답안지_고1·2용_인쇄용.pdf', 'g3': 'reports/베티_OMR_답안지_고3용_인쇄용.pdf',
       'g12c': 'reports/베티_OMR_답안지_고1·2용_코드번호_인쇄용.pdf', 'g3c': 'reports/베티_OMR_답안지_고3용_코드번호_인쇄용.pdf',
       'jk': 'reports/베티_OMR_답안지_준킬러_코드번호_인쇄용.pdf',
       'g12p': 'assets/omr/g12p.pdf', 'g3p': 'assets/omr/g3p.pdf', 'jkp': 'assets/omr/jkp.pdf'}   # 전화번호 양식(2026-12-28)
SHORT_VALS = {'22': '7', '23': '42', '24': '365', '25': '0', '26': '18', '27': '900', '28': '3', '29': '55', '30': '120',
              '9': '7', '10': '42', '11': '365', '12': '0', '13': '18', '17': '900', '18': '3'}   # 준킬러 주관식 9~13·17·18


def make(formkey, name, code=None, pencil=False, warp=True, dpi=160, phone=None, branch=None):
    f = FORMS[formkey]; k = dpi / 25.4
    p = fitz.open(PDF[formkey])[0]; pix = p.get_pixmap(dpi=dpi, colorspace=fitz.csGRAY)
    im = Image.frombytes('L', (pix.w, pix.h), pix.samples).convert('RGB'); d = ImageDraw.Draw(im)
    ink = (70, 70, 70) if pencil else (15, 15, 15); r = 1.9 * k; truth = {}
    def dot(c): d.ellipse([c['x'] * k - r, c['y'] * k - r, c['x'] * k + r, c['y'] * k + r], fill=ink)
    for q in f['choice']:
        v = (int(q) % 5) + 1; truth[q] = str(v); dot([c for c in f['choice'][q] if c['v'] == v][0])
    for q in f['short']:
        v = SHORT_VALS.get(q, str(int(q) * 3 % 1000)); truth[q] = v
        for pl, ch in zip(('백', '십', '일'), v.zfill(3)):
            dot([c for c in f['short'][q][pl] if c['v'] == int(ch)][0])
    if code and 'code' in f:
        for pos, ch in zip('12345678', code):
            dot([c for c in f['code'][pos] if c['v'] == int(ch)][0])
    if phone and 'phone' in f:   # 전화번호 양식: 자리 1~8 (· 는 빈 칸으로 둔다 — 추정 경로 시험용)
        for pos, ch in zip('12345678', phone):
            if ch != '·': dot([c for c in f['phone'][pos] if c['v'] == int(ch)][0])
    if branch and 'branch' in f:
        for b in branch: dot([c for c in f['branch'] if c['v'] == b][0])
    W, H = im.size; bg = Image.new('RGB', (int(W * 1.25), int(H * 1.3)), (120, 118, 110)); bg.paste(im, (int(W * 0.12), int(H * 0.15)))
    if warp:
        w, h = bg.size; src = [(0, 0), (w, 0), (w, h), (0, h)]; dst = [(w * .04, h * .03), (w * .97, h * .05), (w * .95, h * .98), (w * .02, h * .95)]
        A, B = [], []
        for (x, y), (u, v) in zip(dst, src):
            A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); B += [u, v]
        bg = bg.transform((w, h), Image.PERSPECTIVE, tuple(np.linalg.solve(np.array(A), np.array(B))), Image.BICUBIC, fillcolor=(120, 118, 110))
    bg = bg.filter(ImageFilter.GaussianBlur(0.8))
    arr = np.array(bg).astype(float) * 0.93 + np.random.normal(0, 4, (bg.size[1], bg.size[0], 3))
    arr *= np.linspace(1.0, 0.82, arr.shape[0])[:, None, None]
    Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).save(OUT + name + '.jpg', quality=88)
    json.dump({'form': formkey, 'truth': truth, 'code': code, 'phone': phone, 'branch': branch}, open(OUT + name + '.json', 'w', encoding='utf-8'), ensure_ascii=False)
    print(name, bg.size)


if __name__ == '__main__':
    make('g12c', 'g12c_pen', code='20260353')
    make('g12c', 'g12c_pencil', code='20251107', pencil=True)
    make('g12c', 'g12c_nocode')
    make('g3c', 'g3c_pen', code='20260018')
    make('jk', 'jk_pen', code='20260353')
    make('jk', 'jk_pencil', code='20251107', pencil=True, warp=False)
    make('g12', 'g12_pen')
    make('g3', 'g3_pen', warp=False)
    make('g12p', 'g12p_pen', phone='56019425', branch='R')
    make('g12p', 'g12p_pencil', phone='83319412', branch='G', pencil=True)
    make('g12p', 'g12p_blank1', phone='5601·425', branch='R', warp=False)      # 한 칸 빈 번호 → 추정 경로
    make('g12p', 'g12p_nobranch', phone='56019425')                           # 분원 미마킹
    make('g12p', 'g12p_twobranch', phone='56019425', branch='GR')             # 분원 복수
    make('g3p', 'g3p_pen', phone='79419250', branch='R')
    make('jkp', 'jkp_pen', phone='56019425', branch='C')
    make('jkp', 'jkp_pencil', phone='83319412', branch='H', pencil=True, warp=False)
