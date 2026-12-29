import json,tempfile,unittest
from pathlib import Path
from build import main

class CatalogTest(unittest.TestCase):
    def test_outputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            original=root/'index.html'
            original.write_text('<html><head><title>Demo</title><meta name="robots" content="noindex"></head><body><main><section id="contact"></section></main></body></html>')
            job=dict(source=str(original),slug='basic',name='A & B',city='Bryan',industry='pool',phone='',email='',place='')
            out=root/'result'
            main([job,dict(job,slug='full',place='ChIJ'+'A'*23,phone='9795550101',email='test@example.org',testimonial={'quote':'<test>','credit':'Owner'})],out)
            for slug in ('basic','full'):
                site=out/'previews'/slug
                owner=out/'owner'/slug
                page=(site/'index.html').read_text()
                self.assertIn('noindex',page)
                self.assertIn('A &amp; B',page)
                self.assertIn('application/ld+json',page)
                self.assertNotIn('<test>',page)
                self.assertTrue((site/'guide.pdf').read_bytes().startswith(b'%PDF'))
                self.assertEqual((owner/'emails.txt').read_text().count('Subject:'),3)
                self.assertEqual((owner/'review-cards.pdf').exists(),slug=='full')
                self.assertEqual('sms:' in page,slug=='full')
                self.assertEqual('mailto:' in page,slug=='full')
                self.assertFalse((site/'emails.txt').exists())
            self.assertNotIn('id="p1"',original.read_text())
            with self.assertRaises(FileExistsError):main([job],out)
            with self.assertRaises(ValueError):main([dict(job,slug='../bad')],root/'invalid')

if __name__=='__main__':unittest.main()
