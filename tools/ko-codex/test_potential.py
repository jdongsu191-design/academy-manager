import unittest
from unittest.mock import patch
import pymupdf
import potential_pipeline as pp


def make_doc():
    """포텐셜 양식 흉내: 3쪽 채점표, 4쪽 2단 문제 2개(머리말 + QR 자리 그림), 5쪽 빠른답지."""
    doc = pymupdf.open()
    doc.new_page(width=595, height=841); doc.new_page(width=595, height=841)
    rub = doc.new_page(width=595, height=841)
    lines = ['2026년 POTENT!AL 중1 12월의 첫번째 채점표', '번호', '분류', '단원', '행동영역', '배점', '채점', '○X',
             '1', 'Potent!al B', 'Ⅲ. 입체 도형', '기본개념', '10.8점',
             '5', 'Potent!al 공통', 'Ⅲ. 입체 도형', '개념응용', 'A', '12.6점', 'B', '14점',
             '9', 'Potent!al A', 'Ⅲ. 입체 도형', '응용심화', '18.5점']
    for i, l in enumerate(lines):
        rub.insert_text((40, 60 + i*14), l, fontname='korea', fontsize=10)
    q = doc.new_page(width=595, height=841)
    q.insert_text((30, 160), '1｜[Potential B] [10.8점]', fontname='korea', fontsize=11)
    q.insert_text((30, 180), '모양과 크기가 서로 같은 정육면체', fontname='korea', fontsize=9)
    q.insert_text((296, 130), '5｜[Potential 공통] [A 12.6점 / B 14점]', fontname='korea', fontsize=8)
    q.insert_text((296, 150), '반지름 길이가 3인 구', fontname='korea', fontsize=9)
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 450, 450), False); pix.clear_with(0)
    q.insert_image(pymupdf.Rect(202, 341, 272, 411), pixmap=pix)
    q.insert_image(pymupdf.Rect(480, 289, 550, 359), pixmap=pix)
    ans = doc.new_page(width=595, height=841)
    ans.insert_text((50, 100), '[중1] [12_01회] 빠른답지', fontname='korea', fontsize=11)
    ans.insert_text((50, 266), '1｜[정답] 12 [Potential B] [기본개념]', fontname='korea', fontsize=10)
    ans.insert_text((50, 300), '5｜[정답] \ue034\ue03c [Potential 공통] [개념응용]', fontname='korea', fontsize=10)
    return doc


