"""Index the source hierarchy once. Resolve body text only for a selected unit."""
from __future__ import annotations

import hashlib
import re
import threading
import unicodedata
from bisect import bisect_right
from itertools import groupby
from collections import Counter
from pathlib import Path

import pymupdf

from tools.pdf_toc import DirectoryError, is_navigation, parse_pdf_toc

# MuPDF must not run concurrently in different threads in this process.
pdf_lock = threading.Lock()


def preview(path: Path, name: str, identity: str) -> dict:
    with pdf_lock:
        return parse_pdf_toc(path, name, identity=identity, legacy_view=False)


def walk(nodes):
    for node in nodes:
        yield node
        yield from walk(node['children'])


def _unresolved(node, status, reason):
    node.update(pdfPage=None, rangeSource=None, locationStatus=status, locationDiagnostic=reason)


def _resolve_start(node, page_count):
    """Resolve only from original evidence or a user correction, never a prior range."""
    node.pop('locationDiagnostic', None)
    if 'manualLocation' in node:
        page, source = node['manualLocation']['page'], node['manualLocation']['source']
    elif node.get('manualPage'):
        page, source = node['pdfPage'], node['rangeSource']
    elif node['source'] == 'bookmark':
        page, source = node.get('page'), 'bookmark'
        visible = node.get('printedEvidence', {})
        links = visible.get('linkPages', [])
        labels = visible.get('labelPages', [])
        if page and ((links and page not in links) or (len(labels) == 1 and labels != [page])):
            return _unresolved(node, 'conflict', '书签跳转与印刷目录定位冲突')
        if not page and len(links) == 1 and (not labels or links[0] in labels):
            page, source = links[0], 'link'
        if not page and node['children']:
            node.update(pdfPage=None, rangeSource='inherited', locationStatus='container')
            return
    else:
        node['printedPage'] = node['page']
        links, labels = node.get('linkPages', []), node.get('labelPages', [])
        mapped = node.get('mappedPage')
        if mapped and ((links and mapped not in links) or (labels and mapped not in labels)):
            return _unresolved(node, 'conflict', '抽样页码与目录链接或页码标签冲突')
        if len(links) > 1 or (links and len(labels) == 1 and links != labels):
            return _unresolved(node, 'conflict', '目录链接或页码标签指向不同页面')
        if links:
            page, source = links[0], 'link'
        elif len(labels) == 1:
            page, source = labels[0], 'page_label'
        elif mapped and not labels:
            page, source = mapped, 'sampled_offset'
        elif node.get('mappingAmbiguous'):
            return _unresolved(node, 'ambiguous', '存在重复或不连续的印刷页码，请确认实际起始页')
        elif node.get('rangeSource') in ('link', 'page_label') and 'labelPages' not in node:
            page, source = node['pdfPage'], node['rangeSource']  # older stored plans
        else:
            return _unresolved(node, 'ambiguous' if labels else 'missing',
                               '页码标签不唯一' if labels else '没有明确的 PDF 跳转')
    if not page:
        return _unresolved(node, 'missing', '没有明确的 PDF 跳转')
    if not node.get('contentsPage', 0) < page <= page_count:
        return _unresolved(node, 'invalid', '页码超出范围或指向目录')
    node.update(pdfPage=page, rangeSource=source, locationStatus='located')


def _prefix_lengths(values):
    """Length of a longest nondecreasing subsequence ending at each item."""
    tails = []
    for value in values:
        rank = bisect_right(tails, value)  # same-page headings are valid
        if rank == len(tails):
            tails.append(value)
        else:
            tails[rank] = value
        yield rank + 1


