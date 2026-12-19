import asyncio
import json
import tempfile
import unittest
from functools import partial
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from starlette.requests import Request

import pymupdf

from tools.pdf_toc import PdfTocError, parse_pdf_toc
from server import documents, generation, model_config, pdf_document, pdf_import, pdf_plan, pdf_ranges, uploads, workers
from server.app import create_runtime


class PdfTocTests(unittest.TestCase):
    def test_prefers_embedded_bookmarks_and_preserves_hierarchy(self):
        with pymupdf.open() as doc:
            doc.new_page()
            doc.new_page()
            doc.set_toc([[1, "Chapter One", 1], [2, "1.1 Topic", 2]])
            result = parse_pdf_toc(doc.tobytes())
        self.assertEqual(result["source"], "bookmark")
        self.assertEqual(result["chapters"][0]["title"], "Chapter One")
        self.assertEqual(result["chapters"][0]["topics"],
                         [{"id": result["structure"][0]["children"][0]["id"], "title": "1.1 Topic", "level": 1, "page": 2}])
        self.assertEqual(len(result["navigation"]), 2)

    def test_preserves_raw_nested_structure_separately_from_derived_chapters(self):
        with pymupdf.open() as doc:
            [doc.new_page() for _ in range(3)]
            doc.set_toc([[1, "Part I", 1], [2, "Chapter 1", 1],
                         [3, "1.1 Topic", 2], [2, "Chapter 2", 3]])
            result = parse_pdf_toc(doc.tobytes())
        roots = result["structure"]
        self.assertEqual([(x["title"], x["level"]) for x in roots], [("Part I", 1)])
        self.assertEqual([x["title"] for x in roots[0]["children"]],
                         ["Chapter 1", "Chapter 2"])
        self.assertEqual(roots[0]["children"][0]["children"][0]["title"], "1.1 Topic")
        self.assertEqual([x["title"] for x in result["navigation"]],
                         ["Part I", "Chapter 1", "1.1 Topic", "Chapter 2"])

    def test_flat_source_directory_stays_flat_in_raw_structure(self):
        with pymupdf.open() as doc:
            [doc.new_page() for _ in range(2)]
            doc.set_toc([[1, "Limits", 1], [1, "Derivatives", 2]])
            result = parse_pdf_toc(doc.tobytes())
        self.assertEqual([node["children"] for node in result["structure"]], [[], []])

    def test_extracts_printed_contents_without_bookmarks(self):
        with pymupdf.open() as doc:
            page = doc.new_page()
            page.insert_text((45, 80), "Contents")
            page.insert_text((45, 120), "Chapter 1 Introduction .......... 3")
            page.insert_text((45, 150), "1.1 First topic .......... 5")
            doc.new_page()
            result = parse_pdf_toc(doc.tobytes())
        self.assertEqual(result["source"], "printed")
        self.assertEqual(result["chapters"][0]["title"], "Chapter 1 Introduction")
        self.assertEqual(result["chapters"][0]["topics"][0]["title"], "1.1 First topic")

    def test_reports_empty_and_rejects_invalid_pdf(self):
        with pymupdf.open() as doc:
            doc.new_page()
            with self.assertRaisesRegex(PdfTocError, '前 20 页'):
                parse_pdf_toc(doc.tobytes())
        with self.assertRaises(PdfTocError):
            parse_pdf_toc(b"not a pdf")

    def test_numbered_first_chapter_is_not_mistaken_for_book_title(self):
        with pymupdf.open() as doc:
            doc.new_page()
            doc.set_toc([[1, "1. Solutions to differential equations", 1],
                         [2, "1.1 Introduction", 1],
                         [1, "2. Modeling", 2]])
            result = parse_pdf_toc(doc.tobytes())
        self.assertEqual([c["title"] for c in result["chapters"]],
                         ["1. Solutions to differential equations", "2. Modeling"])
        self.assertEqual(result["chapters"][0]["topics"][0]["title"], "1.1 Introduction")

    def test_unlabeled_lecture_units_are_not_flattened_into_their_topics(self):
        with pymupdf.open() as doc:
            doc.new_page()
            doc.set_toc([[1, "Rigid Body Dynamics", 1],
                         [2, "Euler's equations", 1],
                         [1, "Vibrations and Oscillations", 2]])
            result = parse_pdf_toc(doc.tobytes())
        self.assertEqual([c["title"] for c in result["chapters"]],
                         ["Rigid Body Dynamics", "Vibrations and Oscillations"])
        self.assertEqual(result["chapters"][0]["topics"][0]["title"], "Euler's equations")

    def test_book_section_paragraph_hierarchy_is_retained(self):
        with pymupdf.open() as doc:
            [doc.new_page() for _ in range(2)]
            doc.set_toc([[1, "Introduction", 1], [1, "First Book. Foundations.", 2],
                         [2, "First Section. Rational Functions.", 2],
                         [3, "§ 1. Integral functions", 2]])
            result = parse_pdf_toc(doc.tobytes())
        self.assertEqual([c["title"] for c in result["chapters"]],
                         ["First Book. Foundations."])
        self.assertEqual([(t['title'], t['level']) for t in result['chapters'][0]['topics']],
                         [('First Section. Rational Functions.', 1), ('§ 1. Integral functions', 2)])
        supplemental = {x["title"]: x["role"] for x in result["supplemental"]}
        self.assertEqual(supplemental["Introduction"], "other_navigation")
        self.assertNotIn("First Book. Foundations.", supplemental)

    def test_document_title_bookmark_is_not_a_learning_chapter(self):
        with pymupdf.open() as doc:
            doc.new_page()
            doc.set_metadata({"title": "Sample Textbook"})
            doc.set_toc([[1, "Sample Textbook", 1],
                         [1, "Why unit tests matter", 1],
                         [1, "Hello, World", 1]])
            result = parse_pdf_toc(doc.tobytes())
        self.assertEqual([c["title"] for c in result["chapters"]],
                         ["Why unit tests matter", "Hello, World"])
        self.assertEqual(result["supplemental"][0]["role"], "book_title")
        self.assertEqual(result["supplemental"][0]["id"], result["structure"][0]["id"])

    def test_nonchapter_navigation_is_preserved_as_supplemental(self):
        with pymupdf.open() as doc:
            [doc.new_page() for _ in range(4)]
            doc.set_toc([[1, "Contents", 1], [1, "Chapter 1 Basics", 2],
                         [1, "Appendix A: Tables", 3], [1, "Index", 4]])
            result = parse_pdf_toc(doc.tobytes())
        self.assertEqual([c["title"] for c in result["chapters"]], ["Chapter 1 Basics"])
        self.assertEqual({x["title"]: x["role"] for x in result["supplemental"]},
                         {"Contents": "front_matter", "Appendix A: Tables": "appendix",
                          "Index": "back_matter"})

    def test_password_protected_pdf_is_reported(self):
        with pymupdf.open() as doc:
            doc.new_page()
            protected = doc.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256,
                                    owner_pw="owner", user_pw="secret")
        with self.assertRaisesRegex(PdfTocError, "密码保护"):
            parse_pdf_toc(protected)

    def test_numbering_can_recover_flat_children_without_editing_bookmarks(self):
        with pymupdf.open() as doc:
            doc.new_page()
            doc.set_toc([[1, title, 1] for title in ('Chapter 1 A', '1.1 B', '1.1.1 C',
                         '1.2 D', 'Chapter 2 E', 'Answer Key')])
            result = parse_pdf_toc(doc.tobytes())
        self.assertEqual(len(result['structure']), 6)
        self.assertEqual([c['title'] for c in result['chapters']], ['Chapter 1 A', 'Chapter 2 E'])
        self.assertEqual([(s['title'], s['level']) for s in result['chapters'][0]['topics']],
                         [('1.1 B', 1), ('1.1.1 C', 2), ('1.2 D', 1)])

    def test_mismatched_bookmarks_are_not_silently_dropped(self):
        for level in (1, 2):
            with self.subTest(level=level), pymupdf.open() as doc:
                doc.new_page()
                doc.set_toc([[1, 'Chapter 1 A', 1], [level, '3.1 Orphan', 1]])
                with self.assertRaisesRegex(PdfTocError, '3.1 Orphan'):
                    parse_pdf_toc(doc.tobytes())

    def test_chinese_parts_and_disabled_bookmarks_keep_their_own_children(self):
        with pymupdf.open() as doc:
            doc.new_page()
            doc.set_toc([[1, '第一篇 基础', -1], [2, '第一章 导论', 1], [3, '第一节 函数', 1],
                         [3, '习题', 1], [1, '第二篇 进阶', 1], [2, '第二章 极限', 1],
                         [1, '附录 A', 1], [2, '第三章 补充', 1]])
            result = parse_pdf_toc(doc.tobytes())
        self.assertIsNone(result['structure'][0]['page'])
        self.assertEqual([(c['parents'], c['title']) for c in result['chapters']],
                         [(['第一篇 基础'], '第一章 导论'), (['第二篇 进阶'], '第二章 极限')])
        self.assertEqual([s['title'] for s in result['chapters'][0]['topics']], ['第一节 函数'])

    def test_printed_part_chapter_section_and_header_boundary(self):
        with pymupdf.open() as doc:
            page = doc.new_page()
            for i, line in enumerate(['Header ..... 1', 'Contents', 'Part I ..... 2',
                                      'Chapter 1 Limits ..... 3', '1.1 Definition .... 4',
                                      '1.1.1 Notation ..... 5', 'Chapter 2 Functions ..... 6']):
                page.insert_text((48, 40 + i * 20), line)
            result = parse_pdf_toc(doc.tobytes())
        self.assertEqual([n['level'] for n in result['navigation']], [1, 2, 3, 4, 2])
        self.assertEqual([c['kind'] for c in result['chapters']], ['chapter', 'chapter'])
        self.assertEqual(result['chapters'][0]['topics'][1]['level'], 2)

    def test_numbered_auxiliary_items_are_not_lessons(self):
        with pymupdf.open() as doc:
            doc.new_page()
            doc.set_toc([[1, '1. Solutions to differential equations', 1], [1, '2. Problems', 1],
                         [1, '3. Solutions to (some of) the problems', 1], [1, '4. Thank you', 1]])
            result = parse_pdf_toc(doc.tobytes())
        self.assertEqual([c['kind'] for c in result['chapters']], ['unit'])
        self.assertEqual([n['role'] for n in result['supplemental']], ['exercises', 'answers', 'back_matter'])

    def test_printed_orphan_cannot_become_child_of_unrelated_prefix(self):
        with pymupdf.open() as doc:
            page = doc.new_page()
            for i, title in enumerate(['Contents', 'Chapter 1 A .... 3', '1.1 B .... 4',
                                       '1.2.1 Missing parent .... 5', 'Chapter 2 C .... 7']):
                page.insert_text((40, 40 + i * 22), title)
            with self.assertRaisesRegex(PdfTocError, '1.2.1 Missing parent'):
                parse_pdf_toc(doc.tobytes())

    def test_scan_stops_before_page_21(self):
        with pymupdf.open() as doc:
            for _ in range(21):
                page = doc.new_page()
            page.insert_text((40, 60), 'Contents')
            page.insert_text((40, 90), 'Chapter 1 .... 22')
            with self.assertRaisesRegex(PdfTocError, '前 20 页'):
                parse_pdf_toc(doc.tobytes())


class PdfDirectoryLifecycleTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.ctx = create_runtime(self.root)
        self.enterContext(patch.object(pdf_import, 'TemporaryDirectory', partial(tempfile.TemporaryDirectory, dir=self.root)))
        self.addCleanup(self.ctx.previews.clear)

    @staticmethod
    def pdf(missing=False):
        with pymupdf.open() as doc:
            for titles in (['Chapter 1 Foundations', 'Only chapter one intro.'],
                           ['1.1 Rules', 'A duplicate in the page outline.', '1.1 Rules', 'Only rule body.',
                            '1.1.1 Deepening', 'Only detail body.'],
                           ['Chapter 2 Applications', 'Adjacent chapter must stay out.'],
                           ['Another page the first generation must not read.']):
                page = doc.new_page()
                for i, line in enumerate(titles):
                    if missing and line == '1.1.1 Deepening':
                        continue
                    page.insert_text((50, 50 + 35 * i), line)
            # "Rules" occurs twice; its link points to the second occurrence.
            rules = {'kind': pymupdf.LINK_GOTO, 'page': 1, 'to': pymupdf.Point(50, 109)}
            doc.set_toc([[1, 'Part I', -1], [2, 'Chapter 1 Foundations', 1], [3, '1.1 Rules', 2, rules],
                         [4, '1.1.1 Deepening', 2], [1, 'Part II', -1], [2, 'Chapter 2 Applications', 3]])
            return doc.tobytes()

    @staticmethod
    def request(data, name=b'course.pdf'):
        async def receive():
            return {'type': 'http.request', 'body': data, 'more_body': False}
        return Request({'type': 'http', 'headers': [(b'x-doc-name', name)]}, receive)

    def preview(self, data, name=b'course.pdf'):
        return asyncio.run(uploads.parse_document_toc(self.ctx, self.request(data, name)))

    def test_api_parses_toc_without_creating_import_artifacts(self):
        with pymupdf.open() as doc:
            page = doc.new_page()
            page.insert_text((45, 80), "Contents")
            page.insert_text((45, 120), "Chapter 1 Introduction .......... 3")
            result = self.preview(doc.tobytes(), b'document.pdf')
        self.assertEqual(result['source'], 'printed')
        self.assertEqual(result['topics'][0]['title'], 'Chapter 1 Introduction')
        self.assertFalse(self.ctx.paths.docs.exists())
        self.assertFalse(self.ctx.paths.plans.exists())

    def test_api_filename_identifies_book_without_reading_page_text(self):
        with pymupdf.open() as doc:
            doc.new_page()
            doc.set_toc([[1, 'A Tutorial', 1], [1, 'Hello', 1], [1, 'World', 1]])
            data = doc.tobytes()
        with patch.object(pymupdf.Page, 'get_text', side_effect=AssertionError('body read')):
            result = self.preview(data, b'A%20Tutorial.pdf')
        self.assertEqual([c['title'] for c in result['topics']], ['A Tutorial', 'Hello', 'World'])

    def test_api_reports_missing_toc_instead_of_offering_a_fallback(self):
        with pymupdf.open() as doc:
            doc.new_page()
            with self.assertRaises(HTTPException) as error:
                self.preview(doc.tobytes())
        self.assertEqual(error.exception.status_code, 422)
        self.assertIn('未导入', error.exception.detail)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_api_rejects_invalid_pdf(self):
        with self.assertRaises(HTTPException) as error:
            self.preview(b'bad')
        self.assertEqual(error.exception.status_code, 400)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_eviction_and_expiry_release_files_and_reject_stale_tokens(self):
        data = self.pdf()
        with patch.object(pdf_import, 'MAX_PREVIEWS', 1), patch.object(pdf_import, 'monotonic', return_value=0):
            old = self.preview(data)['previewId']
            first, = self.root.iterdir()
            current = self.preview(data)['previewId']
        self.assertFalse(first.exists())
        with self.assertRaises(HTTPException) as stale:
            uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=old))
        self.assertEqual(stale.exception.status_code, 409)
        with patch.object(pdf_import, 'monotonic', return_value=pdf_import.PREVIEW_TTL):
            with self.assertRaises(HTTPException) as expired:
                uploads.adjust_pdf(self.ctx, pdf_import.PdfAdjustments(previewId=current))
        self.assertEqual(expired.exception.status_code, 409)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_expiry_during_confirmation_does_not_publish_a_document(self):
        token = self.preview(self.pdf())['previewId']
        with patch.object(pdf_import, 'monotonic', side_effect=[0, float('inf')]):
            with self.assertRaises(HTTPException) as error:
                uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=token, level=2))
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(list(self.root.iterdir()), [])

    def queue(self, result, topic_id):
        with patch.object(model_config, 'config', return_value={'key': 'test-only'}), patch.object(self.ctx.runner, 'dispatch'):
            response = generation.start_generate(self.ctx, generation.GenerateInput(docId=result['docId'], plan=result['planId'],
                                                                     topics=[topic_id]))
        return self.ctx.runner.jobs[response['jobs'][0]['id']]

    def test_confirm_reopen_generate_reset_and_delete_keep_one_directory(self):
        data = self.pdf()
        with patch.object(pdf_document, 'parse_pdf_toc', wraps=parse_pdf_toc) as parser:
            with patch.object(pymupdf.Page, 'get_text', side_effect=AssertionError('preview read body')):
                preview = self.preview(data)
            self.assertFalse(self.ctx.paths.docs.exists())
            confirmation = pdf_import.PdfConfirmation(previewId=preview['previewId'], level=2)
            saved = uploads.confirm_pdf(self.ctx, confirmation)
            doc_id = saved['docId']
            with self.assertRaises(HTTPException) as stale:
                uploads.confirm_pdf(self.ctx, confirmation)
            self.assertEqual(stale.exception.status_code, 409)
            with self.assertRaises(HTTPException) as replan:
                generation.start_plan(self.ctx, generation.PlanInput(docId=doc_id))
            self.assertEqual(replan.exception.status_code, 409)

            original_pdf = self.ctx.paths.docs / f'{doc_id}.pdf'
            directory_file = self.ctx.paths.plans / (saved['planId'] + '.json')
            original_directory = directory_file.read_bytes()
            self.assertEqual(original_pdf.read_bytes(), data)
            self.assertEqual(list(self.root.rglob('*.md')), [])
            reopened = documents.get_document(self.ctx, doc_id)['plan']
            self.assertEqual(reopened['pdf']['structure'], preview['structure'])
            topics = preview['levelOptions']['2']
            self.assertEqual(reopened['topics'], topics)
            self.assertEqual(len(topics), 2)
            self.assertEqual(reopened['level'], 2)
            selected = topics[0]
            node_id = selected['sourceNodeId']
            tree_nodes = {n['id']: n for n in pdf_ranges.walk(reopened['pdf']['structure'])}
            chapter = tree_nodes[node_id]
            self.assertEqual(chapter['title'], 'Chapter 1 Foundations')
            self.assertEqual(chapter['pageRange'], {'from': 1, 'to': 3})

            job = self.queue(saved, topics[0]['id'])
            files = self.root / 'sections' / doc_id
            plan_path = files / (topics[0]['id'] + '.json')
            self.assertIn(f'--plan={plan_path}', job['args'])
            self.assertIn(f'--src={original_pdf}', job['args'])
            get_text = pymupdf.Page.get_text

            def only_touched_pages(page, *args, **kwargs):
                self.assertLess(page.number, 3, 'no read past the adjacent chapter boundary')
                return get_text(page, *args, **kwargs)

            with patch.object(pymupdf.Page, 'get_text', only_touched_pages):
                workers.prepare_pdf_topic(self.ctx.paths, job)
            section_plan = json.loads(plan_path.read_text(encoding='utf-8'))
            actual = section_plan['topics'][0]['sections']
            expected = list(pdf_ranges.walk([chapter]))
            self.assertEqual([s['id'] for s in actual], [n['id'] for n in expected])
            self.assertEqual(actual[0]['directoryPath'], ['Part I'])
            self.assertEqual(actual[0]['directoryRange'], chapter['pageRange'])
            self.assertEqual(actual[2]['parentId'], actual[1]['id'])
            texts = [(files / (n['id'] + '.md')).read_text(encoding='utf-8') for n in actual]
            self.assertIn('Only rule body.', texts[1])
            self.assertNotIn('A duplicate', texts[1])
            self.assertIn('Only detail body.', texts[2])
            self.assertNotIn('Adjacent chapter', ''.join(texts))
            self.assertCountEqual([p.stem for p in files.glob('*.md')], [n['id'] for n in expected])
            with patch.object(pdf_document, 'extract_sections', side_effect=AssertionError('cached body reread')):
                workers.prepare_pdf_topic(self.ctx.paths, job)
            self.assertEqual(directory_file.read_bytes(), original_directory)

            documents.reset_document(self.ctx, doc_id)
            self.assertFalse(files.exists())
            self.assertEqual(directory_file.read_bytes(), original_directory)
            self.assertEqual(documents.get_document(self.ctx, doc_id)['plan'], reopened)
            self.assertTrue(original_pdf.exists())
            documents.delete_document(self.ctx, doc_id)
            self.assertFalse(directory_file.exists())
            self.assertFalse(original_pdf.exists())
            parser.assert_called_once()

    def test_missing_heading_does_not_block_reliable_page_range_extraction(self):
        result = self.preview(self.pdf(missing=True))
        saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=result['previewId'], level=2))
        plan = documents.get_document(self.ctx, saved['docId'])['plan']
        topic = plan['topics'][0]
        sections = pdf_document.extract_sections(self.ctx.paths.docs / (saved['docId'] + '.pdf'), plan, topic)
        self.assertIn('Only rule body.', sections[1][1])
        self.assertIn('Only detail body.', sections[2][1])


    def test_numbered_body_headings_with_unnumbered_bookmarks(self):
        with pymupdf.open() as doc:
            doc.new_page().insert_text((40, 50), 'Introduction\n1.1  Programs\nFirst paragraph.')
            doc.new_page().insert_text((40, 50), 'Continuation.\n1.2  Running Python\nNext section.')
            doc.set_toc([[1, 'Programs', 1], [1, 'Running Python', 2]])
            data = self.preview(doc.tobytes())
        saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=data['previewId']))
        plan = documents.get_document(self.ctx, saved['docId'])['plan']
        [(meta, text)] = pdf_document.extract_sections(
            self.ctx.paths.docs / (saved['docId'] + '.pdf'), plan, plan['topics'][0])
        self.assertEqual(meta['directoryRange'], {'from': 1, 'to': 2})
        self.assertIn('First paragraph.', text)
        self.assertIn('Continuation.', text)
        self.assertNotIn('Introduction', text)
        self.assertNotIn('Next section.', text)

    def test_incomplete_directory_rejected_before_confirmation(self):
        for lines, reason in [(['Contents', 'Chapter 1 A .... 2', 'Chapter 2 B .... ?', 'Chapter 3 C .... 4'], 'Chapter 2 B'),
                              (['Contents', 'First .... 2', 'Lost entry', 'Last .... 4'], 'Lost entry')]:
            with self.subTest(lines=lines), pymupdf.open() as doc:
                page = doc.new_page()
                for i, line in enumerate(lines):
                    page.insert_text((40, 50 + i * 25), line)
                with self.assertRaises(HTTPException) as error:
                    self.preview(doc.tobytes())
                self.assertEqual(error.exception.status_code, 422)
                self.assertIn(reason, error.exception.detail)
                self.assertEqual(list(self.root.iterdir()), [])

    def test_correct_bookmark_reindexes_inherited_parent_and_keeps_evidence(self):
        data = self.preview(self.pdf())
        uid = data['structure'][0]['children'][0]['id']
        token = data['previewId']
        for changes in ({uid: 3}, {uid: 0}, {'unknown': 1}, {data['structure'][0]['id']: 2}):
            with self.assertRaises(HTTPException):
                uploads.adjust_pdf(self.ctx, pdf_import.PdfAdjustments(previewId=token, overrides=changes))
        edits = dict(previewId=token, overrides={uid: 2})
        with patch.object(pdf_document, 'preview', side_effect=AssertionError('reparsed')):
            views = uploads.adjust_pdf(self.ctx, pdf_import.PdfAdjustments(**edits))
            self.assertEqual(views['levelOptions']['1'][0]['pageFrom'], 2)
            self.assertEqual(uploads.adjust_pdf(self.ctx, pdf_import.PdfAdjustments(previewId=token))['levelOptions']['1'][0]['pageFrom'], 1)
            saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(**edits))
        plan = json.loads((self.ctx.paths.plans / (saved['planId'] + '.json')).read_text(encoding='utf-8'))
        root = plan['pdf']['structure'][0]
        child = root['children'][0]
        self.assertEqual((root['pdfPage'], child['pdfPage'], child['page']), (2, 2, 1))
        self.assertEqual(child['rangeSource'], 'manual')
        self.assertEqual(child['children'][0]['pdfPage'], 2)

    def test_offset_is_confined_to_one_decimal_run_and_overrides_take_priority(self):
        with pymupdf.open() as doc:
            for _ in range(15):
                doc.new_page()
            doc.set_page_labels([dict(startpage=0, style='r'), dict(startpage=2, style='D'), dict(startpage=9, style='D')])
            doc.set_toc([[1, 'Preface', 1], [1, 'First', 3], [2, 'Notes', 4], [1, 'Next', 6],
                         [1, 'Restart', 10], [1, 'End', 14]])
            data = self.preview(doc.tobytes())
        preface, first, second, restart, end = data['structure']
        notes = first['children'][0]
        self.assertEqual(list(data['offsetGroups'].values()), [[first['id'], notes['id'], second['id']], [restart['id'], end['id']]])
        token = data['previewId']
        for offsets in ({preface['id']: 1}, {first['id']: 6}, {restart['id']: 2}):
            with self.assertRaises(HTTPException):
                uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=token, offsets=offsets))
        edits = dict(previewId=token, offsets={first['id']: 1}, overrides={notes['id']: 6})
        for _ in range(2):
            views = uploads.adjust_pdf(self.ctx, pdf_import.PdfAdjustments(**edits))
            self.assertEqual([t['pageFrom'] for t in views['levelOptions']['1']], [1, 4, 7, 10, 14])
            self.assertEqual([t['pageFrom'] for t in views['levelOptions']['2']], [1, 6, 7, 10, 14])
        original = uploads.adjust_pdf(self.ctx, pdf_import.PdfAdjustments(previewId=token))
        self.assertEqual(original['levelOptions'], data['levelOptions'])
        saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(**edits, selectedIds=[first['id']]))
        plan = json.loads((self.ctx.paths.plans / (saved['planId'] + '.json')).read_text(encoding='utf-8'))
        self.assertEqual(len(plan['topics']), 1)
        roots = plan['pdf']['structure']
        self.assertEqual(roots[0]['pageRange'], {'from': 1, 'to': 4})
        self.assertEqual(roots[1]['rangeSource'], 'manual_offset')
        self.assertEqual(roots[1]['children'][0]['pageRange'], {'from': 6, 'to': 7})
        self.assertEqual(roots[3]['rangeSource'], 'bookmark')

    def test_segment_breaks_on_unlabelled_pages_and_changed_offset(self):
        entries = [dict(id=str(i), pdfPage=p, printedPage=n, rangeSource='link', children=[])
                   for i, (p, n) in enumerate([(2, 1), (4, 3), (6, 4), (7, 5), (8, None), (9, 7), (11, 9)])]
        self.assertEqual(pdf_plan.offset_groups(dict(pageLabels=[], structure=entries)),
                         {'0': ['0', '1'], '2': ['2', '3'], '5': ['5', '6']})

    def test_decode_unicode_label_and_separate_tight_section_number(self):
        from tools.pdf_toc import _decode_label
        self.assertEqual(_decode_label('<FEFF00310035>'), '15')
        self.assertEqual(_decode_label('vii'), 'vii')
        with pymupdf.open() as doc:
            page = doc.new_page()
            page.insert_text((50, 50), 'Contents\n10 Basic .... 1\n10.10Checking .... 2')
            doc.new_page()
            doc.new_page()
            data = self.preview(doc.tobytes())
        child = data['structure'][0]['children'][0]
        self.assertEqual((child['rawTitle'], child['title']), ('10.10Checking', '10.10 Checking'))

    def test_manual_pages_required_and_retryable_without_reparsing(self):
        with pymupdf.open() as doc:
            page = doc.new_page()
            for i, line in enumerate(['Contents', 'CH    TOPICS', 'A    Functions', 'B    Limits']):
                page.insert_text((40, 50 + i * 25), line)
            for title in ['Functions', 'Limits']:
                doc.new_page().insert_text((40, 50), title + '\nA paragraph.')
            result = self.preview(doc.tobytes())
        a, b = [n['id'] for n in result['missingPages']]
        token = result['previewId']
        for pages in [{}, {a: 2}, {a: 1, b: 3}, {a: 3, b: 2}, {a: 2, b: 4}, {a: 2, b: 3, 'other': 3}]:
            with self.assertRaises(HTTPException) as error:
                uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=token, pages=pages))
            self.assertEqual(error.exception.status_code, 422)
            self.assertFalse(self.ctx.paths.docs.exists())
        with self.assertRaises(HTTPException):
            uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=token, pages={a: 2, b: 3}, selectedIds=['bad']))
        saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=token, pages={a: 2, b: 3}))
        plan = documents.get_document(self.ctx, saved['docId'])['plan']
        first = plan['pdf']['structure'][0]
        self.assertIsNone(first['page'])
        self.assertEqual(first['pdfPage'], 2)
        self.assertEqual(first['pageRange'], {'from': 2, 'to': 3})
        self.assertEqual(plan['topics'][0]['pageTo'], 3)
        sections = pdf_document.extract_sections(self.ctx.paths.docs / (saved['docId'] + '.pdf'), plan, plan['topics'][0])
        self.assertIn('A paragraph.', sections[0][1])
        self.assertNotIn('Limits', sections[0][1])

    def test_printed_numbers_are_not_pdf_positions(self):
        with pymupdf.open() as doc:
            doc.new_page().insert_text((40, 50), 'Contents\nFunctions .... 1')
            doc.new_page().insert_text((40, 50), 'Functions')
            self.assertEqual(self.preview(doc.tobytes())['missingPages'][0]['printed'], 1)
            doc.set_page_labels([{'startpage': 0, 'style': 'r'}, {'startpage': 1, 'style': 'D'}])
            result = self.preview(doc.tobytes())
            self.assertEqual(result['missingPages'], [])
            self.assertEqual(result['structure'][0]['pdfPage'], 2)

    def test_printed_span_exceeds_document_requires_manual_positions(self):
        with pymupdf.open() as doc:
            for _ in range(3):
                doc.new_page()
            doc[0].insert_text((40, 50), 'Contents\nChapter 1 .... 1\nChapter 2 .... 99')
            result = self.preview(doc.tobytes())
        missing = result['missingPages']
        self.assertEqual([n['printed'] for n in missing], [1, 99])
        self.assertTrue(all('跨度' in n['reason'] for n in missing))
        token = result['previewId']
        with self.assertRaises(HTTPException) as exc:
            uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=token))
        self.assertEqual(exc.exception.status_code, 422)
        pages = {missing[0]['id']: 2, missing[1]['id']: 3}
        saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=token, pages=pages))
        self.assertEqual([t['pageFrom'] for t in documents.get_document(self.ctx, saved['docId'])['plan']['topics']], [2, 3])

    def test_printed_page_anchor_maps_pages_after_front_matter(self):
        with pymupdf.open() as doc:
            for _ in range(6):
                doc.new_page()
            doc[0].insert_text((40, 50), 'Contents\nChapter 1 .... 1\nChapter 2 .... 3')
            result = self.preview(doc.tobytes())
        self.assertEqual(result['source'], 'printed')
        self.assertEqual(len(result['missingPages']), 2)
        saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(
            previewId=result['previewId'], pageAnchor={'printed': 1, 'pdf': 4}))
        plan = documents.get_document(self.ctx, saved['docId'])['plan']
        roots = plan['pdf']['structure']
        self.assertEqual([node['pdfPage'] for node in roots], [4, 6])
        self.assertEqual([node['pageRange'] for node in roots],
                         [{'from': 4, 'to': 6}, {'from': 6, 'to': 6}])

    def test_anchor_only_checks_selected_unit_and_its_boundary(self):
        with pymupdf.open() as doc:
            for _ in range(10):
                doc.new_page()
            page = doc[0]
            page.insert_text((40, 50), 'Contents\nFunctions .... 1\nLimits .... 3\nIntegrals .... 5')
            page.insert_link({'kind': pymupdf.LINK_GOTO, 'from': page.search_for('Integrals')[0], 'page': 8})
            preview = self.preview(doc.tobytes())
        first, second, last = preview['structure']
        self.assertEqual(last['pdfPage'], 9)

        def select(node):
            return uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(
                previewId=preview['previewId'], selectedIds=[node['id']], pageAnchor={'printed': 1, 'pdf': 2}))

        # Integrals is a required boundary for Limits but irrelevant to Functions.
        with self.assertRaises(HTTPException) as conflict:
            select(second)
        self.assertIn('Integrals', str(conflict.exception.detail))
        saved = select(first)
        plan = documents.get_document(self.ctx, saved['docId'])['plan']
        self.assertEqual([n['pdfPage'] for n in plan['pdf']['structure']], [2, 4, 9])
        self.assertEqual(len(plan['topics']), 1)

    def test_legacy_chinese_outline_bytes_and_unicode(self):
        with pymupdf.open() as doc:
            doc.new_page()
            doc.set_toc([[1, 'First', 1], [1, 'Second', 1], [1, '中文标题', 1]])
            for xref, title in zip(doc.get_outline_xrefs(), ['概率论与数理统计', '练习']):
                doc.xref_set_key(xref, 'Title', '<' + title.encode('gb2312').hex() + '>')
            result = self.preview(doc.tobytes())
            self.assertEqual([n['title'] for n in result['structure']], ['概率论与数理统计', '练习', '中文标题'])
            json.dumps(result, ensure_ascii=False).encode('utf8')

    def test_outlier_preserves_tree_and_only_blocks_dependent_units(self):
        with pymupdf.open() as doc:
            for _ in range(10):
                doc.new_page()
            doc.set_toc([[1, 'A', 2], [2, 'A.1', 2], [1, 'B', 4], [1, 'C', 10],
                         [1, 'D', 6], [1, 'E', 8]])
            data = self.preview(doc.tobytes())
        a, b, c, d, e = data['structure']
        self.assertEqual(c['locationStatus'], 'order_conflict')
        self.assertEqual(c['page'], 10)
        self.assertIsNone(c['pdfPage'])
        self.assertEqual(b['rangeStatus'], 'needs_boundary')
        self.assertIsNone(b['pageRange'])
        self.assertEqual(a['children'][0]['pageRange'], {'from': 2, 'to': 4})
        self.assertEqual(d['pageRange'], {'from': 6, 'to': 8})
        self.assertEqual([t['missingPageIds'] for t in data['topics']], [[], [c['id']], [c['id']], [], []])
        token = data['previewId']
        for pages in ({}, {c['id']: 9}, {c['id']: 0}):
            with self.assertRaises(HTTPException):
                uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=token, pages=pages, selectedIds=[b['id']]))
        saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=token, selectedIds=[a['id'], d['id']]))
        plan = documents.get_document(self.ctx, saved['docId'])['plan']
        self.assertEqual(plan['pdf']['structure'], data['structure'])
        self.assertEqual([t['title'] for t in plan['topics']], ['A', 'D'])

    def test_duplicate_labels_and_roman_pages_stay_separate(self):
        with pymupdf.open() as doc:
            doc.new_page().insert_text((40, 50), 'Contents\nPreface .... ii\nChapter 1 A .... 1')
            for _ in range(4):
                doc.new_page()
            doc.set_page_labels([{'startpage': 0, 'style': 'r'}, {'startpage': 2, 'style': 'D'},
                                 {'startpage': 4, 'style': 'D'}])
            result = self.preview(doc.tobytes())
        preface, chapter = result['structure']
        self.assertEqual((preface['printedPage'], preface['pdfPage']), ('ii', 2))
        self.assertEqual(chapter['labelPages'], [3, 5])
        self.assertEqual(chapter['locationStatus'], 'ambiguous')
        self.assertIsNone(preface['pageRange'])
        self.assertEqual(result['topics'][0]['missingPageIds'], [chapter['id']])

    def test_child_outside_parent_cannot_invalidate_adjacent_chapter(self):
        with pymupdf.open() as doc:
            for _ in range(8):
                doc.new_page()
            doc.set_toc([[1, 'A', 2], [2, 'A1', 1], [2, 'A2', 3], [2, 'A3', 8], [1, 'B', 5]])
            data = self.preview(doc.tobytes())
        a, b = data['structure']
        first, middle, last = a['children']
        self.assertEqual([n['locationStatus'] for n in a['children']], ['outside_parent', 'located', 'outside_parent'])
        self.assertEqual(a['pageRange'], {'from': 2, 'to': 5})
        self.assertEqual(b['pageRange'], {'from': 5, 'to': 8})
        self.assertEqual(data['topics'][0]['missingPageIds'], [first['id'], last['id']])
        self.assertEqual(data['levelOptions']['2'][1]['missingPageIds'], [last['id']])
        saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=data['previewId'],
                                    pages={first['id']: 2, last['id']: 4}, selectedIds=[a['id']]))
        children = documents.get_document(self.ctx, saved['docId'])['plan']['pdf']['structure'][0]['children']
        self.assertEqual([n['pdfPage'] for n in children], [2, 3, 4])
        self.assertEqual([n['page'] for n in children], [1, 3, 8])

    def test_unknown_first_child_blocks_inherited_boundary_not_later_units(self):
        with pymupdf.open() as doc:
            for _ in range(6):
                doc.new_page()
            doc.set_toc([[1, 'A', 1], [1, 'Group', -1], [2, 'First', -1], [2, 'Second', 4], [1, 'B', 5]])
            data = self.preview(doc.tobytes())
        a, group, b = data['structure']
        self.assertIsNone(group['pdfPage'])
        first = group['children'][0]['id']
        self.assertEqual([t['missingPageIds'] for t in data['topics']], [[first], [first], []])
        saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=data['previewId'],
                                    pages={first: 3}, selectedIds=[a['id']]))
        self.assertEqual(documents.get_document(self.ctx, saved['docId'])['plan']['topics'][0]['pageTo'], 3)

    def test_shared_boundary_shallow_leaf_and_selection(self):
        with pymupdf.open() as doc:
            for _ in range(6):
                doc.new_page()
            doc.set_toc([[1, 'Preface', 1], [1, 'A', 2], [2, 'Exercises', 3],
                         [2, 'Summary', 3], [1, 'Index', 5]])
            data = self.preview(doc.tobytes())
        roots = data['structure']
        self.assertEqual(roots[1]['pageRange'], {'from': 2, 'to': 5})
        self.assertEqual(roots[2]['pageRange'], {'from': 5, 'to': 6})
        self.assertEqual(roots[1]['children'][0]['pageRange'], {'from': 3, 'to': 3})
        units = data['levelOptions']['2']
        self.assertEqual([u['title'] for u in units], ['Preface', 'Exercises', 'Summary', 'Index'])
        uid = units[2]['sourceNodeId']
        for ids in [[], [uid, uid], [roots[1]['id']]]:
            with self.assertRaises(HTTPException):
                uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=data['previewId'], level=2, selectedIds=ids))
        saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=data['previewId'], level=2, selectedIds=[uid]))
        plan = documents.get_document(self.ctx, saved['docId'])['plan']
        self.assertEqual(plan['topics'], [units[2]])
        self.assertEqual(plan['pdf']['structure'], roots)

    def test_ambiguous_destinations_require_confirmation_and_empty_body_fails(self):
        for pages in [(1, 1), (2, 1)]:
            with pymupdf.open() as doc:
                doc.new_page()
                doc.new_page()
                doc.set_toc([[1, 'A', pages[0]], [1, 'B', pages[1]]])
                data = self.preview(doc.tobytes())
                self.assertEqual(len(data['missingPages']), 2)
                self.assertTrue(all(n['pageRange'] is None for n in data['structure']))
                with self.assertRaises(HTTPException):
                    uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=data['previewId']))
        with pymupdf.open() as doc:
            doc.new_page()
            doc.set_toc([[1, 'A', 1]])
            data = self.preview(doc.tobytes())
        saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=data['previewId']))
        plan = documents.get_document(self.ctx, saved['docId'])['plan']
        with self.assertRaisesRegex(pdf_document.LocationError, '正文'):
            pdf_document.extract_sections(self.ctx.paths.docs / (saved['docId'] + '.pdf'), plan, plan['topics'][0])

    def test_internal_link_and_label_conflict(self):
        with pymupdf.open() as doc:
            for _ in range(3):
                doc.new_page()
            page = doc[0]
            page.insert_text((40, 50), 'Contents\nFunctions .... 1')
            page.insert_link({'kind': pymupdf.LINK_GOTO, 'from': page.search_for('Functions')[0], 'page': 2})
            data = self.preview(doc.tobytes())
            self.assertEqual(data['structure'][0]['rangeSource'], 'link')
            self.assertEqual(data['structure'][0]['pdfPage'], 3)
            doc.set_page_labels([{'startpage': 0, 'style': 'r'}, {'startpage': 1, 'style': 'D'}])
            data = self.preview(doc.tobytes())
            node = data['structure'][0]
            self.assertEqual((node['linkPages'], node['labelPages']), ([3], [2]))
            self.assertEqual(node['locationStatus'], 'conflict')
            self.assertIsNone(node['pdfPage'])
            with self.assertRaises(HTTPException):
                uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=data['previewId'],
                                    pageAnchor={'printed': 1, 'pdf': 2}))
            uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=data['previewId'], pages={node['id']: 2}))

    def test_margin_segments_survive_save_and_feed_agent_without_reparsing(self):
        with pymupdf.open() as doc:
            doc.new_page().insert_text((40, 50), 'Contents\nPreface .... iii\n1 Intro .... 1\n1.1 Start .... 2\n2 End .... 60')
            for label in ['iii', 'iv', 'v', 'vi', *range(1, 81)]:
                page = doc.new_page()
                page.insert_text((260, 812), str(label))
                page.insert_text((60, 255), '1 Intro\nLesson text.' if label == 1 else 'A paragraph.')
            result = self.preview(doc.tobytes())
        self.assertFalse(result['missingPages'])
        mapping = result['pageMapping']
        self.assertLessEqual(len(mapping['sampledPages']), 19)
        self.assertEqual([(s['style'], s['offset']) for s in mapping['segments']], [('roman', -1), ('decimal', 5)])
        preface, first, last = result['structure']
        self.assertTrue(result['topics'][0]['auxiliary'])
        self.assertEqual((preface['pdfPage'], first['pdfPage'], last['pdfPage']), (2, 6, 65))
        self.assertEqual(first['page'], 1)
        self.assertEqual(first['children'][0]['mappingIndex'], 1)
        with patch.object(pdf_document, 'parse_pdf_toc', side_effect=AssertionError('reparsed')):
            saved = uploads.confirm_pdf(self.ctx, pdf_import.PdfConfirmation(previewId=result['previewId'], selectedIds=[first['id']]))
            plan = documents.get_document(self.ctx, saved['docId'])['plan']
            self.assertEqual(plan['pdf']['pageMapping'], mapping)
            sections = pdf_document.extract_sections(self.ctx.paths.docs / (saved['docId'] + '.pdf'), plan, plan['topics'][0])
        meta = sections[0][0]
        self.assertEqual((meta['printedPage'], meta['rangeSource'], meta['endBeforeId']), (1, 'sampled_offset', last['id']))
        self.assertEqual(sections[1][0]['parentId'], first['id'])

    def test_insertions_restarts_and_sparse_margins_never_force_global_offset(self):
        for style in ('insert', 'restart', 'sparse'):
            with self.subTest(style=style), pymupdf.open() as doc:
                doc.new_page().insert_text((40, 50), 'Contents\n1 First .... 1\n2 Middle .... 11\n3 Last .... 30')
                for i in range(1, 41):
                    page = doc.new_page()
                    if style == 'sparse' and i not in (1, 2):
                        continue
                    if style == 'insert' and i == 12:
                        continue
                    label = i if i < 12 else i - (11 if style == 'restart' else 1)
                    page.insert_text((270, 810), str(label))
                result = self.preview(doc.tobytes())
                if style == 'insert':
                    self.assertEqual([n['pdfPage'] for n in result['structure']], [2, None, 32])
                    self.assertFalse(result['missingPages'][0]['canMap'])
                else:
                    self.assertTrue(all(n['pdfPage'] is None for n in result['structure']))
                    self.assertEqual(result['missingPages'][0]['canMap'], style == 'sparse')

    def test_printed_bookmark_crosscheck_is_column_aware_and_does_not_reparent(self):
        with pymupdf.open() as doc:
            for _ in range(6):
                doc.new_page()
            page = doc[0]
            page.insert_text((40, 45), 'Contents')
            page.insert_text((40, 80), 'Alpha .... 1')
            page.insert_text((40, 115), 'Beta .... 2')
            for title, target in [('Alpha', 2), ('Beta', 4)]:
                box = page.search_for(title)[0]
                page.insert_link({'kind': pymupdf.LINK_GOTO, 'from': box, 'page': target})
            page.insert_link({'kind': pymupdf.LINK_GOTO, 'from': pymupdf.Rect(320, 66, 365, 82), 'page': 5})
            doc.set_toc([[1, 'Contents', 1], [1, 'Alpha', 3], [2, 'Beta', 4]])
            result = self.preview(doc.tobytes())
        alpha = result['structure'][1]
        self.assertEqual(alpha['printedEvidence']['linkPages'], [3])
        self.assertEqual((alpha['printedPage'], alpha['pdfPage']), (1, 3))
        beta = alpha['children'][0]
        self.assertEqual((beta['page'], beta['pdfPage'], beta['locationStatus']), (4, None, 'conflict'))
        self.assertEqual(beta['parentId'], alpha['id'])
        self.assertFalse(result['missingPages'][0]['canMap'])

    def test_direct_pdf_upload_cannot_accidentally_call_text_conversion(self):
        with self.assertRaises(HTTPException) as refused:
            asyncio.run(uploads.upload_doc(self.ctx, self.request(b''), 'course.pdf'))
        self.assertEqual(refused.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
