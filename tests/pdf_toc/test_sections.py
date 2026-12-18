import unittest
from collections import Counter

from score_sections import check_end, evaluate, load_answers, section_matches


class FixtureTests(unittest.TestCase):
    def test_tree(self):
        base, books = load_answers()
        for name, gold in books.items():
            book = base[name]
            lo, hi = book['tocPages']
            chapters = book['chapters']
            seen = {str(i) for i in range(1, len(chapters) + 1)}
            counts = Counter()
            prev = ()
            page = 0
            for row in gold['sections']:
                code = row['code']
                with self.subTest(name=name, code=code):
                    parent, ordinal = code.rsplit('.', 1)
                    self.assertIn(parent, seen)
                    self.assertNotIn(code, seen)
                    counts[parent] += 1
                    self.assertEqual(int(ordinal), counts[parent])
                    parts = tuple(map(int, code.split('.')))
                    self.assertGreater(parts, prev)
                    self.assertTrue(lo <= row['toc'] <= hi)
                    ch = chapters[parts[0] - 1]
                    self.assertEqual(row['pdf'] - row['printed'], ch['pdf'] - ch['printed'])
                    self.assertTrue(max(page, ch['pdf']) <= row['pdf'] <= book['pages'])
                    if parts[0] < len(chapters):
                        self.assertLessEqual(row['pdf'], chapters[parts[0]]['pdf'])
                    prev, page = parts, row['pdf']
                    seen.add(code)
            for boundary in gold.get('boundaries', []):
                i = boundary['chapter']
                self.assertLess(chapters[i-1]['pdf'], boundary['excludeFrom'])
                if i < len(chapters):
                    self.assertEqual(chapters[i]['pdf'], boundary['excludeFrom'])


class ScoreTests(unittest.TestCase):
    def setUp(self):
        self.book = dict(level=1, chapters=[dict(title='First', pdf=5), dict(title='Next', pdf=8)])
        self.gold = dict(sections=[dict(code='1.1', title='One', pdf=5), dict(code='1.2', title='Two', pdf=6)])
        self.nodes = [dict(title='One', level=2, pdfPage=5, children=[]),
                      dict(title='Two', level=2, pdfPage=6, children=[])]
        self.roots = [dict(title='First', level=1, pdfPage=5, children=self.nodes),
                      dict(title='Next', level=1, pdfPage=8, children=[])]

    def score(self):
        return evaluate(self.book, self.gold, self.roots)

    def test_duplicate_and_missing(self):
        self.assertEqual(self.score()['hits'], 2)
        self.nodes[1] = self.nodes[0].copy()
        self.assertEqual(self.score()['hits'], 1)
        self.assertEqual(self.score()['duplicates'], 1)

    def test_page_and_level(self):
        self.nodes[1].update(pdfPage=7, level=3)
        self.assertEqual(self.score()['errors'], {'page': 1, 'level': 1})

    def test_wrong_parent(self):
        self.roots[1]['children'].append(self.nodes.pop())
        self.assertEqual(self.score()['errors'], {'outside_path': 1})

    def test_order(self):
        self.nodes.reverse()
        self.assertEqual(self.score()['errors'], {'order': 1})

    def test_titles(self):
        self.assertTrue(section_matches(dict(title='MCMC*'), dict(code='1.1', title='MCMC∗')))
        self.assertTrue(section_matches(dict(title='Tilde (~)'), dict(code='1.2', title='Tilde (∼)')))
        self.assertTrue(section_matches(dict(title='0.618法'), dict(code='6.2.4', title='0.618 法')))
        self.assertFalse(section_matches(dict(title='1.2 One'), self.gold['sections'][0]))
        self.assertFalse(section_matches(dict(title='Euro'), dict(code='1.1', title='Euro (€)')))

    def test_boundary(self):
        first = '<!-- cognirogue-page: 7 -->\nbody\n'
        for rest, expected in [('', 'clean'), ('Chapter 2', 'label'), ('Chapter 2\ntext', 'content')]:
            self.assertEqual(check_end([({}, first + '<!-- cognirogue-page: 8 -->\n' + rest)], 8), expected)
        self.assertEqual(check_end([], 8), 'empty')
