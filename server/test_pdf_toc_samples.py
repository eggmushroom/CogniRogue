"""Optional textbook regression: COG_TOC_SAMPLES=/tmp python -m unittest server.test_pdf_toc_samples.

Keep the PDFs outside the repository. Supply the named files in that directory
or its cognirogue-toc-benchmark subdirectory; Go also falls back to data/sources.
"""
import os
import unittest
from pathlib import Path

import pymupdf

from server.pdf_document import extract_sections, make_plan, missing_pages, preview
from tools.pdf_toc import parse_pdf_toc


@unittest.skipUnless(os.environ.get('COG_TOC_SAMPLES'), 'external textbook corpus not configured')
class TextbookDirectoryTests(unittest.TestCase):
    @staticmethod
    def path(name):
        root = Path(os.environ['COG_TOC_SAMPLES'])
        sources = [root, root / 'cognirogue-toc-benchmark', Path('data/sources')]
        return next((p / name for p in sources if (p / name).is_file()), root / name)

    def parse(self, name, kind, count, total):
        path = self.path(name)
        result = parse_pdf_toc(path)
        chapters = result['chapters']
        self.assertEqual([c['kind'] for c in chapters], [kind] * count)
        self.assertEqual(sum(len(c['topics']) for c in chapters), total)
        self.assertEqual(len(result['navigation']), count + total + len(result['supplemental']))

        def flatten(nodes):
            for node in nodes:
                yield [node['level'], node['title'], node['page']]
                yield from flatten(node['children'])

        with pymupdf.open(path) as doc:
            if bookmarks := doc.get_toc():
                self.assertEqual(result['source'], 'bookmark')
                self.assertEqual(list(flatten(result['structure'])), bookmarks)
            else:
                self.assertEqual(result['source'], 'printed')
        return result

    def test_sociology_blank_page_bookmark_is_preserved_without_blocking_chapters(self):
        name = 'introduction-sociology-3e_WEB.pdf'
        plan = make_plan(preview(self.path(name), name, ''), name)
        blank = next(node for node in plan['pdf']['structure'] if node['title'] == 'Blank Page')
        self.assertEqual(blank['locationStatus'], 'order_conflict')
        self.assertEqual(blank['page'], 2)
        self.assertIsNone(blank['pdfPage'])
        self.assertEqual(sum(topic['title'].startswith('Chapter ') for topic in plan['topics']), 21)
        self.assertTrue(all(not t['missingPageIds'] for t in plan['topics'] if t['title'].startswith('Chapter ')))

    def test_openstax_numbered_sections_belong_to_the_correct_chapter(self):
        cases = {
            'openstax-calculus-volume-1.pdf': [5, 5, 9, 10, 7, 9],
            'Psychology2e_WEB.pdf': [4, 4, 5, 6, 6, 4, 6, 4, 4, 4, 9, 7, 4, 5, 11, 5],
            'introduction-sociology-3e_WEB.pdf': [4, 3, 4, 3, 4, 3, 3, 4, 4, 3, 5, 3, 4, 3, 3, 3, 4, 3, 5, 3, 3],
            'US_History_WEB.pdf': [3, 4, 4, 5, 5, 4, 4, 4, 4, 5, 5, 4, 5, 4, 4, 4,
                                   5, 4, 4, 4, 4, 5, 5, 4, 4, 3, 4, 5, 4, 5, 4, 5],
        }
        for name, counts in cases.items():
            with self.subTest(name=name):
                result = self.parse(name, 'chapter', len(counts), sum(counts))
                for i, chapter in enumerate(result['chapters'], 1):
                    self.assertTrue(chapter['title'].startswith(f'Chapter {i} '))
                    self.assertEqual([s['title'].split()[0] for s in chapter['topics']],
                                     [f'{i}.{j}' for j in range(1, counts[i - 1] + 1)])

    def test_lecture_notes(self):
        result = self.parse('mit-18-03-lecture-notes.pdf', 'unit', 37, 202)
        self.assertEqual([n['role'] for n in result['supplemental']], ['further_study', 'back_matter'])
        result = self.parse('mit-classical-mechanics-iii.pdf', 'unit', 7, 53)
        self.assertEqual(max(s['level'] for c in result['chapters'] for s in c['topics']), 2)
        result = self.parse('mit-calculus-course-notes.pdf', 'topic', 20, 0)
        self.assertEqual(''.join(n['code'] for n in result['chapters']), 'ABCDEFGHIJKLMNOPQRST')
        self.assertTrue(result['chapters'][6]['title'].endswith('intermediate-value theorem'))

    def test_book_section_paragraph_and_flat_tutorial(self):
        result = self.parse('weber-algebra-volume-i.pdf', 'unit', 3, 206)
        self.assertEqual([c['title'].split()[0] for c in result['chapters']], ['First', 'Second', 'Third'])
        for chapter in result['chapters']:
            self.assertEqual(sum(t['level'] == 1 for t in chapter['topics']), 6)
        result = self.parse('learn-go-with-tests.pdf', 'topic', 37, 0)
        self.assertEqual(result['supplemental'][0]['role'], 'book_title')

    def test_selected_body_matches_independently_checked_headings(self):
        def material(name, title):
            path = self.path(name)
            plan = make_plan(preview(path, name, ''), name)
            topic = next(t for t in plan['topics'] if t['title'] == title)
            return extract_sections(path, plan, topic)

        [(hello, text)] = material('learn-go-with-tests.pdf', 'Hello, World')
        self.assertEqual(hello['directoryRange'], {'from': 12, 'to': 22})
        self.assertIn('<!-- cognirogue-page: 12 -->', text)
        self.assertIn('import "fmt"', text)
        self.assertNotIn('Integers work as you would expect', text)

        # The bookmark points at the first section, not the Book heading.
        sections = material('weber-algebra-volume-i.pdf', 'First Book. The Foundations.')
        self.assertEqual(sections[0][0]['directoryRange'], {'from': 27, 'to': 178})
        self.assertIn('Rational Functions', sections[1][1])

        name = 'mit-calculus-course-notes.pdf'
        plan = make_plan(preview(self.path(name), name, ''), name)
        self.assertEqual(len(missing_pages(plan)), 20)

        sections = material('Psychology2e_WEB.pdf', 'Chapter 3 Biopsychology')
        meta, text = next((m, t) for m, t in sections if m['title'] == '3.1 Human Genetics')
        self.assertEqual(meta['directoryRange'], {'from': 83, 'to': 90})
        self.assertIn('<!-- cognirogue-page: 83 -->', text)
        self.assertIn('LEARNING OBJECTIVES', text)

    def test_incomplete_lecture_notes_need_manual_review(self):
        name = 'mit-differential-analysis-notes.pdf'
        if not self.path(name).exists():
            self.skipTest('optional incomplete PDF not present in the reviewed corpus')
        result = self.parse('mit-differential-analysis-notes.pdf', 'unit', 16, 0)
        self.assertEqual([n['page'] for n in result['chapters']],
                         [2, 10, 16, 19, 30, 34, 42, 47, 58, 63, 67, 83, 96, 97, 98, 99])
        self.assertEqual([n['role'] for n in result['supplemental'][1:]], ['exercises', 'answers', 'back_matter'])
        plan = make_plan(preview(self.path(name), name, ''), name)
        self.assertTrue(any('跨度' in n['reason'] for n in missing_pages(plan)))