def _check_siblings(siblings, lower, upper):
    candidates = []
    for node in siblings:
        page = node['pdfPage']
        if page is not None:
            if lower <= page <= upper:
                candidates.append(node)
            else:
                _unresolved(node, 'outside_parent', '跳转超出上级目录范围')
    pages = [n['pdfPage'] for n in candidates]
    if any(a > b for a, b in zip(pages, pages[1:])):
        # Trust only positions shared by ALL longest ordered runs. A single
        # erroneous high target must not invalidate the rest of the book, and
        # two equally plausible orders must not be settled by a tie-break.
        left = list(_prefix_lengths(pages))
        right = list(_prefix_lengths(-p for p in reversed(pages)))[::-1]
        longest = max(left)
        ranks = [a if a + b - 1 == longest else 0 for a, b in zip(left, right)]
        counts = Counter(ranks)
        for node, rank in zip(candidates, ranks):
            if not rank or counts[rank] != 1:
                _unresolved(node, 'order_conflict', '跳转与同级目录顺序冲突')


def _index_ranges(structure, page_count):
    """Resolve evidence bottom-up, then constrain subtrees and close ranges top-down."""
    flat = list(walk(structure))
    for node in flat:
        _resolve_start(node, page_count)
    targets = [n for n in flat if n['rangeSource'] != 'inherited']
    if (page_count > 1 and len(targets) > 1 and all(n['pdfPage'] == 1 for n in targets)
            and len({tuple(n.get('target', {}).get('point', [])) for n in targets}) != len(targets)):
        for node in flat:
            if node['rangeSource'] not in ('inherited', 'manual', 'manual_offset'):
                _unresolved(node, 'ambiguous', '多个条目重复指向封面')
    printed = [n['printedPage'] for n in flat if isinstance(n.get('printedPage'), int)]
    if printed and max(printed) - min(printed) >= page_count and not any(n['pdfPage'] for n in flat):
        for node in flat:
            if node['locationStatus'] == 'missing':
                node['locationDiagnostic'] = '印刷页码跨度超过 PDF 总页数，请逐项确认'

    for node in reversed(flat):
        if node['rangeSource'] == 'inherited':
            node['pdfPage'] = node['children'][0]['pdfPage']

    def visit(siblings, parent, stop, lower, upper):
        _check_siblings(siblings, lower, upper)
        # Nearest known starts constrain descendants, but cannot substitute for
        # an unknown immediate boundary when constructing a usable range.
        floors = []
        for node in siblings:
            floors.append(lower)
            lower = node['pdfPage'] or lower
        for node, floor in reversed(list(zip(siblings, floors))):
            node['parentId'] = parent
            node['endBeforeId'] = stop['id'] if stop else None
            start = node['pdfPage']
            end = stop['pdfPage'] if stop else page_count
            if node['children']:
                visit(node['children'], node['id'], stop, start or floor, upper)
            if node['rangeSource'] == 'inherited':
                start = node['pdfPage'] = node['children'][0]['pdfPage']
            node['pageRange'] = {'from': start, 'to': end} if start and end else None
            node['rangeStatus'] = 'indexed' if start and end else 'needs_boundary' if start else 'needs_page'
            upper = start or upper
            stop = node
    visit(structure, None, None, 1, page_count)


def _required_pages(root, nodes):
    """Extraction reads a subtree and its exclusive next heading, nothing else."""
    for node in walk([root]):
        if not node.get('pdfPage') and node['rangeSource'] != 'inherited':
            yield node['id']
    boundary = nodes.get(root['endBeforeId'])
    while boundary and boundary['rangeSource'] == 'inherited':
        boundary = boundary['children'][0]
    if boundary and not boundary.get('pdfPage'):
        yield boundary['id']


def topics_for_level(structure, level):
    """A view contains stable references, never a second copy of the tree."""
    by_id = {n['id']: n for n in walk(structure)}

    def units(nodes, path, auxiliary=False):
        for node in nodes:
            navigation = auxiliary or is_navigation(node['title'])
            if node['level'] < level and node['children']:
                yield from units(node['children'], path + [node['title']], navigation)
                continue
            bounds = node['pageRange'] or {}
            summary = path + [f"原目录第 {node['level']} 级"]
            if navigation:
                summary.append('辅助目录')
            if node.get('printedPage') is not None and node.get('pdfPage'):
                summary.append(f"印刷 {node['printedPage']} → PDF {node['pdfPage']}")
            if node['children']:
                summary.append(f"{len(node['children'])} 个直接子项")
            required = list(_required_pages(node, by_id))
            if required:
                summary.append(f'{len(required)} 项待定位')
            elif node['endBeforeId']:
                summary.append('含交界页')
            yield dict(id='t_' + hashlib.sha256(node['id'].encode()).hexdigest()[:24],
                       title=(node.get('code', '') + '  ' + node['title']).strip(), summary=' · '.join(summary),
                       pageFrom=bounds.get('from'), pageTo=bounds.get('to'), sourceNodeId=node['id'],
                       auxiliary=navigation, missingPageIds=required)
    return list(units(structure, []))


