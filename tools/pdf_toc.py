"""Read the navigation of a PDF without converting its body to Markdown."""
from __future__ import annotations

from collections import Counter
import hashlib
import re
import unicodedata
from pathlib import Path
from typing import BinaryIO

import pymupdf

from tools.pdf_pagination import page_mapping


class PdfTocError(ValueError):
    """The input cannot be opened as a readable PDF."""


class DirectoryError(PdfTocError):
    """The PDF is readable, but its directory cannot be used reliably."""


_CONTENTS = re.compile(r'(?:table of )?contents|目\s*录', re.I)
_PAGE = re.compile(r'(?:\s*([.·…．。](?:\s*[.·…．。])+|…)|\s{2,})\s*(\d{1,5}|[ivxlcdmIVXLCDM]+)$')
_CODE = re.compile(r'([A-Z])\s{2,}(\S.*)')
_CN = r'[零〇一二三四五六七八九十百千两\d]+'
_PART = re.compile(rf'^(?:(?:part|book|volume)\s+(?:\d+|[ivxlcdm]+|one|two|three)\b|'
                   rf'(?:first|second|third|fourth|fifth|\d+(?:st|nd|rd|th)) book\b|第\s*{_CN}\s*[篇部卷])', re.I)
_CHAPTER = re.compile(rf'^(?:chapter\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)\b|第\s*{_CN}\s*章)', re.I)
_SECTION = re.compile(rf'^第\s*{_CN}\s*节')
_NUMBER = re.compile(r'^(\d+(?:[.．]\d+)*)(?:[.．、:：)）](?!\d)\s*|\s+|(?=[A-Za-z\u4e00-\u9fff]))(?=\S)')
_FRONT = re.compile(r'(?:table of )?contents|preface|foreword|acknowledgements?|acknowledgments?|copyright|about (?:openstax|this book)|dedication|目\s*录|前言|序言|致谢', re.I)
_BACK = re.compile(r'index|references|bibliography|glossary|blank page|thank you[!.]?|索引|参考文献|后记|结束语', re.I)
_EXERCISES = re.compile(r'(?:practice )?(?:problems|exercises)|(?:review|critical thinking|personal application) questions|section quiz|short answer|习题|练习题?|思考题', re.I)
_ANSWERS = re.compile(r'answer key|(?:answers|solutions)(?: to .*?(?:problems|exercises|questions))?|(?:习题|练习)?(?:参考)?答案', re.I)
_NOTES = re.compile(r'chapter (?:outline|review)|key terms|(?:section )?summary|further (?:reading|research)|本章小结|小结', re.I)


_BROKEN = re.compile(r'[\ud800-\udfff\ufffd\x00-\x08\x0b\x0c\x0e-\x1f]')


def _decode_titles(doc, rows):
    """Keep MuPDF's BOM/PDFDocEncoding decoding; inspect unmarked non-ASCII strings as a group."""
    raw = {}
    pdf = pymupdf._as_pdf_document(doc)
    for i, (_, title, _, dest) in enumerate(rows):
        if (title.isascii() and not _BROKEN.search(title)) or not dest.get('xref'):
            continue
        obj = pymupdf.mupdf.pdf_load_object(pdf, dest['xref'])
        value = pymupdf.mupdf.pdf_dict_gets(obj, 'Title')
        if not pymupdf.mupdf.pdf_is_string(value):
            raise DirectoryError(f'第 {i + 1} 个 PDF 书签的标题不是有效字符串。')
        data, length = pymupdf.mupdf.pdf_to_string(value)
        if not data:
            continue
        b = data.encode('utf-8', 'surrogateescape')
        # The binding truncates at NUL. Never reinterpret UTF-16 as an 8-bit string.
        if b.startswith((b'\xfe\xff', b'\xff\xfe', b'\xef\xbb\xbf')) or len(b) != length:
            continue
        if not b.isascii():
            raw[i] = b
    if not raw:
        return
    # A single short byte pair can be valid in many alphabets. Only override
    # PDFDocEncoding with consistent evidence across the original strings.
    for codec in ('utf-8', 'gb2312', 'gbk'):
        try:
            decoded = {i: b.decode(codec) for i, b in raw.items()}
        except UnicodeDecodeError:
            continue
        han = sum(len(re.findall(r'[\u4e00-\u9fff]', s)) for s in decoded.values())
        if (codec == 'utf-8' or han >= 4) and all(
                s.encode(codec) == raw[i] and not _BROKEN.search(s) for i, s in decoded.items()):
            for i, text in decoded.items():
                rows[i][1] = text
                rows[i][3]['titleEncoding'] = codec
            return
    if any(_BROKEN.search(rows[i][1]) for i in raw):
        raise DirectoryError('PDF 书签编码异常，无法可靠解码。请重新导出 Unicode 书签。')


