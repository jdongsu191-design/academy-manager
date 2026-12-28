# -*- coding: utf-8 -*-
"""베티 OMR 전화번호 식별 양식 생성기 (2026-12-28)

코드번호 양식(assets/omr/g12c·g3c·jk.pdf)에서 코드번호 블록을 지우고
분원 4택1(개봉·철산·하안·청라) + 휴대전화 8자리(010 뒤) 블록을 그려 g12p·g3p·jkp 를 만든다.
문항 칸·표식·유의사항은 원판 그대로라 답 좌표는 기존 양식 것을 그대로 쓰고,
새로 그린 칸은 중심을 알고 그리므로 좌표를 바로 omr-forms.json 에 적는다(phone: 자리 1~8 → ⓪~⑨, branch: G/C/H/R).

사용: python tools/omr/mk_phone_sheet.py   (assets/omr/*.pdf 와 assets/omr-forms.json 을 갱신)
"""
import json, os, sys
import pymupdf as fitz

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MM = 72 / 25.4
FB = fitz.Font(fontfile='C:/Windows/Fonts/malgunbd.ttf')
FR = fitz.Font(fontfile='C:/Windows/Fonts/malgun.ttf')
GRAY = (0.93, 0.93, 0.93)
R_MM = 1.45
BRANCHES = [('G', '개봉'), ('C', '철산'), ('H', '하안'), ('R', '청라')]
HEAD = '휴대전화 번호 (010 뒤 8자리)'
NOTE = '※ 분원 1곳과 본인 휴대전화 번호를 칠하세요. 이름은 꼭 손글씨로도 적어 주세요.'
TITLE_JK = '베티모의고사 · 준킬러'


def badge(sh, label):
    """유의사항 띠 오른쪽 끝에 검정 바탕 흰 글씨로 양식 이름(실전모고/준킬러) — 출력물에서 한눈에 구분(12/28 사용자 요청)"""
    x0, y0, x1, y1 = 258.5, 10.3, 279.6, 19.6
    shp = sh.p.new_shape(); shp.draw_rect(sh.R(x0, y0, x1, y1)); shp.finish(color=None, fill=(0, 0, 0)); shp.commit()
    tw = fitz.TextWriter(sh.p.rect); w = FB.text_length(label, fontsize=10)
    tw.append(fitz.Point(((x0 + x1) / 2) * MM - w / 2, 16.6 * MM), label, font=FB, fontsize=10); tw.write_text(sh.p, color=(1, 1, 1))

KINDS = {
    # base, 새 키, 라벨, 세로 블록(X0,X1,top) — 원판 표 선 실측값
    # 실전모고: 고1·2용 원판을 고3까지 함께 쓴다(12/28 사용자 결정 — 고3용 양식은 없앰). foot: 하단 꼬리표 글자 교체
    'g12c': dict(key='g12p', label='실전모고(전화번호)', version='BETY-OMR-g12p-v7', box=(20.1, 102.0, 28.6), erase=(19.0, 27.8, 103.2, 114.0), foot=('고1·2용', '실전모고'), name='실전모고', title='베티모의고사 · 실전모고'),
    # elective: 선택과목(미적분 ⓐ/확통 ⓑ) 상자 — 12/28 사용자 요청으로 지운다(선택과목은 학생 계정 bety_elective 로 정하므로 답안지에 둘 필요 없음)
    'jk':   dict(key='jkp',  label='준킬러(전화번호)',  version='BETY-OMR-jk p-v7'.replace(' ', ''), horizontal=True, elective=(192.6, 35.3, 271.2, 55.5), name='준킬러', title_erase=(124.0, 27.9, 187.7, 32.4), head_erase=(27.5, 24.9, 117.3, 29.1)),
}


class Sheet:
    def __init__(self, page):
        self.p = page; self.tw = fitz.TextWriter(page.rect); self.tw2 = fitz.TextWriter(page.rect)

    def R(self, x0, y0, x1, y1): return fitz.Rect(x0 * MM, y0 * MM, x1 * MM, y1 * MM)

    def text(self, x, y, s, size=7, font=FR, center=None, gray=False):
        w = font.text_length(s, fontsize=size)
        if center is not None: x = center - w / 2 / MM
        (self.tw2 if gray else self.tw).append(fitz.Point(x * MM, y * MM), s, font=font, fontsize=size)

    def rect(self, x0, y0, x1, y1, fill=None, color=(0, 0, 0), width=0.6):
        sh = self.p.new_shape(); sh.draw_rect(self.R(x0, y0, x1, y1)); sh.finish(color=color, width=width, fill=fill); sh.commit()

    def line(self, x0, y0, x1, y1, color=(0, 0, 0), width=0.6):
        sh = self.p.new_shape(); sh.draw_line(fitz.Point(x0 * MM, y0 * MM), fitz.Point(x1 * MM, y1 * MM)); sh.finish(color=color, width=width); sh.commit()

    def bubble(self, cx, cy, label=None):
        sh = self.p.new_shape(); sh.draw_circle(fitz.Point(cx * MM, cy * MM), R_MM * MM); sh.finish(color=(0, 0, 0), width=0.5); sh.commit()
        if label is not None: self.text(0, cy + 0.65, label, size=5.2, center=cx)

    def done(self):
        self.tw.write_text(self.p, color=(0, 0, 0)); self.tw2.write_text(self.p, color=(0.3, 0.3, 0.3))


