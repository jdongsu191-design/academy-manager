import unittest
from naje_answers import map_qrs, merge_answers, normalize
from pymupdf import Rect

class TwoFileTests(unittest.TestCase):
    def test_qr_matches_same_column_not_nearest_other_column(self):
        markers=[(1,Rect(20,90,45,110)),(2,Rect(300,92,325,112))]
        mapped,issues=map_qrs(markers,[('https://youtu.be/a',Rect(60,90,80,110)),('https://youtu.be/b',Rect(340,90,360,110))],2)
        self.assertEqual(dict(mapped),{1:{'https://youtu.be/a'},2:{'https://youtu.be/b'}})
        self.assertFalse(issues)
    def test_ambiguous_qr_is_not_assigned(self):
        mapped,issues=map_qrs([(1,Rect(0,0,20,20)),(2,Rect(0,0,20,20))],[('https://youtu.be/a',Rect(30,0,50,20))],2)
        self.assertFalse(mapped);self.assertEqual(len(issues),1)
    def test_missing_and_extra_numbers_are_review_issues(self):
        result={'problems':[{'number':1},{'number':2}], 'issues':['1번 정답 미인식: 직접 확인/입력 필요','기존 경고']}
        parsed={'answers':{'1':'②','3':'0'},'qr':{1:'https://youtu.be/a',3:'https://youtu.be/c'},'issues':[],'answerPages':['image']}
        merge_answers(result,parsed)
        self.assertEqual(result['problems'][0]['qrUrl'],'https://youtu.be/a')
        self.assertIsNone(result['problems'][1]['qrUrl'])
        self.assertEqual(len(result['issues']),4)
        self.assertIn('3',result['issues'][-1]);self.assertTrue(result['twoFile'])
        self.assertEqual(result['answerPages'],['image'])
    def test_dingbat_normalization(self):
        self.assertEqual(normalize(' ➃ '),'④')

if __name__=='__main__':unittest.main()