def _decode_label(value: str) -> str:
    # Some PDF producers encode page-label prefixes as UTF-16 hex strings.
    match = re.fullmatch(r'<((?:feff|fffe)(?:[0-9a-f]{4})*)>(.*)', value, re.I)
    if not match:
        return value
    try:
        return bytes.fromhex(match[1]).decode('utf-16') + match[2]
    except UnicodeError as exc:
        raise DirectoryError('PDF 页码标签编码异常。') from exc


def _outline_entries(doc: pymupdf.Document) -> list[dict]:
    # Non-clickable grouping bookmarks still own their descendants.
    entries = []
    rows = doc.get_toc(simple=False)
    _decode_titles(doc, rows)
    for level, title, page, dest in rows:
        if _BROKEN.search(title) or _BROKEN.search(dest.get('nameddest') or ''):
            raise DirectoryError(f'第 {len(entries) + 1} 个 PDF 书签编码异常，无法可靠解析。')
        if not title.strip() or level < 1 or level > (entries[-1]['level'] if entries else 0) + 1:
            raise DirectoryError(f'第 {len(entries) + 1} 个 PDF 书签缺少标题或层级不连续。')
        target = {key: dest[key] for key in ('nameddest', 'xref', 'kind', 'titleEncoding') if key in dest}
        if 'to' in dest and isinstance(dest['to'], pymupdf.Point):
            target['point'] = list(dest['to'])
        entries.append(dict(title=title, level=level, page=page if page > 0 else None,
                            source='bookmark', target=target))
    return entries


def _number(title: str) -> tuple[str, ...]:
    match = _NUMBER.match(title)
    if match:
        return tuple(match[1].replace('．', '.').split('.'))
    match = re.match(r'^(?:chapter\s+(\d+)\b|第\s*(\d+)\s*章)', title, re.I)
    return (match[1] or match[2],) if match else ()


def _resolve_links(page, rows):
    """Use only unambiguous internal links on the same visual row as the title."""
    links = [link for link in page.get_links() if link.get('kind') in (pymupdf.LINK_GOTO, pymupdf.LINK_NAMED)
             and link.get('page', -1) >= 0]
    if not links:
        return
    for row in rows:
        hits = page.search_for(row.get('rawTitle', row['title']))
        if len(hits) != 1:
            continue
        y = (hits[0].y0 + hits[0].y1) / 2
        matches = [link for link in links if link['from'].y0 <= y <= link['from'].y1]
        # A horizontal band alone also contains links from adjacent columns.
        direct = [link for link in matches if link['from'].intersects(hits[0])]
        if direct:
            matches = direct
        if matches:
            row['linkPages'] = sorted({link['page'] + 1 for link in matches})
            if len(row['linkPages']) == 1:
                link = matches[0]
                row['target'] = {'kind': link['kind']}
                if isinstance(link.get('to'), pymupdf.Point):
                    row['target']['point'] = list(link['to'])


