"""Build location evidence from the source PDFs, never the product parser."""
import argparse
from collections import Counter, defaultdict
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import re

import pymupdf as pdf

from score import key, read

HERE = Path(__file__).resolve().parent


def digest(path):
    with Path(path).open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def rect_values(rect):
    return [round(x, 2) for x in rect]


def blocks(page):
    return [(b[4].strip(), pdf.Rect(*b[:4])) for b in page.get_text(
        'blocks', flags=pdf.TEXTFLAGS_BLOCKS & ~pdf.TEXT_PRESERVE_IMAGES, sort=True
    ) if b[4].strip()]


def visual_lines(page):
    lines = []
    for block in page.get_text('dict', flags=pdf.TEXTFLAGS_DICT & ~pdf.TEXT_PRESERVE_IMAGES)['blocks']:
        for line in block['lines']:
            tag = ''.join(span['text'] for span in line['spans']).strip()
            if tag:
                lines.append((tag, pdf.Rect(line['bbox'])))
    return sorted(lines, key=lambda item: (round(item[1].y0, 1), item[1].x0))


def heading_variants(label, known=None):
    variants = {key(label): 6}
    code = re.match(r'^([A-Z]|\d+)((?:\.\d+)+)\s+', label)
    chapter = re.match(r'^CHAPTER\s+(\d+)\s+', label, re.I)
    if code and known:
        for field in ('bodyTitle', 'textLayer'):
            if known.get(field):
                variants[key(code[0] + known[field])] = 6
    if re.match(r'^[IVX]+ ', label):
        variants[key('Part ' + label)] = 6
    if re.match(r'^[A-Z] ', label):
        variants[key(label[2:] + ' ' + label[0])] = 6
        variants[key('Appendix ' + label)] = 6
    if chapter:
        variants[key(chapter[1] + label[chapter.end():])] = 6
    elif re.match(r'^\d+[. ]\s*\D', label) and not code:
        variants[key('Chapter ' + label)] = 6
    if not code and known:
        for field in ('bodyTitle', 'title'):
            if known.get(field):
                variants.setdefault(key(known[field]), 4)
    return {k: v for k, v in variants.items() if k}


def heading_matches(items, variants):
    """Look for whole heading lines, including labels split across blocks."""
    for i, (text, rect) in enumerate(items):
        combined, bounds = text, pdf.Rect(rect)
        for j in range(i, min(len(items), i + 3)):
            if j > i:
                following, next_rect = items[j]
                if next_rect.y0 - bounds.y1 > 76:
                    break
                combined += '\n' + following
                bounds |= next_rect
            strength = variants.get(key(combined))
            if strength:
                yield strength, combined, pdf.Rect(bounds)
                break  # Don't extend a complete title into adjacent symbols.


def source_links(page):
    # A source link may cover the title, the page number, or both. Use the
    # visible text at its position to match the row, not just the link index.
    textpage = page.get_textpage(flags=pdf.TEXTFLAGS_TEXT)
    out = []
    for link in page.get_links():
        if link.get('page', -1) < 0:
            continue
        r = link['from']
        clip = pdf.Rect(0, r.y0 - 3, page.rect.width, r.y1 + 3)
        if page.rect.width > 560 and r.x0 > page.rect.width / 2 and r.width < 180:
            # In a two-column directory, also try the column containing this link.
            clips = [clip, pdf.Rect(page.rect.width / 2 - 30, clip.y0, clip.x1, clip.y1)]
        else:
            clips = [clip]
        text = key(page.get_textbox(r + (-2, -2, 2, 2), textpage=textpage))
        out.append((link, text, [key(page.get_textbox(c, textpage=textpage)) for c in clips]))
    return out


