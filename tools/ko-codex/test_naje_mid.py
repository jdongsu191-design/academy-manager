import unittest
from pathlib import Path
import pymupdf
from naje_mid import extract_mid
from naje_pipeline import build_result

class MidTests(unittest.TestCase):
    def setUp(self):
        self.doc=pymupdf.open()
        for _ in range(31): self.doc.new_page(width=600,height=800)
        inventory={pn:[dict(number=n,dayNo=(n-1)%12+1,dayIdx=(n-1)//12,topic='',difficulty='') for n in (pn*2-1,pn*2)] for pn in range(1,31)}
        self.mid=dict(meta={'grade':'초5'},inventory=inventory,answer_pages=[31],commentary={58:'①, ③'})
        self.bad_number=False
        self.answer='①, ③'
    def tearDown(self): self.doc.close()
    def ask(self,codex,folder,batch,doc,progress,context=None):
        pages=[]
        for pn in batch:
            qs=[dict(number=(99 if self.bad_number else q['dayNo']),rect=[30+i*500,100,450+i*500,300],qrRect=None) for i,q in enumerate(self.mid['inventory'].get(pn,[]))]
            ans=[dict(number=n,answer=self.answer if n==58 else '②') for n in range(1,61)] if pn==31 else []
            pages.append(dict(page=pn,kind='answers' if pn==31 else 'questions',questions=qs,answers=ans,issues=[]))
        return pages
    def run_extract(self): return extract_mid(self.doc,self.mid,Path('.'),'unused',lambda _:None,self.ask,build_result,'testhash')
    def test_weekday_reset_multiple_answers_no_qr(self):
        r=self.run_extract()
        self.assertEqual([q['number'] for q in r['problems']],list(range(1,61)))
        self.assertEqual(r['problems'][12]['dayNo'],1)
        self.assertEqual(r['problems'][12]['dayIdx'],1)
        self.assertEqual(r['answers']['58'],'①, ③')
        self.assertTrue(all(q['qrUrl'] is None for q in r['problems']))
    def test_wrong_printed_number_rejected(self):
        self.bad_number=True
        with self.assertRaises(ValueError): self.run_extract()
    def test_conflicting_commentary_does_not_publish_answer(self):
        self.answer='④';r=self.run_extract()
        self.assertEqual(r['answers']['58'],'')
        self.assertTrue(any('불일치' in i for i in r['issues']))

if __name__=='__main__': unittest.main()