def _crosscheck_contents(doc, entries, labels):
    """Enrich an outline only from explicitly bookmarked contents pages.

    The outline owns the hierarchy. A visible row may confirm a title/label or
    contradict a destination, but is never promoted to a second tree.
    """
    starts = {e['page'] for e in entries if e['page'] and _CONTENTS.fullmatch(e['title'].strip())}
    if len(starts) != 1:
        return
    start = starts.pop()
    stop = min((e['page'] for e in entries if e['page'] and e['page'] > start), default=len(doc) + 1)

    def key(title):
        return ''.join(unicodedata.normalize('NFKC', title).casefold().split())

    counts = Counter(key(e['title']) for e in entries)
    rows = []
    for number in range(start, min(stop, start + 20, len(doc) + 1)):
        page = doc[number - 1]
        lines = [line.strip() for line in page.get_text('text', sort=True).splitlines() if line.strip()]
        if number == start and not any(_CONTENTS.fullmatch(line) for line in lines):
            return
        before = len(rows)
        for i, line in enumerate(lines):
            match = _PAGE.search(line)
            if not match or _BROKEN.search(line):
                continue
            title = ' '.join(line[:match.start()].split())
            if i and _CHAPTER.fullmatch(lines[i - 1]):
                title = lines[i - 1] + ' ' + title
            if _CONTENTS.fullmatch(title) or counts[key(title)] != 1:
                continue
            label = int(match[2]) if match[2].isdigit() else match[2]
            rows.append(dict(title=title, printedPage=label, contentsPage=number))
        if len(rows) == before:
            break
        _resolve_links(page, rows[before:])
    visible = Counter(key(row['title']) for row in rows)
    unique = {key(r['title']): r for r in rows if visible[key(r['title'])] == 1}
    for entry in entries:
        row = unique.get(key(entry['title']))
        if row:
            entry['printedEvidence'] = row
            entry['printedPage'] = row['printedPage']
            if labels:
                row['labelPages'] = [i + 1 for i in doc.get_page_numbers(str(row['printedPage']))]