def vertical(sh, X0, X1, T, title):
    """세로형(g12c·g3c): 제목·학교/학년·이름·분원·전화 8열×10행."""
    LAB = 22
    def row(y0, y1, label):
        sh.rect(X0, y0, X1, y1); sh.rect(X0, y0, X0 + LAB, y1, fill=GRAY)
        sh.text(0, (y0 + y1) / 2 + 1.1, label, size=7, font=FB, center=X0 + LAB / 2)
    y = T
    sh.rect(X0, y, X1, y + 5.3, fill=GRAY); sh.text(0, y + 3.7, title, size=8.5, font=FB, center=(X0 + X1) / 2); y += 5.3
    row(y, y + 6.0, '학교/학년'); y += 6.0
    row(y, y + 6.0, '이름'); y += 6.0
    row(y, y + 6.4, '분원'); by = y + 3.2
    branch = []
    for i, (v, nm) in enumerate(BRANCHES):
        cx = X0 + LAB + 8 + i * 14.2
        sh.bubble(cx - 4.2, by); sh.text(cx - 1.6, by + 1.1, nm, size=7, font=FB)
        branch.append(dict(v=v, x=round(cx - 4.2, 2), y=round(by, 2)))
    y += 6.4
    sh.rect(X0, y, X1, y + 4.6, fill=GRAY); sh.text(0, y + 3.3, HEAD, size=7, font=FB, center=(X0 + X1) / 2 + 6); sh.text(X0 + 1.2, y + 3.3, '010 -', size=7.5, font=FB); y += 4.6
    cols = [X0 + 7.1 + i * 9.3 + (3.4 if i >= 4 else 0) for i in range(8)]
    pitch = 5.2; gy0 = y + 3.8 + 3.0; bottom = gy0 + 9 * pitch + 3.0
    sh.rect(X0, y, X1, bottom); sh.rect(X0, y, X1, y + 3.8, fill=GRAY)
    mid = (cols[3] + cols[4]) / 2
    sh.line(mid, y, mid, bottom, color=(0.6, 0.6, 0.6), width=0.4)
    for i, cx in enumerate(cols): sh.text(0, y + 2.9, str(i + 1), size=6.5, center=cx)
    sh.text(0, (gy0 + gy0 + 9 * pitch) / 2 + 1.5, '-', size=12, font=FB, center=mid)
    phone = {}
    for i, cx in enumerate(cols):
        phone[str(i + 1)] = []
        for d in range(10):
            cy = gy0 + d * pitch; sh.bubble(cx, cy, str(d)); phone[str(i + 1)].append(dict(v=d, x=round(cx, 2), y=round(cy, 2)))
    sh.text(X0 + 1, bottom + 3.4, NOTE, size=5.6, gray=True)
    return phone, branch, bottom


