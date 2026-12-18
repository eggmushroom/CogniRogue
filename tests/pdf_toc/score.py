"""Score the frozen main-chapter answers against UI previews and saved plans."""
import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def key(title):
    return ''.join(c for c in unicodedata.normalize('NFKD', title).casefold() if c.isalnum())


def matches(title, expected, ordinal):
    if key(title) == key(expected['title']):
        return True
    # Only accept the correct ordinal, not an arbitrary numeric prefix.
    if ordinal <= 99:
        digits = '零一二三四五六七八九'
        tens, ones = divmod(ordinal, 10)
        cn = (digits[tens] if tens > 1 else '') + ('十' if tens else '') + (digits[ones] if ones else '')
        title = re.sub(rf'^第(?:{cn}|{ordinal})章\s*', '', title)
    stripped = re.sub(rf'^(?:Chapter\s+)?{ordinal}(?:[.:\s]+|(?=[^\d.]))', '', title, flags=re.I)
    return key(stripped) == key(expected['title'])


def evaluate(book, roots):
    units = []
    for root in roots:
        if book['level'] == 1:
            units.append((None, root))
        else:
            units.extend((root, child) for child in root['children'])
    used = set()
    results = []
    pos = -1
    for i, expected in enumerate(book['chapters'], 1):
        candidates = [(j, parent, n) for j, (parent, n) in enumerate(units)
                      if j > pos and matches(n['title'], expected, i)
                      and (not expected.get('code') or expected['code'] == n.get('code'))]
        entry = dict(expected=expected, ok=False)
        if candidates:
            j, parent, node = candidates[0]
            pos = j
            used.add(j)
            structure = node['level'] == book['level']
            located = node.get('pdfPage') == expected['pdf']
            if parent:
                part = book['parts'][expected['part']-1]
                title = re.sub(r'^[IVX]+\s+', '', parent['title'])
                structure &= key(title) == key(part['title']) and parent['level'] == 1
                located &= parent.get('pdfPage') == part['pdf']
            entry.update(title=node['title'], page=node.get('pdfPage'), structure=structure, ok=structure and located)
        results.append(entry)
    return results, [n['title'] for j, (_, n) in enumerate(units) if j not in used]


def main(folder):
    answers = read(Path(__file__).with_name('answers.json'))
    paths = read(folder/'paths.json')
    plans = {Path(p['name']).stem: p for p in map(read, (folder/'plans').glob('*.json'))}
    report = {}
    for name, book in answers.items():
        with open(paths[name], 'rb') as f:
            assert hashlib.file_digest(f, 'sha256').hexdigest() == book['sha256'], name
        preview = read(folder/(name+'.json'))
        saved = plans.get(name)
        if book['expected'] == 'reject':
            assert not saved or not preview.get('detail')
            report[name] = dict(rejected=bool(preview.get('detail') and not saved), error=preview.get('detail'))
            continue
        auto, _ = evaluate(book, preview.get('structure', []))
        final, extra = evaluate(book, saved['pdf']['structure'] if saved else [])
        report[name] = dict(total=len(auto), structure=sum(bool(x.get('structure')) for x in auto),
                            auto=sum(x['ok'] for x in auto), final=sum(x['ok'] for x in final),
                            saved=bool(saved), error=preview.get('detail'), unmatched=extra, checks=final)
    (folder/'scores.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    scored = [r for r in report.values() if 'total' in r]
    for mode in ('structure', 'auto', 'final'):
        print(mode, sum(r[mode] == r['total'] for r in scored), '/', len(scored), sum(r[mode] for r in scored), '/', sum(r['total'] for r in scored))
    print('reject',sum(bool(r.get('rejected')) for r in report.values()))
    for name, r in report.items():
        print(name,r.get('auto'),r.get('final'),r.get('total'),r.get('error') or '',str(r.get('unmatched',''))[:130],str([(x['expected']['title'], x.get('page')) for x in r.get('checks',[]) if not x['ok']])[:100])


if __name__ == '__main__':
    main(Path(sys.argv[1]))