def matching_link(links, row):
    wanted = key(row['label'])
    printed = key(row['printed'] or '')
    if row.get('sourceRect'):
        r = pdf.Rect(row['sourceRect'])
        links = [(l, t, c) for l, t, c in links if r.intersects(l['from'])]
    direct = [link for link, text, _ in links if wanted and wanted == text]
    hits = direct or [link for link, _, lines in links if wanted and printed and
                      any(wanted + printed in line for line in lines)]
    return hits[0] if hits and len({l['page'] for l in hits}) == 1 else None


def known_rows(book, sections):
    result = defaultdict(list)
    for r in book.get('chapters', []) + book.get('parts', []) + sections.get('other', []):
        result[key(r['title']), str(r.get('printed'))].append(r)
    for r in sections.get('sections', []):
        result[key(r['code'] + r['title']), str(r['printed'])].append(r)
    return result


def frozen_row(row, known):
    label = row['label']
    title = re.sub(r'^(?:CHAPTER\s+\d+\s+|第\s*[0-9一二三四五六七八九十百]+\s*章\s*|(?:\d+|[A-Z]|[IVX]+)[. ]\s*(?=\D))', '', label, flags=re.I)
    for t in (label, title):
        found = known.get((key(t), str(row['printed'])), [])
        if len(found) == 1:
            return found[0]
    if row['printed'] is None and re.match(r'^[A-T] ', label):
        found = known.get((key(title), label[0] + '.1'), [])
        if len(found) == 1:
            return found[0]
    return None


def location(status, page, method, rect=None, heading=None):
    target = dict(status=status, pdfPage=page, method=method)
    if rect is not None:
        target.update(rect=rect_values(rect), heading=heading)
    return target


def link_anchor(page, link, items):
    """Verify named destinations from these scans against nearby text blocks.

    Their destination y is a PDF bottom-origin coordinate; the fitted text
    starts a few points after that anchor. Do not apply this to arbitrary PDFs.
    """
    y = page.rect.height - link['to'].y
    near = [(t, r) for t, r in items if -20 <= r.y0 - y <= 22 and r.height <= 40]
    return min(near, key=lambda item: abs(item[1].y0 - y), default=None)


def source_image_rows(doc, name, pages, get_blocks):
    offsets = {'sas': 6, 'series': 8, 'rstat': 6}
    if name not in offsets:
        return []
    rows = []
    for p in pages:
        page = doc[p - 1]
        for link in sorted(page.get_links(), key=lambda l: l['from'].y0):
            r = link['from']
            pdf_page = link.get('page', -1) + 1
            clip = pdf.Rect(0, r.y0 - 2, page.rect.width, r.y1 + 2)
            text = page.get_textbox(clip, textpage=None)
            footer = text.split()
            # Printed folio is on the same source line, after the title.
            printed = footer[-1] if footer and footer[-1].isdigit() else None
            row = dict(toc=p, sourceRect=rect_values(clip), printed=printed)
            row['location'] = {'status': 'unresolved'}
            if printed and int(printed) + offsets[name] > len(doc):
                row['location'] = {'status': 'missing_body'}
            elif pdf_page > max(pages) and 'to' in link:
                hit = link_anchor(doc[pdf_page - 1], link, get_blocks(pdf_page))
                if hit and (not printed or pdf_page == int(printed) + offsets[name]):
                    # Preserve the actual glyphs in the generated evidence image,
                    # not the corrupted text layer. The original link is evidence.
                    row['location'] = location('source_anchor', pdf_page, 'printed-source-link', hit[1])
                    row['location']['anchorY'] = round(doc[pdf_page - 1].rect.height - link['to'].y, 2)
            rows.append(row)
    return rows