class PotentialTests(unittest.TestCase):
    def setUp(self):
        self.doc = make_doc()

    def tearDown(self):
        self.doc.close()

    def test_rubric_and_headers(self):
        rub = pp.parse_rubric(self.doc)
        self.assertEqual(rub, {})   # 8문항 미만이면 채점표로 보지 않는다
        found = pp.find_problems(self.doc)
        self.assertEqual(sorted(found), [1, 5])
        self.assertEqual((found[1]['level'], found[1]['points_a'], found[1]['points_b']), ('B', None, 10.8))
        self.assertEqual((found[5]['level'], found[5]['points_a'], found[5]['points_b']), ('common', 12.6, 14.0))
        self.assertFalse(found[1]['right']); self.assertTrue(found[5]['right'])

    def test_qr_cut_or_whited_out(self):
        """해설 QR 은 학생 화면에 나오면 안 된다 — 홀로 있으면 그 위에서 자르고, 글자가 옆에 있으면 흰색으로 지운다."""
        found = pp.find_problems(self.doc); page = self.doc[3]
        crop, qr = pp.problem_rect(page, found[1], None)
        self.assertLess(crop.y1, qr.y0)                       # QR 위에서 잘림
        pg = self.doc.new_page(width=595, height=841)
        pg.insert_text((30, 160), '1｜[Potential B] [10.8점]', fontname='korea', fontsize=11)
        pg.insert_text((30, 380), '그림 옆 글자', fontname='korea', fontsize=9)
        pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 450, 450), False); pix.clear_with(0)
        pg.insert_image(pymupdf.Rect(202, 341, 272, 411), pixmap=pix)
        head = [pymupdf.Rect(b[:4]) for b in pg.get_text('blocks') if b[4].startswith('1｜')][0]
        item = {'pageNum': 6, 'level': 'B', 'points_a': None, 'points_b': 10.8, 'head': head, 'right': False}
        crop, qr = pp.problem_rect(pg, item, None)
        self.assertGreaterEqual(crop.y1, qr.y1)               # 글자가 옆에 있어 QR 아래까지 둠
        out = pp.problem_picture(pg, crop, qr)
        s = 2.5
        qr_px = [out.pixel(x, y) for x in range(int((qr.x0-crop.x0)*s), int((qr.x1-crop.x0)*s)) for y in range(int((qr.y0-crop.y0)*s), int((qr.y1-crop.y0)*s))]
        self.assertTrue(all(px[0] > 200 for px in qr_px))      # QR 자리는 전부 흰색
        txt_px = [out.pixel(x, y) for x in range(int((30-crop.x0)*s), int((90-crop.x0)*s)) for y in range(int((371-crop.y0)*s), int((381-crop.y0)*s))]
        self.assertTrue(any(px[0] < 128 for px in txt_px))     # 옆 글자는 남아 있음

    def test_points_parse(self):
        self.assertEqual(pp.parse_points('[A 9.5점 / B 13점]'), (9.5, 13.0))
        self.assertEqual(pp.parse_points('14점'), (None, 14.0))
        self.assertEqual(pp.parse_points('없음'), (None, None))

    def test_text_answers_leave_math_blank(self):
        answers, pages = pp.text_answers(self.doc)
        self.assertEqual(answers, {1: '12', 5: ''})
        self.assertEqual(pages, [5])

    def test_build_result_merges_text_codex_and_qr(self):
        found = pp.find_problems(self.doc)
        with patch('potential_pipeline.decode_qr', return_value='https://youtu.be/x'):
            r = pp.build_result(self.doc, found, {5: {'level': 'common', 'unit': 'Ⅲ', 'area': '개념응용', 'points_a': 12.6, 'points_b': 14.0}},
                                {1: '12', 5: ''}, 'h', {5: {'answer': '110/3π', 'note': ''}})
        self.assertEqual(r['kind'], 'potential'); self.assertEqual(r['grade'], '1'); self.assertEqual(r['label'], '12월 1회')
        by = {p['number']: p for p in r['problems']}
        self.assertEqual(sorted(by), [1, 5])
        self.assertEqual((by[1]['answer'], by[1]['answerSource']), ('12', 'text'))
        self.assertEqual((by[5]['answer'], by[5]['answerSource'], by[5]['unit']), ('110/3π', 'codex', 'Ⅲ'))
        self.assertEqual(by[5]['qrUrl'], 'https://youtu.be/x')
        self.assertTrue(by[1]['dataUrl'].startswith('data:image/jpeg;base64,'))
        # 왼쪽 단은 가운데 홈을 넘지 않고, 오른쪽 단은 홈에서 시작
        self.assertLessEqual(by[1]['rect'][2], 595/2); self.assertGreaterEqual(by[5]['rect'][0], 595/2 - 5)
        self.assertTrue(any('2번 문항 머리말' in i for i in r['issues']))

    def test_conflict_and_missing_are_issues_not_guesses(self):
        found = pp.find_problems(self.doc)
        with patch('potential_pipeline.decode_qr', return_value=None):
            r = pp.build_result(self.doc, found, {}, {1: '12', 5: ''}, 'h', {1: {'answer': '13', 'note': ''}, 5: {'answer': '', 'note': '흐림'}})
        by = {p['number']: p for p in r['problems']}
        self.assertEqual(by[1]['answer'], '12')                       # 글자 정답이 우선
        self.assertTrue(any('1번 정답이 글자(12)와 Codex(13)' in i for i in r['issues']))
        self.assertEqual(by[5]['answer'], '')
        self.assertTrue(any('5번 정답 미인식 · 흐림' in i for i in r['issues']))
        self.assertTrue(any('QR' in i for i in r['issues']))

    def test_extract_requires_headers(self):
        empty = pymupdf.open(); empty.new_page()
        with self.assertRaises(ValueError):
            pp.extract_potential(empty.tobytes(), None, 'codex', lambda m: None)


if __name__ == '__main__':
    unittest.main()