def _printed_entries(doc: pymupdf.Document, scan_pages: int = 20) -> list[dict]:
    """Read only the initial contents run; printed page labels are not PDF offsets."""
    entries: list[dict] = []
    started = letter_table = in_part = in_chapter = False
    active: list[tuple[str, ...]] = []
    for index in range(min(len(doc), scan_pages)):
        page = doc[index]
        # Page streams use per-font CMaps, not the bookmark string encoding.
        fonts = page.get_fonts()
        text = page.get_text('text', sort=True)
        if _BROKEN.search(text):
            raise DirectoryError(f'PDF 第 {index + 1} 页文字编码异常，无法可靠读取目录。')
        if not started and any(enc.startswith('Identity-') for _, _, _, _, _, enc, *_ in fonts):
            # Corrupt character maps can scatter one line across unrelated scripts.
            for line in text.splitlines():
                blocks = {ord(c) >> 8 for c in line if c.isalpha() and 0x400 <= ord(c) < 0x1100}
                if len(blocks) >= 6:
                    raise DirectoryError(f'PDF 第 {index + 1} 页字体编码映射异常，无法可靠读取目录。')
        lines = text.splitlines()
        before = len(entries)
        pending = None
        header = False
        for i, raw in enumerate(lines):
            line = raw.strip()
            if _CONTENTS.fullmatch(line):
                started = header = True
                continue
            if not started or not line:
                continue
            if re.fullmatch(r'CH\.?\s+TOPICS?', line, re.I):
                letter_table = True
                continue
            if line.isdigit():
                continue
            if letter_table:
                code = _CODE.fullmatch(line)
                if code:
                    if entries and ('code' not in entries[-1] or ord(code[1]) != ord(entries[-1]['code']) + 1):
                        raise DirectoryError(f'目录第 {index + 1} 页的条目「{line}」编号不连续。')
                    entries.append(dict(title=code[2], code=code[1], level=1, page=None, source='printed', contentsPage=index + 1))
                elif (len(entries) > before and 'code' in entries[-1] and raw[0].isspace()
                      and i + 1 < len(lines) and _CODE.fullmatch(lines[i + 1].strip())):
                    entries[-1]['title'] += ' ' + line
                elif header or len(entries) > before:
                    raise DirectoryError(f'目录第 {index + 1} 页无法识别条目「{line}」。')
                continue
            match = _PAGE.search(line)
            if not match:
                # Unrecognised text between two rows must not silently disappear.
                # Prose after the last row can be the start of the body.
                if entries and line == entries[0]['title']:
                    _resolve_links(page, entries[before:])
                    return entries  # First heading repeated without a page number starts the body.
                if header or len(entries) > before:
                    if (_CHAPTER.match(line) or _PART.match(line) or _SECTION.match(line)
                            or _number(line) or re.search(r'[.·…．。]{2,}', line)):
                        raise DirectoryError(f'目录第 {index + 1} 页无法识别页码：「{line}」。')
                    pending = pending or line
                continue
            title = ' '.join(line[:match.start()].split())
            if _CONTENTS.fullmatch(title):
                continue
            if pending or not title or title.isdigit() or (match[2].isdigit() and int(match[2]) < 1):
                raise DirectoryError(f'目录第 {index + 1} 页无法识别条目「{pending or line}」。')
            number = _number(title)
            appendix = re.match(r'^([A-Z](?:[.]\d+)+)\s+', title)
            if appendix:
                number = tuple(appendix[1].split('.'))
            elif re.match(r'^[A-Z]\s+', title) and any(
                    re.match(r'^' + title[0] + r'[.]\d+', following.strip()) for following in lines[i + 1:i + 3]):
                number = (title[0],)
            if _PART.match(title):
                in_part, in_chapter = True, False
                active.clear()
                level = 1
            elif not number and _role(title) in ('appendix', 'back_matter', 'front_matter'):
                in_part = in_chapter = False
                active.clear()
                level = 1
            else:
                level = 1 + int(in_part)
                # Only join exact prefixes on the current path. A missing 1.2
                # must not make 1.2.1 a child of the previous section 1.1.
                if active == [()] and len(number) == 2:
                    active[0] = number[:1]
                while active and (len(number) < 2 or active[-1] != number[:-1]):
                    active.pop()
                if _CHAPTER.match(title) or len(number) == 1:
                    in_chapter = True
                if in_chapter and _SECTION.match(title):
                    level += 1
                elif number:
                    level += len(active)
                    active.append(number)
                elif _CHAPTER.match(title):
                    # Roman/Chinese chapter without an Arabic code. Learn its
                    # prefix from the first following decimal section only.
                    active.append(())
                else:
                    in_chapter = False
            if len(number) > 1 and not active[:-1]:
                raise DirectoryError(f'目录条目「{title}」缺少对应的上级编号。')
            label = int(match[2]) if match[2].isdigit() else match[2]
            entry = dict(title=title, level=level, page=label, source='printed', contentsPage=index + 1)
            # Tight typesetting can join a multi-level section number to the first word.
            if len(number) > 1:
                spaced = re.sub(r'^(\d+(?:[.．]\d+)+)(?=[A-Za-z])', r'\1 ', title)
                if spaced != title:
                    entry.update(rawTitle=title, title=spaced)
            entries.append(entry)
        if len(entries) > before:
            _resolve_links(page, entries[before:])
        if entries and len(entries) == before:
            break
    return entries


def is_navigation(title: str) -> bool:
    """Only a selection default; never drop, move or rename a source node."""
    return _role(title.strip()) in ('front_matter', 'back_matter')


def _role(title: str) -> str | None:
    label = _NUMBER.sub('', title).strip()
    if re.match(r'^(?:appendix\b|附录)', label, re.I):
        return 'appendix'
    for pattern, role in ((_FRONT, 'front_matter'), (_BACK, 'back_matter'),
                          (_EXERCISES, 'exercises'), (_ANSWERS, 'answers'), (_NOTES, 'review')):
        if pattern.fullmatch(label):
            return role
    if re.fullmatch(r'what (?:\w+ )*(?:to (?:take|study|learn) )?next\?', label, re.I):
        return 'further_study'
    return None


