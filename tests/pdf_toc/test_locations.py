"""Integrity checks for the frozen, source-PDF-backed navigation answers."""
import unittest

from locate import HERE, digest, read


class FrozenLocationsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.base = read(HERE / 'answers.json')
        cls.printed = read(HERE / 'printed.json')
        cls.locations = read(HERE / 'locations.json')

    def test_fixtures_are_bound_to_the_same_source_set(self):
        self.assertEqual(self.locations['baseSha256'], digest(HERE / 'answers.json'))
        self.assertEqual(self.locations['sectionsSha256'], digest(HERE / 'sections.json'))
        self.assertEqual(self.locations['printedSha256'], digest(HERE / 'printed.json'))
        self.assertEqual(set(self.locations['books']), set(self.printed['books']))

    def test_every_transcribed_row_has_a_conservative_target_or_explicit_failure(self):
        allowed = {'heading', 'source_anchor', 'page_only', 'missing_body', 'unresolved'}
        for name, src in self.printed['books'].items():
            rows = self.locations['books'][name]['entries']
            expected_count = len(src.get('entries', []))
            if src['status'] == 'image_only':
                expected_count = len(rows)  # rows are derived from native PDF link annotations
            self.assertEqual(len(rows), expected_count, name)
            for i, row in enumerate(rows, 1):
                target = row['location']
                self.assertIn(target['status'], allowed, f'{name} row {i}')
                page = target.get('pdfPage')
                if page is not None:
                    self.assertGreaterEqual(page, 1, f'{name} row {i}')
                    self.assertLessEqual(page, self.base[name]['pages'], f'{name} row {i}')
                if target['status'] == 'heading':
                    self.assertTrue(target.get('heading'), f'{name} row {i}')
                    self.assertEqual(len(target.get('rect', [])), 4, f'{name} row {i}')
                    x0, y0, x1, y1 = target['rect']
                    self.assertLess(x0, x1, f'{name} row {i}')
                    self.assertLess(y0, y1, f'{name} row {i}')
                if target['status'] == 'source_anchor':
                    self.assertTrue(row.get('sourceRect'), f'{name} row {i}')
                    self.assertEqual(target['method'], 'printed-source-link')

    def test_classification_is_a_complete_partition_of_the_frozen_samples(self):
        classification = read(HERE / 'classification.json')
        usable = set(classification['usable'])
        unusable = set(classification['unusable'])
        self.assertEqual(len(usable), len(classification['usable']))
        self.assertEqual(len(unusable), len(classification['unusable']))
        self.assertEqual(set(classification['reasons']), unusable)
        self.assertTrue(set(classification['notes']) <= usable)
        self.assertFalse(usable & unusable)
        self.assertEqual(usable | unusable, set(self.base))
        self.assertEqual(usable, {name for name, row in self.base.items()
                                  if row['expected'] == 'locate'})
        self.assertEqual(unusable, {name for name, row in self.base.items()
                                    if row['expected'] == 'reject'})

    def test_navigation_preserves_all_printed_rows_and_evidence(self):
        self.assertEqual(set(self.base), set(self.printed['books']))
        for name, src in self.printed['books'].items():
            book = self.locations['books'][name]
            self.assertEqual(book['pages'], src['pages'], name)
            self.assertEqual(self.base[name]['tocPages'], [min(src['pages']), max(src['pages'])], name)
            self.assertEqual(sorted({e['toc'] for e in src['entries']}), src['pages'], name)
            for i, (original, row) in enumerate(zip(src['entries'], book['entries'], strict=True), 1):
                self.assertEqual(original, {k: v for k, v in row.items() if k != 'location'}, (name, i))
                target = row['location']
                self.assertEqual(target.get('pdfPage') is not None,
                                 target['status'] in {'heading', 'source_anchor', 'page_only'}, (name, i))
                if src.get('navigation') == 'source_anchor':
                    self.assertEqual(target['status'], 'source_anchor', (name, i))
            missing = any(r['location']['status'] == 'missing_body' for r in book['entries'])
            self.assertEqual(missing, self.base[name]['expected'] == 'reject', name)

    def test_classified_targets_are_ordered_and_missing_pages_are_not_invented(self):
        for name, book in self.locations['books'].items():
            pages = []
            for row in book['entries']:
                target = row['location']
                if target['status'] == 'missing_body':
                    self.assertEqual(self.base[name]['expected'], 'reject', name)
                    self.assertIsNone(target.get('pdfPage'), name)
                else:
                    self.assertIsNotNone(target.get('pdfPage'), (name, row['label']))
                    pages.append(target['pdfPage'])
                if 'visualTarget' in row:
                    self.assertEqual(row['visualTarget'], target.get('pdfPage'), name)
            self.assertEqual(pages, sorted(pages), name)

    def test_critical_folio_and_non_heading_evidence_are_not_overstated(self):
        def rows(name):
            return self.locations['books'][name]['entries']
        psbp = next(row for row in rows('psbp') if row['label'].startswith('4.5 '))
        self.assertEqual(psbp['location']['pdfPage'], 142)  # printed folio 132
        self.assertEqual(rows('mit-calculus-course-notes')[0]['location']['status'], 'page_only')
        self.assertEqual(rows('sas')[0]['location']['status'], 'source_anchor')
        self.assertEqual(psbp['printed'], '132')

    def test_verified_numbered_sections_retain_distinct_ordered_positions(self):
        sections = read(HERE / 'sections.json')['books']
        for name, book in sections.items():
            if not book.get('sections'):
                continue
            answer = self.locations['books'][name]['entries']
            by_code = {r.get('code'): r['location'] for r in answer if r.get('code')}
            # Some printed directories use glyph spellings that differ from the
            # earlier section transcription; only assert rows joined exactly.
            previous = {}
            for section in book['sections']:
                target = by_code.get(section['code'])
                if not target or target['status'] != 'heading':
                    continue
                pos = (target['pdfPage'], target['rect'][1])
                parent = section['code'].rsplit('.', 1)[0]
                if parent in previous:
                    self.assertGreater(pos, previous[parent], f'{name} {section["code"]}')
                previous[parent] = pos
