"""Compare the entire visible TOC with the raw outline, independently of destinations."""
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from pathlib import Path

PREFIX = re.compile(r'^(?:(?:appendix\s+)?[a-z](?:\.\d+)*(?=\s)|第[零〇一二三四五六七八九十百0-9]+[章篇节部]|(?:chapter\s+)?§?\s*\d+(?:\.\d+)*[.:、]?(?=\s|[\u3400-\u9fff]))\s*', re.I)


def title(text):
    value = ' '.join(unicodedata.normalize('NFKC', text).casefold().split())
    return re.sub(r'—|---', '-', value.translate(str.maketrans('’−∗∼', "'-*~")))


def compact(text):
    return ''.join(title(text).split())


def key(text):
    value = title(text)
    return ''.join((PREFIX.sub('', value) or value).split())


def flatten(nodes, parent=None):
    for n in nodes:
        yield dict(id=n['id'], parent=parent, level=n['level'], label=(n.get('code', '')+' '+n['title']).strip(),
                   page=n.get('pdfPage'), printed=n.get('printedPage'), source=n.get('rangeSource'),
                   status=n.get('locationStatus'), bounds=n.get('pageRange'))
        yield from flatten(n['children'], n['id'])


def align(expected, actual):
    # Preserve occurrence order for repetitions. Never use the answer page to choose a match.
    a = [key(row['label']) for row in expected]
    # A bookmark may start with an English article or a decimal in the title.
    # Prefer the full text to stripping a second prefix in such cases.
    titles = set(a)
    b = [compact(row['label']) if compact(row['label']) in titles else key(row['label']) for row in actual]
    matched = {}
    for i, j, length in SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks():
        matched.update((i+k, j+k) for k in range(length))
    free = defaultdict(list)
    for j in set(range(len(b))) - set(matched.values()):
        free[b[j]].append(j)
    counts = Counter(a[i] for i in range(len(a)) if i not in matched)
    for i, label in enumerate(a):
        if i not in matched and counts[label] == len(free[label]) == 1:
            matched[i] = free[label][0]
    # Bounded one-to-one substitutions retain title errors (e.g. a missing math symbol).
    used = set(matched.values())
    anchors = [(-1, -1), *sorted(matched.items()), (len(a), len(b))]
    for (i, j), (end, stop) in zip(anchors, anchors[1:]):
        if end-i != stop-j:
            continue
        for k in range(1, end-i):
            if j+k not in used and SequenceMatcher(None, a[i+k], b[j+k]).ratio() >= .5:
                matched[i+k] = j+k
                used.add(j+k)
    return matched


def evaluate(expected, roots):
    actual = list(flatten(roots))
    matched = align(expected, actual)
    used = set(matched.values())
    stack, rows = [], []
    high = -1
    for i, e in enumerate(expected):
        while stack and expected[stack[-1]]['level'] >= e['level']:
            stack.pop()
        parent = stack[-1] if stack else None
        stack.append(i)
        issues = []
        n = None
        if i not in matched:
            issues.append('missing')
        else:
            j = matched[i]
            n = actual[j]
            if j < high:
                issues.append('order')
            high = max(j, high)
            if n['level'] != e['level']:
                issues.append('level')
            parent_id = actual[matched[parent]]['id'] if parent in matched else None
            if (parent is not None and parent not in matched) or n['parent'] != parent_id:
                issues.append('parent')
            if key(e['label']) == compact(n['label']):
                pass  # bookmark omits only the section code
            elif key(n['label']) != key(e['label']):
                issues.append('title')
            elif title(n['label']) != title(e['label']):
                # A missing number in the bookmark is common. Two different numbers are not equivalent.
                x, y = (PREFIX.match(title(s)) for s in (n['label'], e['label']))
                if x and y and re.sub(r'chapter|appendix|\s', '', x[0]) != re.sub(r'chapter|appendix|\s', '', y[0]):
                    issues.append('number')
            if n['page'] is None:
                issues.append('manual')
            elif n['page'] != e['location']['pdfPage']:
                issues.append('page')
        rows.append(dict(expected=e, parent=parent, actual=n, issues=issues, literal=bool(n and n['label']==e['label'])))
    return dict(rows=rows, extra=[n for j,n in enumerate(actual) if j not in used])


def main(folder):
    books = json.loads(Path(__file__).with_name('locations.json').read_text())['books']
    reports, total = {}, Counter()
    for name, book in books.items():
        result = json.loads((folder/(name+'.json')).read_text())
        report = reports[name] = evaluate(book['entries'], result.get('structure', []))
        rows = report['rows']
        counts = Counter(issue for r in rows for issue in r['issues'])
        counts.update(hierarchy=sum(not set(r['issues']) & {'missing', 'level', 'parent', 'order'} for r in rows),
                      located=sum(bool(r['actual']) and r['actual']['page'] == r['expected']['location']['pdfPage'] for r in rows),
                      entries=len(rows), extra=len(report['extra']), literal=sum(r['literal'] for r in rows),
                      structural=sum(not set(r['issues'])-{'page','manual'} for r in rows),
                      correct=sum(not r['issues'] for r in rows))
        total.update(counts)
        print(name, dict(counts))
    print('TOTAL', dict(total))
    (folder/'tree-score.json').write_text(json.dumps(dict(total=total,books=reports),ensure_ascii=False,indent=2))


if __name__ == '__main__':
    main(Path(sys.argv[1]))