def _build_structure(entries: list[dict]) -> list[dict]:
    """Build a tree that mirrors source levels without semantic reclassification."""
    roots: list[dict] = []
    stack: list[dict] = []
    for entry in entries:
        node = {**entry, 'children': []}
        while stack and stack[-1]['level'] >= entry['level']:
            stack.pop()
        (stack[-1]['children'] if stack else roots).append(node)
        stack.append(node)
    return roots


def _group_numbered(siblings: list[dict], parent: str = "") -> list[dict]:
    """Repair flattened 1 → 1.1 → 1.1.1 runs only in the learning view."""
    groups: list[dict] = []
    stack: list[tuple[tuple[str, ...], dict]] = []
    for item in siblings:
        node = {**item, 'title': item['title'].strip(), 'children': list(item['children'])}
        number = _number(item['title'])
        while stack and (len(number) < 2 or stack[-1][0] != number[:-1]):
            stack.pop()
        if len(number) > 1 and not stack:
            prefix = _number(parent)
            if not parent or (prefix and prefix != number[:-1]):
                raise DirectoryError(f'目录条目「{node["title"]}」与上级编号不对应，无法确定层级。')
        (stack[-1][1]['children'] if stack else groups).append(node)
        if number:
            stack.append((number, node))
    return groups


def _chapter_tree(structure: list[dict], document_titles: set[str]) -> tuple[list[dict], list[dict]]:
    """Keep the original order and distinguish labelled chapters from fallback units."""
    def key(value: str) -> str:
        return ''.join(c for c in value.casefold() if c.isalnum())

    titles = {key(t) for t in document_titles if key(t)}
    chapters: list[dict] = []
    supplemental: list[dict] = []

    def extra(node: dict, role: str, *, subtree: bool = True) -> None:
        supplemental.append({**{k: v for k, v in node.items() if k != 'children'}, 'role': role})
        if subtree:
            for child in node['children']:
                extra(child, role)

    def collect_topics(nodes: list[dict], topics: list[dict], depth: int, parent: str) -> None:
        children = _group_numbered(nodes, parent)
        numbered = any(len(_number(n['title'])) > 1 for n in children)
        for child in children:
            title = child['title']
            role = _role(title)
            if numbered and re.fullmatch(r'Introduction(?: to .+)?', title, re.I):
                role = 'overview'
            if role:
                extra(child, role)
                continue
            topics.append(dict(id=child['id'], title=title, page=child['page'], level=depth))
            collect_topics(child['children'], topics, depth + 1, title)

    def visit(nodes: list[dict], parents: list[str]) -> None:
        nodes = _group_numbered(nodes)
        explicit = any(_CHAPTER.match(n['title']) for n in nodes)
        numbered = any(len(_number(n['title'])) == 1 for n in nodes)
        grouped = any(_PART.match(n['title']) and n['children'] for n in nodes)
        nested = any(n['children'] and not _role(n['title']) for n in nodes)
        for node in nodes:
            title, children = node['title'], node['children']
            book_title = (not parents and (node['page'] or 0) <= 3 and key(title) in titles
                          and not _number(title) and not _CHAPTER.match(title))
            role = _role(title)
            if role:
                extra(node, role)
            elif children and (book_title or any(_CHAPTER.match(c['title']) for c in children)):
                extra(node, 'book_title' if book_title else 'other_navigation', subtree=False)
                visit(children, parents + [title])
            elif book_title:
                extra(node, 'book_title')
            elif not (_CHAPTER.match(title) or _PART.match(title)) and (explicit or ((numbered or grouped) and len(_number(title)) != 1)):
                extra(node, 'other_navigation')
            else:
                if _CHAPTER.match(title):
                    kind = 'chapter'
                elif parents and re.search(r'\bsection\b', title, re.I):
                    kind = 'section'
                elif 'code' in node or len(_number(title)) > 1 or (not nested and not numbered):
                    kind = 'topic'
                else:
                    kind = 'unit'
                topics: list[dict] = []
                collect_topics(children, topics, 1, title)
                unit = dict(id=node['id'], title=title, page=node['page'], kind=kind, parents=parents, topics=topics)
                if 'code' in node:
                    unit['code'] = node['code']
                chapters.append(unit)

    visit(structure, [])
    return chapters, supplemental