def make_plan(toc: dict, name: str, level: int = 1) -> dict:
    structure = toc['structure']
    _index_ranges(structure, toc['pageCount'])
    max_level = max(n['level'] for n in walk(structure))
    if not 1 <= level <= max_level:
        raise DirectoryError('所选目录层级不存在。')
    directory = {k: toc[k] for k in ('structure', 'source', 'pageCount', 'pageLabels', 'pageNumbering')}
    if 'pageMapping' in toc:
        directory['pageMapping'] = toc['pageMapping']
    return dict(v=3, tier='toc', name=name, chars=0, notes=[], pdf=directory,
                level=level, maxLevel=max_level, topics=topics_for_level(structure, level))


def missing_pages(plan):
    return [dict(id=n['id'], title=(n.get('code', '') + ' ' + n['title']).strip(), printed=n.get('printedPage'),
                 canMap=n['source'] == 'printed' and isinstance(n.get('printedPage'), int)
                        and n['locationStatus'] == 'missing', reason=n.get('locationDiagnostic'))
            for n in walk(plan['pdf']['structure']) if not n.get('pdfPage') and n['rangeSource'] != 'inherited']


def offset_groups(directory):
    """Only shift consecutive decimal destinations in the same numbering run."""
    starts = sorted(rule['startpage'] for rule in directory['pageLabels'])

    def segment(n):
        label, page = str(n.get('printedPage')), n['pdfPage']
        if not page or not re.fullmatch(r'[1-9][0-9]{0,8}', label) or n['rangeSource'] == 'inherited':
            return None
        return (page - int(label), n.get('mappingIndex'), bisect_right(starts, page - 1))

    groups = {}
    for key, run in groupby(walk(directory['structure']), segment):
        if key is None:
            continue
        members = list(run)
        if members[0]['pdfPage'] < members[-1]['pdfPage']:
            groups[members[0]['id']] = [n['id'] for n in members]
    return groups


def _reindex(directory, nodes, corrections):
    # Containers follow the first child. Every independent location must survive.
    previous = {k: n['pdfPage'] for k, n in nodes.items() if n['pdfPage'] and n['rangeSource'] != 'inherited'}
    for key, correction in corrections.items():
        nodes[key]['manualLocation'] = correction
        previous[key] = correction['page']
    _index_ranges(directory['structure'], directory['pageCount'])
    for key, page in previous.items():
        if nodes[key]['pdfPage'] != page:
            raise DirectoryError(f'「{nodes[key]["title"]}」页码超出范围或与目录顺序冲突。')


def adjust_locations(plan, offsets, overrides):
    """Apply explicit edits to a fresh copy of the cached index, never to PDF evidence."""
    if not offsets and not overrides:
        return
    directory = plan['pdf']
    nodes = {n['id']: n for n in walk(directory['structure'])}
    groups = offset_groups(directory)
    corrections = {}
    for key, delta in offsets.items():
        if key not in groups:
            raise DirectoryError('所选页码区间不存在或编号不连续。')
        for uid in groups[key]:
            corrections[uid] = dict(page=nodes[uid]['pdfPage'] + delta, source='manual_offset', delta=delta)
    for uid, page in overrides.items():
        node = nodes.get(uid)
        if not node or not node['pdfPage'] or node['rangeSource'] == 'inherited':
            raise DirectoryError('只能调整已定位的独立条目，缺页请在选章后填写。')
        corrections[uid] = dict(page=page, source='manual')
    _reindex(directory, nodes, corrections)