def locate_book(doc, name, printed, base, sections):
    @lru_cache(maxsize=None)
    def get_blocks(number):
        return blocks(doc[number - 1])

    @lru_cache(maxsize=128)
    def get_lines(number):
        return visual_lines(doc[number - 1])

    @lru_cache(maxsize=None)
    def get_links(number):
        return source_links(doc[number - 1])

    result = {'status': printed['status'], 'pages': printed['pages'], 'entries': []}
    if printed.get('navigation') == 'source_anchor' or printed['status'] == 'image_only':
        rows = source_image_rows(doc, name, printed['pages'], get_blocks)
        if printed.get('navigation') == 'source_anchor':
            # Match the actual row, not just its folio: several sections can
            # start on one page. The manually read label stays authoritative.
            for original, link in zip(printed['entries'], rows, strict=True):
                if any(original[k] != link[k] for k in ('toc', 'sourceRect', 'printed')):
                    raise ValueError(f"{name}: source link mismatch for {original['label']}")
                result['entries'].append(dict(original, location=link['location']))
        else:
            result['entries'] = rows
        return result
    anchors = known_rows(base, sections)
    offset = {r['pdf'] - r['printed'] for r in base.get('chapters', [])
              if r.get('pdf') and isinstance(r.get('printed'), int)}
    toc_end = max(printed['pages'], default=0)
    weber_sections = defaultdict(list)
    if name == 'weber-algebra-volume-i':
        offset = set()
        for number in range(toc_end + 1, len(doc) + 1):
            items = get_blocks(number)
            for i, (text, rect) in enumerate(items):
                match = re.fullmatch(r'§\.?\s*(\d+)\.?', text.splitlines()[0])
                if not match:
                    continue
                if '\n' not in text and i + 1 < len(items) and items[i + 1][1].y0 - rect.y1 <= 32:
                    nxt, bounds = items[i + 1]
                    text, rect = text + '\n' + nxt, rect | bounds
                weber_sections[match[1]].append((6, number, text, rect))
    for row in printed.get('entries', []):
        # A visual audit of a partial copy distinguishes a confirmed page
        # from an explicitly absent one. Never extrapolate beyond that copy.
        if 'visualTarget' in row:
            page = row['visualTarget']
            target = (location('page_only', page, 'visual-folio') if page is not None
                      else {'status': 'missing_body'})
            result['entries'].append(dict(row, location=target))
            continue
        printed_page = row['printed']
        known = frozen_row(row, anchors)
        expected = known.get('pdf') if known else None
        link = matching_link(get_links(row['toc']), row)
        mapped = int(printed_page) + next(iter(offset)) if printed_page and printed_page.isdigit() and len(offset) == 1 else None
        if name == 'mit-calculus-course-notes' and expected:
            target = location('page_only', expected, 'visual-folio')
            target['folio'] = known['printed']
        elif mapped and mapped > len(doc) and base['expected'] == 'reject' and not expected:
            target = {'status': 'missing_body'}
        else:
            candidates = list(dict.fromkeys(p for p in (expected, mapped, link['page'] + 1 if link else None)
                              if p and 1 <= p <= len(doc)))
            variants = heading_variants(row['label'], known)
            code = None
            if name == 'weber-algebra-volume-i':
                # The contents quotes folios from the earlier edition. In this
                # translation the printed section identifiers, not the folios,
                # are the cross-edition correspondence.
                code = re.match(r'§\s*(\d+)\.', row['label'])
                if code:
                    candidates = []  # Already indexed by its printed § number.
                elif not expected:
                    candidates += [p for p in range(toc_end + 1, len(doc) + 1) if p not in candidates]
            if name == 'probability':
                if printed_page == 'vii':
                    candidates = [5]
                aliases = {
                    '5 Distributions and Densities': 'Chapter 5 Important Distributions and Densities',
                    '6.1 Expected Value': '6.1 Expected Value of Discrete Random Variables',
                    '7 Sums of Random Variables': 'Chapter 7 Sums of Independent Random Variables',
                    '10.3 Continuous Densities': '10.3 Generating Functions for Continuous Densities',
                    '11.4 Fundamental Limit Theorem': '11.4 Fundamental Limit Theorem for Regular Chains',
                    '11.5 Mean First Passage Time': '11.5 Mean First Passage Time for Ergodic Chains',
                }
                if alias := aliases.get(row['label']):
                    variants[key(alias)] = 6
            if name == 'weber-algebra-volume-i':
                aliases = {
                    'Second Book.\nThe Roots.': 'Book Two. The Roots.',
                    'Third Book.\nAlgebraic Quantities.': 'Book Three. Algebraic Quantities.',
                    'Fifth Section.\nLinear transformation. Invariants.': 'Fifth Section. Linear Transformation.',
                }
                if alias := aliases.get(row['label']):
                    variants[key(alias)] = 6
            if name == 'latex' and printed_page in ('i', 'iii', 'v', 'vii'):
                candidates = [{'i': 3, 'iii': 5, 'v': 7, 'vii': 9}[printed_page]]
            results = list(weber_sections[code[1]]) if code else []
            for p in candidates:
                # Do not match the answer against the printed TOC itself.
                min_y = 270 if (name, p) == ('learn-go-with-tests', 3) else 0
                toc_is_destination = name == 'latex' and row['label'] == '目录' and p == 9
                if p in printed['pages'] and not (min_y or toc_is_destination):
                    continue
                items = [(t, r) for t, r in get_blocks(p) if r.y0 >= min_y]
                hits = list(heading_matches(items, variants))
                if not hits and p in (expected, mapped, link['page'] + 1 if link else None):
                    lines = [(t, r) for t, r in get_lines(p) if r.y0 >= min_y]
                    # Match standalone visual lines, e.g. a header and a
                    # paragraph erroneously grouped into one PDF text block.
                    hits = [(variants[key(t)], t, r) for t, r in lines if key(t) in variants]
                results.extend((strength, p, text, rect) for strength, text, rect in hits)
                if hits and p == expected:
                    break
            if results:
                strongest = max(h[0] for h in results)
                best = [h for h in results if h[0] == strongest]
                # A matching source page disambiguates repeated unnumbered titles;
                # two exact locations on that page are still ambiguous.
                preferred = next(([h for h in best if h[1] == p] for p in (expected, mapped, link['page'] + 1 if link else None)
                                  if any(h[1] == p for h in best)), best)
                if len(preferred) == 1:
                    _, p, text, rect = preferred[0]
                    target = location('heading', p, 'body-heading', rect, ' '.join(text.split()))
                else:
                    target = {'status': 'unresolved'}
            elif expected:
                target = location('page_only', expected, 'previously-verified-page')
            else:
                target = {'status': 'unresolved'}
        result['entries'].append({**row, 'location': target})
    return result