def _open_pdf(source: str | Path | bytes | bytearray | BinaryIO) -> pymupdf.Document:
    try:
        if isinstance(source, (bytes, bytearray)):
            return pymupdf.open(stream=bytes(source), filetype="pdf")
        if hasattr(source, "read"):
            return pymupdf.open(stream=source.read(), filetype="pdf")
        return pymupdf.open(source)
    except Exception as exc:
        message = f"无法读取 PDF：{exc}"
    # PyMuPDF's traceback holds the file stream. Release it before Windows cleanup.
    raise PdfTocError(message)


def parse_pdf_toc(source: str | Path | bytes | bytearray | BinaryIO, filename: str = "", *, identity: str = "", legacy_view: bool = True) -> dict:
    """Return structured navigation entries; never extracts or stores full document text."""
    doc = _open_pdf(source)
    try:
        if not doc.is_pdf:
            raise PdfTocError("无法读取 PDF")
        if doc.needs_pass:
            raise PdfTocError("PDF 受密码保护")
        entries = _outline_entries(doc)
        document_titles = {str(doc.metadata.get("title") or ""), Path(filename).stem}
        if isinstance(source, (str, Path)) and not filename:
            document_titles.add(Path(source).stem)
        source_name = "bookmark"
        if not entries:
            entries = _printed_entries(doc)
            if not entries:
                raise DirectoryError('PDF 无可用书签，前 20 页也未找到可解析的印刷目录。')
            source_name = "printed"
        # Uploads pass a fingerprint computed during transfer. Other callers can
        # derive a namespace without reading every page (or re-reading the file).
        content_id = identity or hashlib.sha256(repr((doc.xref_get_key(-1, 'ID'), entries)).encode()).hexdigest()
        for i, entry in enumerate(entries):
            entry['id'] = 'sec_' + hashlib.sha256(f'pdf:{content_id}:{i}'.encode()).hexdigest()[:16]
        labels = doc.get_page_labels()
        for rule in labels:
            if rule.get('prefix'):
                rule['prefix'] = _decode_label(rule['prefix'])
        if any(_BROKEN.search(label.get('prefix', '')) for label in labels):
            raise DirectoryError('PDF 页码标签编码异常。')
        # Preserve independent evidence. Only the range index chooses a physical
        # start; a bookmark destination is not a verified body heading.
        for entry in entries:
            page = entry['page']
            if source_name == 'bookmark':
                if page and labels and page <= len(doc):
                    entry['pageLabel'] = _decode_label(doc[page - 1].get_label() or '') or None
                    entry['printedPage'] = entry['pageLabel']
            else:
                entry['printedPage'] = page
                if labels and page:
                    entry['labelPages'] = [i + 1 for i in doc.get_page_numbers(str(page))]
        mapping = None
        if source_name == 'printed':
            mapping = page_mapping(doc, entries)
        else:
            _crosscheck_contents(doc, entries, labels)
        structure = _build_structure(entries)
        result = {
            "pageCount": len(doc),
            "pageLabels": labels,
            "source": source_name,
            # Printed contents often use book page labels, while bookmarks address
            # physical PDF pages. Keep that distinction explicit for callers.
            "pageNumbering": "pdf" if source_name == "bookmark" else "printed",
            "structure": structure,
        }
        if mapping and mapping['sampledPages']:
            result['pageMapping'] = mapping
        # Only legacy standalone consumers request the old editorial classification.
        if legacy_view:
            chapters, supplemental = _chapter_tree(structure, document_titles)
            result.update(chapters=chapters, supplemental=supplemental, navigation=entries)
        return result
    except UnicodeError as exc:
        raise DirectoryError('PDF 目录编码异常，无法可靠解码。') from exc
    finally:
        doc.close()