def apply_pages(plan, pages, level, selected_ids, page_anchor=None):
    if not 1 <= level <= plan['maxLevel']:
        raise DirectoryError('所选目录层级不存在。')
    structure = plan['pdf']['structure']
    nodes = {n['id']: n for n in walk(structure)}
    topics = topics_for_level(structure, level)
    available = {t['sourceNodeId'] for t in topics}
    selected = available if selected_ids is None else set(selected_ids)
    if not selected or not selected <= available or (selected_ids is not None and len(selected) != len(selected_ids)):
        raise DirectoryError('请勾选当前层级的有效学习单元，不可重复选择。')
    required = {i for t in topics if t['sourceNodeId'] in selected for i in t['missingPageIds']}
    if not set(pages) <= required:
        raise DirectoryError('只能填写所选单元待定位的目录条目。')
    corrections = {}
    if page_anchor is not None:
        if plan['pdf'].get('source') != 'printed':
            raise DirectoryError('只有使用印刷目录的 PDF 可以使用印刷页码映射。')
        printed_anchor, pdf_anchor = page_anchor['printed'], page_anchor['pdf']
        if printed_anchor < 1 or not 1 <= pdf_anchor <= plan['pdf']['pageCount']:
            raise DirectoryError('页码映射超出范围。')
        for node in nodes.values():
            printed = node.get('printedPage')
            if not isinstance(printed, int) or node['id'] in pages:
                continue
            inferred = pdf_anchor + printed - printed_anchor
            if node.get('pdfPage') and node['pdfPage'] != inferred:
                raise DirectoryError(f'「{node["title"]}」的页码映射与 PDF 内置跳转冲突。')
            if node['id'] in required and node['locationStatus'] == 'missing':
                corrections[node['id']] = dict(page=inferred, source='manual_offset')
    corrections.update({key: dict(page=page, source='manual') for key, page in pages.items()})
    if corrections:
        _reindex(plan['pdf'], nodes, corrections)
        topics = topics_for_level(structure, level)
    topics = [t for t in topics if t['sourceNodeId'] in selected]
    missing = {i for t in topics for i in t['missingPageIds']}
    if missing:
        titles = '、'.join([n['title'] for k, n in nodes.items() if k in missing][:5])
        raise DirectoryError(f'所选单元或其边界缺少 PDF 实际页码：{titles}。')
    plan.update(level=level, topics=topics)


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


def extract_sections(path: Path, plan: dict, topic: dict) -> list[tuple[dict, str]]:
    """Expose separately addressable sections to the agent, reading each page once."""
    directory = plan['pdf']
    nodes = {n['id']: n for n in walk(directory['structure'])}
    if plan['v'] == 2:
        _index_ranges(directory['structure'], directory['pageCount'])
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
    with pdf_lock, pymupdf.open(path) as doc:
        if len(doc) != directory['pageCount'] or not 1 <= bounds['from'] <= bounds['to'] <= len(doc):
            raise LocationError('PDF 与已保存目录的页码范围不符。')
        pages, headings, starts = {}, {}, {}
        boundary = nodes.get(root['endBeforeId'])
        while boundary and boundary['rangeSource'] == 'inherited':
            boundary = boundary['children'][0]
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
        chunks = ['# ' + node['title'].replace('\n', ' ')]
        has_body = False
        for page in range(start, end + 1):
            lines = pages[page]
            first = headings[node['id']] if page == start else None
            last = headings[stop['id']] if stop and page == end else None
            if first is not None and last is not None and last < first:
                first = last = None
            content = '\n'.join(lines[first:last]).strip()
            if not content:
                continue
            if any(any(c.isalpha() for c in line) and _key(line) != _key(node['title'])
                   for line in lines[first:last]):
                has_body = True
            content = re.sub(r'(?m)^(?=#{1,6}(?:\s|$)|<!--\s*cognirogue-page:)', r'\\', content)
            chunks.extend([f'<!-- cognirogue-page: {page} -->', content])
        meta['hasBody'] = has_body
        result.append((meta, '\n\n'.join(chunks) + '\n'))
    if not any(meta['hasBody'] for meta, _ in result):
        raise LocationError('所选范围未提取到可用正文，请检查 PDF 是否需要 OCR。')
    return result
