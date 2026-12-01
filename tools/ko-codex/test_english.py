"""영어 파이프라인 단위 검사 — 가짜 2단 PDF 로 번호줄·지시문 머리·공통 지문·[3점]·짝수형 중복·정답표를 확인한다."""
import unittest

import pymupdf

from english_pipeline import extract_english, parse_answers_english, find_events, read_doc


def make_pdf(duplicate=True):
    """1쪽: 1단 '[16～17] 다음을 듣고' + 16·17, 2단 '18.' '[36～37] 순서' + '36.'(번호만) / 2쪽: 짝수형 같은 내용"""
    doc = pymupdf.open()
    def page():
        p = doc.new_page(width=842, height=1191)
        p.insert_text((88, 120), '1', fontsize=31)                      # 쪽 번호(머리)
        p.insert_text((88, 260), '[16～17] 다음을 듣고, 물음에 답하시오.', fontsize=11.4, fontname='korea')
        p.insert_text((88, 300), '16. 여자가 하는 말의 주제로 가장 적절한 것은?', fontsize=13.2, fontname='korea')
        p.insert_text((100, 330), '① 하나 ② 둘', fontsize=11.2, fontname='korea')
        p.insert_text((88, 400), '17. 언급된 물건이 아닌 것은? [3점]', fontsize=13.2, fontname='korea')
        p.insert_text((100, 430), '① 하나 ② 둘', fontsize=11.2, fontname='korea')
        p.insert_text((437, 260), '18. 다음 글의 목적으로 가장 적절한 것은?', fontsize=13.2, fontname='korea')
        p.insert_text((450, 290), 'Dear Sir, this is the passage.', fontsize=12.2)
        p.insert_text((437, 500), '[36～37] 주어진 글 다음에 이어질 글의 순서로 가장 적절한', fontsize=11.4, fontname='korea')
        p.insert_text((437, 540), '36.', fontsize=13.2)
        p.insert_text((450, 570), 'The loss of insect life would not just', fontsize=12.2)
        p.insert_text((437, 1100), '* 확인 사항', fontsize=10.7, fontname='korea')
    page()
    if duplicate:
        page()
    return doc.tobytes()


class EnglishTests(unittest.TestCase):
    def test_events_and_regions(self):
        r = extract_english(make_pdf())
        nos = [q['no'] for s in r['sets'] for q in s['qs']]
        self.assertEqual(nos, [16, 17, 18, 36])
        self.assertEqual(r['stats']['used_pages'], 1)                       # 짝수형(2쪽) 은 버림
        shared = [s for s in r['sets'] if s['body']]
        self.assertEqual([(s['range'], len(s['qs'])) for s in shared], [('16~17', 2)])
        self.assertTrue(shared[0]['sourceRegions'])                           # 공통 지문 영역
        pts = {q['no']: q['pts'] for s in r['sets'] for q in s['qs']}
        self.assertEqual(pts, {16: 2, 17: 3, 18: 2, 36: 2})
        q36 = next(q for s in r['sets'] for q in s['qs'] if q['no'] == 36)
        self.assertLess(q36['sourceRegions'][0]['rect'][1], 500)             # 지시문 머리([36～37])부터 영역 시작
        self.assertEqual({s['area'] for s in r['sets']}, {'듣기', '독해'})
        for s in r['sets']:
            for q in s['qs']:
                self.assertTrue(q['sourceRegions'][0]['image'].startswith('data:image/png;base64,'))

    def test_range_filter(self):
        r = extract_english(make_pdf(), 18, 45)
        self.assertEqual([q['no'] for s in r['sets'] for q in s['qs']], [18, 36])
        with self.assertRaisesRegex(ValueError, '범위'):
            extract_english(make_pdf(), 40, 45)

    def test_header_lines_excluded(self):
        pages = read_doc(pymupdf.open(stream=make_pdf(False), filetype='pdf'))
        self.assertFalse(any(l['size'] >= 18 for l in pages[0]['lines']))

    def test_scaled_a4(self):
        source = pymupdf.open(stream=make_pdf(False), filetype='pdf')
        scaled = pymupdf.open()
        page = scaled.new_page(width=595, height=842)
        page.show_pdf_page(page.rect, source, 0)
        result = extract_english(scaled.tobytes())
        self.assertEqual([q['no'] for s in result['sets'] for q in s['qs']], [16, 17, 18, 36])
        for s in result['sets']:
            for owner in [s] + s['qs']:
                for region in owner['sourceRegions']:
                    x0, y0, x1, y1 = region['rect']
                    self.assertTrue(0 <= x0 < x1 <= 595)
                    self.assertTrue(0 <= y0 < y1 <= 842)

    def test_partial_shared_set(self):
        result = extract_english(make_pdf(False), 17, 17)
        self.assertEqual([q['no'] for s in result['sets'] for q in s['qs']], [17])
        self.assertTrue(result['sets'][0]['sourceRegions'])
        self.assertEqual(result['sets'][0]['range'], '16~17')

    def test_missing_numbers_are_reported(self):
        result = extract_english(make_pdf(False), 18, 36)
        self.assertTrue(result['warnings'])
        self.assertIn('19', result['warnings'][0])

    def test_answers(self):
        doc = pymupdf.open(); p = doc.new_page(width=595, height=842)
        p.insert_text((40, 60), '문항 번호 정답 배점', fontsize=10, fontname='korea')
        y = 90
        for no, a, pt in [(1, '③', 2), (2, '①', 2), (12, '③', 3)] + [(n, '②', 2) for n in range(13, 23)]:
            p.insert_text((40, y), f'{no} {a} {pt}', fontsize=10, fontname='korea'); y += 14
        rows = parse_answers_english(doc.tobytes())['rows']
        self.assertEqual([(r['no'], r['answer'], r['points']) for r in rows][:3], [(1, 3, 2), (2, 1, 2), (12, 3, 3)])
        self.assertTrue(all(r['elective'] == '공통' for r in rows))


if __name__ == '__main__':
    unittest.main()
