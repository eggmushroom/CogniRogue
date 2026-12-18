import unittest

from score_tree import evaluate


def entry(title, level=1, page=1):
    return dict(label=title, level=level, location=dict(pdfPage=page))


def node(uid, label, level=1, page=1, children=()):
    return dict(id=uid, title=label, level=level, pdfPage=page, children=children)


class TreeScoringTests(unittest.TestCase):
    def test_identical_titles_remain_in_order_even_if_pages_are_wrong(self):
        expected = [entry('Review'), entry('Review', page=2)]
        result = evaluate(expected, [node('a','Review', page=2), node('b','Review')])
        self.assertEqual([r['issues'] for r in result['rows']], [['page'], ['page']])

    def test_hierarchy_missing_manual_and_extra_navigation(self):
        expected = [entry('1 Basics'), entry('1.1 A note', 2), entry('1.2 Exercises', 2)]
        actual = [node('id','Contents'), node('a','Basics'), node('b','A note', page=None)]
        result = evaluate(expected, actual)
        self.assertEqual([r['issues'] for r in result['rows']], [[], ['level','parent','manual'], ['missing']])
        self.assertEqual([n['id'] for n in result['extra']], ['id'])

    def test_order_number_and_math_symbols_are_not_hidden(self):
        expected = [entry('1 Intro'), entry('2 Rules'), entry('3 Loss σ²')]
        actual = [node('b','2 Rules'), node('a','4 Intro'), node('c','Loss 2')]
        rows = evaluate(expected, actual)['rows']
        self.assertIn('number', rows[0]['issues'])
        self.assertIn('order', rows[1]['issues'])
        self.assertNotEqual(rows[2]['issues'], [])

    def test_decimal_in_title_is_not_a_second_section_code(self):
        result = evaluate([entry('6.2.4 0.618 法')], [node('a','0.618法')])
        self.assertEqual(result['rows'][0]['issues'], [])
