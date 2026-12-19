"""Build study units and apply location edits to the existing directory tree."""
from __future__ import annotations

import hashlib
import re
from bisect import bisect_right
from itertools import groupby

from tools.pdf_toc import DirectoryError, is_navigation

from .pdf_ranges import index_ranges, next_heading, nodes_by_id, walk


def _required_pages(root, nodes):
    """Extraction reads a subtree and its exclusive next heading, nothing else."""
    for node in walk([root]):
        if not node.get('pdfPage') and node['rangeSource'] != 'inherited':
            yield node['id']
    boundary = next_heading(root, nodes)
    if boundary and not boundary.get('pdfPage'):
        yield boundary['id']


def _topics_for_level(structure, level, by_id):
    """A view contains stable references, never a second copy of the tree."""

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
    index_ranges(structure, toc['pageCount'])
    nodes = nodes_by_id(structure)
    max_level = max(n['level'] for n in nodes.values())
    if not 1 <= level <= max_level:
        raise DirectoryError('所选目录层级不存在。')
    directory = {k: toc[k] for k in ('structure', 'source', 'pageCount', 'pageLabels', 'pageNumbering')}
    if 'pageMapping' in toc:
        directory['pageMapping'] = toc['pageMapping']
    return dict(v=3, tier='toc', name=name, chars=0, notes=[], pdf=directory,
                level=level, maxLevel=max_level, topics=_topics_for_level(structure, level, nodes))


def level_views(plan):
    """Project all levels from one tree, reusing the current level's unfiltered topics."""
    structure = plan['pdf']['structure']
    nodes = nodes_by_id(structure)
    options = {str(level): plan['topics'] if level == plan['level'] else _topics_for_level(structure, level, nodes)
               for level in range(1, plan['maxLevel'] + 1)}
    return {'levelOptions': options, 'missingPages': _missing_pages(nodes.values())}


def missing_pages(plan):
    return _missing_pages(walk(plan['pdf']['structure']))


def _missing_pages(nodes):
    return [dict(id=n['id'], title=(n.get('code', '') + ' ' + n['title']).strip(), printed=n.get('printedPage'),
                 canMap=n['source'] == 'printed' and isinstance(n.get('printedPage'), int)
                        and n['locationStatus'] == 'missing', reason=n.get('locationDiagnostic'))
            for n in nodes if not n.get('pdfPage') and n['rangeSource'] != 'inherited']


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
    index_ranges(directory['structure'], directory['pageCount'])
    for key, page in previous.items():
        if nodes[key]['pdfPage'] != page:
            raise DirectoryError(f'「{nodes[key]["title"]}」页码超出范围或与目录顺序冲突。')


def adjust_locations(plan, offsets, overrides):
    """Apply explicit edits to a fresh copy of the cached index, never to PDF evidence."""
    if not offsets and not overrides:
        return
    directory = plan['pdf']
    nodes = nodes_by_id(directory['structure'])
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
    plan['topics'] = _topics_for_level(directory['structure'], plan['level'], nodes)


def apply_pages(plan, pages, level, selected_ids, page_anchor=None):
    if not 1 <= level <= plan['maxLevel']:
        raise DirectoryError('所选目录层级不存在。')
    structure = plan['pdf']['structure']
    nodes = nodes_by_id(structure)
    topics = plan['topics'] if level == plan['level'] else _topics_for_level(structure, level, nodes)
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
        # Only selected subtrees and their exclusive boundaries participate in this mapping.
        # A later appendix may legitimately restart the printed numbering.
        scope = {}
        for topic in topics:
            if topic['sourceNodeId'] not in selected:
                continue
            root = nodes[topic['sourceNodeId']]
            scope.update((n['id'], n) for n in walk([root]))
            boundary = next_heading(root, nodes)
            if boundary:
                scope[boundary['id']] = boundary
        for node in scope.values():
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
        topics = _topics_for_level(structure, level, nodes)
    topics = [t for t in topics if t['sourceNodeId'] in selected]
    missing = {i for t in topics for i in t['missingPageIds']}
    if missing:
        titles = '、'.join([n['title'] for k, n in nodes.items() if k in missing][:5])
        raise DirectoryError(f'所选单元或其边界缺少 PDF 实际页码：{titles}。')
    plan.update(level=level, topics=topics)
