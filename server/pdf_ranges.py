"""Resolve physical page ranges from directory evidence and manual corrections."""
from __future__ import annotations

from bisect import bisect_right
from collections import Counter


def walk(nodes):
    for node in nodes:
        yield node
        yield from walk(node['children'])


def nodes_by_id(structure):
    return {node['id']: node for node in walk(structure)}


def next_heading(root, nodes):
    """A container ends the unit at its first independently located descendant."""
    boundary = nodes.get(root['endBeforeId'])
    while boundary and boundary['rangeSource'] == 'inherited':
        boundary = boundary['children'][0]
    return boundary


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


def index_ranges(structure, page_count):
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
