"""Compare printed numbered subtrees with captured previews and saved plans."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import sys
import unicodedata

from score import key, matches, read

HERE = Path(__file__).resolve().parent


def load_answers():
    base = HERE / 'answers.json'
    fixture = read(HERE / 'sections.json')
    if hashlib.sha256(base.read_bytes()).hexdigest() != fixture['baseSha256']:
        raise ValueError('Chapter fixture changed; recheck section parents and offsets')
    return read(base), fixture['books']


def verify_source(path, gold):
    """Verify the frozen locations against page text, not the product or PDF outlines."""
    import pymupdf
    with pymupdf.open(path) as doc:
        pages = {}

        def text(page):
            if page not in pages:
                pages[page] = key(doc[page - 1].get_text(sort=True))
            return pages[page]

        for row in gold['sections']:
            heading = row['code'] + row.get('textLayer', row.get('bodyTitle', row['title']))
            if key(heading) not in text(row['pdf']):
                raise ValueError((path, row))
        for row in gold.get('other', []):
            if key(row['title']) not in text(row['pdf']):
                raise ValueError((path, row))
        for row in gold.get('boundaries', []):
            if not text(row['excludeFrom']).startswith(key(row['heading'])):
                raise ValueError((path, row))


def title_key(title):
    # Currency and mathematical symbols are not ordinary punctuation.
    title = title.translate(str.maketrans({'∗': '*', '∼': '~', '−': '-'}))
    return ''.join(c for c in unicodedata.normalize('NFKD', title).casefold()
                   if c.isalnum() or c == '*' or unicodedata.category(c) in ('Sc', 'Sm'))


def section_matches(node, row):
    # A bookmark may omit the number; an explicit number must agree.
    title = node['title'].strip()
    code = row['code']
    if node.get('code') and node['code'] != code:
        return False
    titles = {title_key(row['title']), title_key(row.get('bodyTitle', row['title']))}
    if title_key(title) in titles:  # e.g. the literal title '0.618 法'
        return True
    prefix = re.match(r'^(\d+(?:\.\d+)+)', title)
    if prefix:
        if prefix[1] != code:
            return False
        title = title[prefix.end():]
    return title_key(title) in titles


def evaluate(book, gold, roots):
    # Traverse the actual tree. A title found under the wrong parent is not a hit.
    chapters = book['chapters']
    parents = defaultdict(list)
    for row in gold['sections']:
        parents[row['code'].rsplit('.', 1)[0]].append(row)
    results, extra = {}, []
    all_nodes = []

    def collect(nodes):
        for node in nodes:
            all_nodes.append(node)
            collect(node['children'])

    collect(roots)

    def visit(parent, code, ancestor_errors):
        children = parent['children']
        used = set()
        last = -1
        for row in parents[code]:
            choices = [i for i, n in enumerate(children) if i not in used and section_matches(n, row)]
            if not choices:
                same_page = [n['title'] for n in children if n.get('pdfPage') == row['pdf']]
                if same_page:
                    results[row['code']] = dict(errors=['title_or_missing'], candidates=same_page)
                continue
            i = min(choices, key=lambda j: (children[j].get('pdfPage') != row['pdf'], j < last, j))
            used.add(i)
            node = children[i]
            errors = list(ancestor_errors)
            if i < last:
                errors.append('order')
            else:
                last = i
            if node['level'] != book['level'] + row['code'].count('.'):
                errors.append('level')
            if node.get('parentId') != parent.get('id'):
                errors.append('parentId')
            if node.get('pdfPage') != row['pdf']:
                errors.append('page')
            results[row['code']] = dict(errors=errors, actual=node['title'], page=node.get('pdfPage'))
            visit(node, row['code'], ['ancestor'] if errors else [])
        for i, node in enumerate(children):
            if i not in used:
                duplicate = any(section_matches(node, r) for r in parents[code])
                extra.append(dict(parent=code, title=node['title'], duplicate=duplicate))

    units = ([(None, n) for n in roots] if book['level'] == 1 else
             [(p, n) for p in roots for n in p['children']])
    used = set()
    last = -1
    for number, chapter in enumerate(chapters, 1):
        for i, (part, node) in enumerate(units):
            if i in used or not matches(node['title'], chapter, number):
                continue
            used.add(i)
            valid = i > last and node['level'] == book['level'] and node.get('pdfPage') == chapter['pdf']
            if part:
                expected = book['parts'][chapter['part'] - 1]
                valid &= (key(re.sub(r'^[IVX]+\s+', '', part['title'])) == key(expected['title'])
                          and part.get('pdfPage') == expected['pdf'] and part['level'] == 1
                          and node.get('parentId') == part.get('id'))
            last = max(i, last)
            visit(node, str(number), [] if valid else ['chapter'])
            break
    for row in gold['sections']:
        parent = row['code'].rsplit('.', 1)[0]
        if row['code'] not in results and '.' in parent and results[parent]['errors']:
            results[row['code']] = dict(errors=['ancestor'])
        if row['code'] not in results:
            elsewhere = any(section_matches(n, row) and n.get('pdfPage') == row['pdf'] for n in all_nodes)
            results[row['code']] = dict(errors=['outside_path' if elsewhere else 'missing'])
    errors = Counter(e for result in results.values() for e in result['errors'])
    return dict(hits=sum(not r['errors'] for r in results.values()), total=len(results), errors=errors,
                duplicates=sum(x['duplicate'] for x in extra), extra=extra, checks=results)


def check_end(sections, stop):
    # Inspect actual extracted chunks. A range that includes a shared page is not proof of leakage.
    chunks = [(int(page), text.strip()) for _, s in sections for page, text in re.findall(
        r'^<!-- cognirogue-page: (\d+) -->\s*(.*?)(?=^<!-- cognirogue-page: |\Z)', s, re.M | re.S)]
    if not any(page < stop and text for page, text in chunks):
        return 'empty'
    leaked = [text for page, text in chunks if page >= stop and text]
    if not leaked:
        return 'clean'
    if all(re.fullmatch(r'Chapter\s+\d+|Appendix\s+[A-Z]', text) for text in leaked):
        return 'label'
    return 'content'


def check_boundaries(path, book, gold, plan):
    from server.pdf_document import extract_sections
    checks = {}
    for row in gold.get('boundaries', []):
        idx = row['chapter']
        chapter = book['chapters'][idx - 1]
        topics = [t for t in plan['topics'] if matches(t['title'], chapter, idx)] if plan else []
        if len(topics) != 1:
            checks[idx] = 'unavailable'
            continue
        sections = extract_sections(path, plan, topics[0])
        checks[idx] = check_end(sections, row['excludeFrom'])
    return checks


def main(folder, verify=False):
    base, books = load_answers()
    paths = read(folder / 'paths.json')
    plans = {Path(p['name']).stem: p for p in map(read, (folder / 'plans').glob('*.json'))}
    report = {}
    for name, gold in books.items():
        path, book = Path(paths[name]), base[name]
        with path.open('rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() != book['sha256']:
                raise ValueError(f'Wrong PDF: {name}')
        if verify:
            verify_source(path, gold)
        preview = read(folder / (name + '.json'))
        saved = plans.get(name)
        auto = evaluate(book, gold, preview.get('structure', []))
        final = evaluate(book, gold, saved['pdf']['structure'] if saved else [])
        ends = check_boundaries(path, book, gold, saved)
        report[name] = dict(auto=auto, final=final, boundaries=ends, error=preview.get('detail'))
        print(name, auto['hits'], final['hits'], '/', final['total'], dict(final['errors']),
              'extra', len(final['extra']), 'duplicate', final['duplicates'], dict(Counter(ends.values())))
    for mode in ('auto', 'final'):
        results = [r[mode] for r in report.values()]
        print(mode, sum(r['hits'] for r in results), '/', sum(r['total'] for r in results),
              'books', sum(r['hits'] == r['total'] and not r['duplicates'] for r in results), '/', len(results))
    (folder / 'section-scores.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    sys.path.insert(0, str(HERE.parents[1]))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--verify-source', action='store_true')
    args = parser.parse_args()
    main(args.folder, args.verify_source)