def horizontal(sh, base_form):
    """준킬러: 코드표(가로 8줄×10) 자리를 그대로 전화 8자리로 쓰고(좌표 동일), 오른쪽 상자에 분원 줄을 넣는다."""
    # 머리글 '코드번호' → 휴대전화
    sh.rect(27.5, 24.9, 117.3, 29.1, fill=(1, 1, 1), color=None)
    sh.text(0, 28.0, HEAD, size=7, font=FB, center=(27.3 + 117.5) / 2)
    sh.text(28.3, 28.0, '010 -', size=7, font=FB)
    sh.line(27.3, 47.7, 117.5, 47.7, width=1.3)       # 4자리 | 4자리 구분(굵은 선)
    sh.text(0, 48.6, '-', size=9, font=FB, center=31.1)
    # 오른쪽 상자 제목 '베티모의고사' → 양식 이름을 붙인다(글자는 main 에서 redaction 으로 지워 둠)
    sh.rect(124.2, 28.0, 187.5, 32.3, fill=GRAY, color=None); sh.text(0, 31.4, TITLE_JK, size=8.5, font=FB, center=(123.8 + 187.9) / 2)
    # 오른쪽 상자: 학교/학년 32.7~47.9 · 이름 47.9~63.2 → 세 줄
    sh.rect(123.3, 32.4, 188.4, 63.6, fill=(1, 1, 1), color=None)
    LX = 144.5
    rows = [(32.7, 43.0, '학교/학년'), (43.0, 53.3, '이름'), (53.3, 63.2, '분원')]
    for y0, y1, lab in rows:
        sh.rect(123.8, y0, 187.9, y1); sh.rect(123.8, y0, LX, y1, fill=GRAY)
        sh.text(0, (y0 + y1) / 2 + 1.2, lab, size=7.5, font=FB, center=(123.8 + LX) / 2)
    by = (53.3 + 63.2) / 2
    branch = []
    for i, (v, nm) in enumerate(BRANCHES):
        bx = 148.7 + i * 10.2
        sh.bubble(bx, by); sh.text(bx + 2.3, by + 1.1, nm, size=6.5, font=FB)
        branch.append(dict(v=v, x=round(bx, 2), y=round(by, 2)))
    sh.text(27.3, 69.2, NOTE, size=5.6, gray=True)
    # 양식 표식: 코드번호 양식(jk)과 칸 위치가 같아 엔진이 못 가르므로, 머리글 오른쪽에 검정 원을 인쇄해 둔다(엔진 ident_marks)
    IDENT = (113.6, 27.0)
    shp = sh.p.new_shape(); shp.draw_circle(fitz.Point(IDENT[0] * MM, IDENT[1] * MM), R_MM * MM); shp.finish(color=(0, 0, 0), fill=(0, 0, 0)); shp.commit()
    phone = {pos: [dict(c) for c in cells] for pos, cells in base_form['code'].items()}
    return phone, branch, [dict(x=IDENT[0], y=IDENT[1])]


def replace_version(sh, page, old, new):
    """하단 버전 문구를 지우고(텍스트 자체를 삭제) 새 버전을 같은 자리에 쓴다."""
    rects = page.search_for(old)
    for r in rects:
        page.add_redact_annot(r)
    if rects:
        page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)
    for r in rects:
        sh.text(r.x0 / MM, r.y1 / MM - 0.9, new, size=6.3, gray=True)


def main():
    forms_path = os.path.join(ROOT, 'assets', 'omr-forms.json')
    forms = json.load(open(forms_path, encoding='utf-8'))
    for base, m in KINDS.items():
        src = fitz.open(os.path.join(ROOT, 'assets', 'omr', base + '.pdf'))
        doc = fitz.open(); doc.insert_pdf(src); page = doc[0]
        sh = Sheet(page)
        replace_version(sh, page, forms[base]['version'], m['version'])
        if m.get('foot'):   # 하단 꼬리표(y>195mm)의 양식 이름만 바꾼다
            for r in [r for r in page.search_for(m['foot'][0]) if r.y0 / MM > 195]:
                page.add_redact_annot(r); page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)
                sh.text(r.x0 / MM, r.y1 / MM - 0.9, m['foot'][1], size=6.3, gray=True)
        if m.get('elective'):   # 선택과목 상자: 글자까지 지운다(redaction) — 테두리 선은 흰 상자로 덮는다
            er = fitz.Rect(*[v * MM for v in m['elective']])
            page.add_redact_annot(er); page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)
            sh.rect(*m['elective'], fill=(1, 1, 1), color=None)
        ident = None
        # 지우는 영역의 글자는 redaction 으로 실제 삭제(흰 상자만 덮으면 텍스트 추출에 남는다)
        for key in ('erase', 'title_erase', 'head_erase'):
            if m.get(key):
                page.add_redact_annot(fitz.Rect(*[v * MM for v in m[key]])); page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)
        if m.get('horizontal'):
            phone, branch, ident = horizontal(sh, forms[base])
        else:
            X0, X1, T = m['box']; sh.rect(*m['erase'], fill=(1, 1, 1), color=None)
            phone, branch, _ = vertical(sh, X0, X1, T, m['title'])
        badge(sh, m['name'])
        sh.done()
        out = os.path.join(ROOT, 'assets', 'omr', m['key'] + '.pdf')
        doc.subset_fonts()   # 맑은 고딕 전체(≈15MB)가 들어가지 않게 쓴 글자만 남긴다
        doc.save(out, garbage=4, deflate=True)
        f = dict(forms[base]); f.pop('code', None)
        f.update(version=m['version'], label=m['label'], phone=phone, branch=branch)
        if ident: f['ident_marks'] = ident
        forms[m['key']] = f
        page.get_pixmap(dpi=110).save(os.path.join(ROOT, 'reports', '베티_OMR_답안지_' + m['key'] + '_미리보기.png'))
        print(out, '객관식', len(f['choice']), '주관식', len(f['short']), '전화', len(phone), '분원', len(branch))
    json.dump(forms, open(forms_path, 'w', encoding='utf-8'), ensure_ascii=False)
    print('forms:', list(forms))


if __name__ == '__main__':
    main()
