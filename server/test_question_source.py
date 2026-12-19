import json
import subprocess
from unittest.mock import patch

from fastapi import HTTPException

from server import banks
from server.test_support import RuntimeTestCase


class QuestionSourceTests(RuntimeTestCase):
    bank_id = "my-notes"
    topic_id = "t_" + "a" * 24
    qid = "q_example"
    section_id = "sec_" + "a" * 16
    other_id = "sec_" + "b" * 16
    question = {"stem": "示例题？", "options": ["正确", "错误"], "answer": 0}
    report = {"pageCount": 8, "imagePages": [3], "unreadablePages": [4], "blankPages": [5]}

    def setUp(self) -> None:
        super().setUp()
        root = self.ctx.paths.store
        self.memory = root / "memory" / self.bank_id
        self.sections = root / "sections" / self.bank_id
        for directory in (self.memory, self.sections, self.ctx.paths.docs, self.ctx.paths.banks):
            directory.mkdir(parents=True)
        self.bank = self.ctx.paths.banks / f"{self.bank_id}.md"
        self.bank.write_text(f"# 题库\n## 基础 <!-- topic: {self.topic_id} -->\n### 示例题？\n"
                             f"^ {self.qid}\nA) 正确\nB) 错误\n= A\n", encoding="utf-8")
        self.current = self.enterContext(patch.object(subprocess, "run"))
        self.current.return_value.stdout = json.dumps({"question": self.question})
        self.write_memory()

    def write_document(self, kind="pdf", **extra) -> None:
        row = {"docId": self.bank_id, "name": f"C:\\local\\原文.{kind}", "kind": kind, **extra}
        (self.ctx.paths.docs / f"{self.bank_id}.json").write_text(json.dumps(row), encoding="utf-8")

    def write_memory(self, *, legacy=False, refs=None, sections=None, page_from=2, page_to=2) -> None:
        question = {**self.question, "sectionIds": [self.section_id] if refs is None else refs}
        knowledge = {"concept": {"questions": {self.qid: question}}}
        if sections is None:
            sections = [{"id": self.section_id, "title": "小节", "pageFrom": page_from, "pageTo": page_to}]
        data = {"topicId": self.topic_id, "v": 6 if legacy else 7}
        entries = {"": {"knowledge": knowledge, "sections": sections}} if legacy else {
            ".questions": {"knowledge": knowledge}, ".source": {"sections": sections},
        }
        for suffix, entry in entries.items():
            (self.memory / f"{self.topic_id}{suffix}.json").write_text(json.dumps({**data, **entry}), encoding="utf-8")

    def write_section(self, content, section_id=None) -> None:
        (self.sections / f"{section_id or self.section_id}.md").write_text(content, encoding="utf-8")

    def source(self, qid=None, topic_id=None):
        return banks.get_question_source(self.ctx, self.bank_id, topic_id or self.topic_id, qid or self.qid)["source"]

    def full_section(self, section_id):
        return banks.get_question_source(self.ctx, self.bank_id, self.topic_id, self.qid, section=section_id)["section"]

    def test_pdf_excerpt_pages_only_include_body_that_is_shown(self) -> None:
        self.write_document(pdfExtraction=self.report)
        self.write_memory(page_to=7)
        self.write_section("# 小节\n继承页码的正文\n<!-- cognirogue-page: 3 -->\n# 扫描页书签\n"
                           "<!-- cognirogue-page: 4 -->\n不应展示的正文\n<!-- cognirogue-page: 5 -->\n"
                           "<!-- cognirogue-page: 6 -->\n后续正文\n"
                           "<!-- cognirogue-page: 7 -->\n# 仅标题")
        source = self.source()
        self.assertEqual(source, {"documentName": "原文.pdf", "sections": [{
            "id": self.section_id, "title": "小节", "pages": [2, 6], "excerpt": "继承页码的正文\n\n…\n\n后续正文",
        }]})
        query = json.loads(self.current.call_args.kwargs["input"])
        self.assertEqual((query["action"], query["topic"], query["qid"]),
                         ("find-question", self.topic_id, self.qid))

    def test_normal_pdf_truncates_excerpt_without_claiming_later_pages(self) -> None:
        self.write_document()
        self.write_memory(page_to=3)
        self.write_section("<!-- cognirogue-page: 2 -->\n" + "正文" * 500 + "\n<!-- cognirogue-page: 3 -->\n后续")
        section = self.source()["sections"][0]
        self.assertEqual(section["pages"], [2])
        self.assertEqual(len(section["excerpt"]), 640)
        self.assertTrue(section["excerpt"].endswith("…"))

    def test_markdown_and_legacy_memory_do_not_display_page_numbers(self) -> None:
        self.write_document("md")
        for suffix in ("questions", "source"):
            (self.memory / f"{self.topic_id}.{suffix}.json").unlink()
        self.write_memory(legacy=True)
        self.write_section("<!-- cognirogue-page: 8 -->\n## 基础\n有效的 Markdown 正文")
        self.assertEqual(self.source()["sections"], [{
            "id": self.section_id, "title": "小节", "excerpt": "## 基础\n有效的 Markdown 正文", "pages": [],
        }])
        self.write_memory(sections=[])
        self.assertIsNone(self.source())  # New index must take priority over legacy.

    def test_missing_unreadable_or_out_of_scope_evidence_is_not_guessed(self) -> None:
        self.write_document(pdfExtraction=self.report)
        self.assertIsNone(self.source())
        self.write_section("<!-- cognirogue-page: 3 -->\n# 扫描页书签")
        self.assertIsNone(self.source())
        self.write_section("同一文档不同主题的正文", self.other_id)
        self.write_memory(refs=[self.other_id, "../outside", None])
        self.assertIsNone(self.source())
        self.assertIsNone(self.source(qid="q_old"))
        self.assertIsNone(self.source(topic_id="../other"))
        with self.assertRaises(HTTPException) as invalid:
            banks.get_question_source(self.ctx, "../other", self.topic_id, self.qid)
        self.assertEqual(invalid.exception.status_code, 400)

    def test_full_pdf_section_reaches_tail_without_including_skipped_pages(self) -> None:
        self.write_document(pdfExtraction=self.report)
        self.write_memory(page_to=6)
        self.write_section("# 小节\n" + "正文" * 500 + "\n<!-- cognirogue-page: 3 -->\n扫描页噪声\n"
                           "<!-- cognirogue-page: 4 -->\n不可读页噪声\n<!-- cognirogue-page: 5 -->\n"
                           "<!-- cognirogue-page: 6 -->\n结尾正文")
        old = self.source()["sections"][0]
        self.assertNotIn("结尾正文", old["excerpt"])
        section = self.full_section(self.section_id)
        self.assertEqual(section, {"id": self.section_id, "title": "小节", "pages": [2, 6],
                                   "text": "# 小节\n" + "正文" * 500 + "\n\n…\n\n结尾正文"})

    def test_source_lists_all_cited_sections_without_allowing_uncited_sections(self) -> None:
        self.write_document("md")
        refs = [f"sec_{n:016x}" for n in range(1, 7)]
        self.write_memory(refs=refs, sections=[{"id": sec, "title": sec} for sec in [*refs, self.other_id]])
        for sec in [*refs, self.other_id]:
            self.write_section("## 标题\n" + "内容" * 330 + "\n最后一行", sec)
        self.assertEqual([row["id"] for row in self.source()["sections"]], refs)
        self.assertEqual(self.full_section(refs[-1])["text"], "## 标题\n" + "内容" * 330 + "\n最后一行")
        self.current.reset_mock()
        self.assertIsNone(self.full_section(self.other_id))
        self.assertIsNone(self.full_section("../outside.md"))
        self.current.assert_not_called()

    def test_catalog_only_or_edited_questions_cannot_show_stale_evidence(self) -> None:
        self.write_document()
        self.write_section("可读正文")
        self.current.return_value.stdout = '{"question":null}'
        self.assertIsNone(self.source())
        self.current.return_value.stdout = json.dumps({"question": {**self.question, "answer": 1}})
        self.assertIsNone(self.source())
        self.bank.unlink()
        self.current.reset_mock()
        self.assertIsNone(self.source())
        self.current.assert_not_called()
