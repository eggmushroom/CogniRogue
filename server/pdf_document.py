"""Read a PDF directory once and extract body text only for a selected unit."""
from __future__ import annotations

import re
import threading
import unicodedata
from pathlib import Path

import pymupdf

from tools.pdf_toc import parse_pdf_toc

from .pdf_ranges import index_ranges, next_heading, nodes_by_id, walk

# MuPDF must not run concurrently in different threads in this process.
pdf_lock = threading.Lock()


def preview(path: Path, name: str, identity: str) -> dict:
    with pdf_lock:
        return parse_pdf_toc(path, name, identity=identity, legacy_view=False)


class LocationError(ValueError):
    pass


def _key(text):
    return ''.join(c for c in unicodedata.normalize('NFKD', text).casefold() if c.isalnum())


def _heading(page, textpage, lines, node):
    """Only refine the page range when the destination is unambiguous."""
    key = _key(node['title'])
    hits = [i for i, line in enumerate(lines) if line.strip() == node['title'].strip()]
    if not hits:
        hits = [i for i, line in enumerate(lines) if key and _key(line) == key]
    if not hits and key:
        # Bookmarks often omit the printed section number (e.g. 1.2 Running Python).
        prefix = r'^\s*(?:§\s*)?\d+(?:[.．]\d+)*[.．、]?\s+'
        hits = [i for i, line in enumerate(lines) if _key(re.sub(prefix, '', line)) == key]
    if len(hits) == 1:
        return hits[0]
    target = node.get('target', {})
    if hits and 'manualLocation' not in node and target.get('kind') == pymupdf.LINK_GOTO and target.get('point'):
        boxes = sorted(page.search_for(node['title'], textpage=textpage), key=lambda r: (r.y0, r.x0))
        if len(boxes) == len(hits):
            y = target['point'][1]
            matches = [i for i, box in zip(hits, boxes) if box.y0 <= y <= box.y1]
            if len(matches) == 1:
                return matches[0]
    return None


def _check_text(page, text, chinese):
    invalid = re.findall(r'[\ufffd\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]', text)
    if len(invalid) > max(3, len(text) // 100):
        raise LocationError(f'PDF 第 {page.number + 1} 页正文编码异常，请检查字体映射或使用 OCR。')
    # A Unicode bookmark says nothing about the body fonts. Old subset fonts
    # without a CMap can yield mostly Latin-1 symbols instead of Chinese text.
    if chinese and not re.search(r'[\u4e00-\u9fff]', text):
        unusual = len(re.findall(r'[\u00a1-\u02ff]', text))
        if unusual > max(8, len(text.split()) // 3) and any(
                f[0] and not f[5] and page.parent.xref_get_key(f[0], 'ToUnicode')[0] == 'null'
                for f in page.get_fonts()):
            raise LocationError(f'PDF 第 {page.number + 1} 页中文正文编码映射异常，请检查字体或使用 OCR。')


def _read_pages(path, page_count, bounds, unit, boundary):
    """Read each physical page once and locate all headings while the PDF is open."""
    with pdf_lock, pymupdf.open(path) as doc:
        if len(doc) != page_count or not 1 <= bounds['from'] <= bounds['to'] <= len(doc):
            raise LocationError('PDF 与已保存目录的页码范围不符。')
        pages, headings, starts = {}, {}, {}
        for entry in unit + ([boundary] if boundary else []):
            starts.setdefault(entry['pdfPage'], []).append(entry)
        chinese = any(re.search(r'[\u4e00-\u9fff]', n['title']) for n in unit)
        for number in range(bounds['from'], bounds['to'] + 1):
            page = doc[number - 1]
            textpage = page.get_textpage(flags=pymupdf.TEXTFLAGS_TEXT)
            text = page.get_text('text', sort=True, textpage=textpage)
            _check_text(page, text, chinese)
            pages[number] = text.splitlines()
            for entry in starts.get(number, []):
                headings[entry['id']] = _heading(page, textpage, pages[number], entry)
    return pages, headings


def _section_body(node, stop, start, end, pages, headings):
    """Slice shared pages at heading lines; ambiguous boundaries keep the whole page."""
    title_key = _key(node['title'])
    chunks = ['# ' + node['title'].replace('\n', ' ')]
    has_body = False
    for page in range(start, end + 1):
        lines = pages[page]
        first = headings[node['id']] if page == start else None
        last = headings[stop['id']] if stop and page == end else None
        if first is not None and last is not None and last < first:
            first = last = None
        section = lines[first:last]
        content = '\n'.join(section).strip()
        if not content:
            continue
        if not has_body and any(
            any(c.isalpha() for c in line) and _key(line) != title_key for line in section
        ):
            has_body = True
        content = re.sub(r'(?m)^(?=#{1,6}(?:\s|$)|<!--\s*cognirogue-page:)', r'\\', content)
        chunks.extend([f'<!-- cognirogue-page: {page} -->', content])
    return has_body, '\n\n'.join(chunks) + '\n'


def extract_sections(path: Path, plan: dict, topic: dict) -> list[tuple[dict, str]]:
    """Expose separately addressable sections to the agent, reading each page once."""
    directory = plan['pdf']
    nodes = nodes_by_id(directory['structure'])
    if plan['v'] == 2:
        index_ranges(directory['structure'], directory['pageCount'])
    root = nodes[topic.get('sourceNodeId') or topic['nodes'][0]['id']]
    ancestors = []
    parent = root
    while parent.get('parentId'):
        parent = nodes[parent['parentId']]
        ancestors.append(parent['title'])
    unit = list(walk([root]))
    bounds = root.get('pageRange')
    if not bounds or any(not n.get('pageRange') for n in unit):
        raise LocationError(f'「{root["title"]}」缺少 PDF 定位页。')
    boundary = next_heading(root, nodes)
    pages, headings = _read_pages(path, directory['pageCount'], bounds, unit, boundary)

    result = []
    for i, node in enumerate(unit):
        # The index covers descendants; each evidence file contains only its
        # own introduction, up to the next entry, to avoid duplicating chapters.
        stop = unit[i + 1] if i + 1 < len(unit) else boundary
        start = node.get('pdfPage')
        end = stop.get('pdfPage') if stop else bounds['to']
        if not start or not end or not bounds['from'] <= start <= end <= bounds['to']:
            raise LocationError(f'「{node["title"]}」与父级页码范围不符。')
        meta = dict(id=node['id'], title=node['title'], pageFrom=start, pageTo=end,
                    directoryRange=node['pageRange'], printedPage=node.get('printedPage'),
                    rangeSource=node['rangeSource'], endBeforeId=node.get('endBeforeId'))
        if i:
            meta['parentId'] = node['parentId']
        else:
            meta['directoryPath'] = list(reversed(ancestors))
        meta['hasBody'], text = _section_body(node, stop, start, end, pages, headings)
        result.append((meta, text))
    if not any(meta['hasBody'] for meta, _ in result):
        raise LocationError('所选范围未提取到可用正文，请检查 PDF 是否需要 OCR。')
    return result