def main():
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument('paths', type=Path)
    parser.add_argument('--output', type=Path, default=HERE / 'locations.json')
    args = parser.parse_args()
    paths, base = read(args.paths), read(HERE / 'answers.json')
    printed, sections = read(HERE / 'printed.json'), read(HERE / 'sections.json')
    base_hash = digest(HERE / 'answers.json')
    if printed['baseSha256'] != base_hash or sections['baseSha256'] != base_hash:
        raise ValueError('Source fixture changed')
    results = dict(schema=3, baseSha256=base_hash, sectionsSha256=digest(HERE / 'sections.json'),
                   printedSha256=digest(HERE / 'printed.json'), books={})
    for name, book in printed['books'].items():
        path = paths[name]
        if digest(path) != base[name]['sha256']:
            raise ValueError(f'PDF changed: {name}')
        with pdf.open(path) as doc:
            result = locate_book(doc, name, book, base[name], sections['books'].get(name, {}))
        results['books'][name] = result
        print(name, dict(Counter(r['location']['status'] for r in result['entries'])), flush=True)
    data = json.dumps(results, ensure_ascii=False, indent=2)
    data = re.sub(r'(?ms)^        \{\n.*?^        \}', lambda m: '        ' + json.dumps(json.loads(m[0]), ensure_ascii=False), data)
    args.output.write_text(data + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
