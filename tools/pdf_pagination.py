"""Bounded physical-page evidence for printed contents. No body or topic handling."""
from __future__ import annotations

import re
from itertools import groupby

import pymupdf


_ROMAN_VALUES = dict(zip('IVXLCDM', (1, 5, 10, 50, 100, 500, 1000)))
_ROMAN = re.compile(r'M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})', re.I)


def _number(label):
    if isinstance(label, int):
        return 'decimal', label
    if not label or not _ROMAN.fullmatch(label):
        return None
    values = [_ROMAN_VALUES[c] for c in label.upper()]
    return 'roman', sum(-a if a < b else a for a, b in zip(values, values[1:] + [0]))


def _margin_label(page):
    """Only isolated folios on the outermost line, never inline chapter numbers."""
    if page.rotation:
        return None
    width, height = page.rect.width, page.rect.height
    candidates = set()
    for top, bottom, edge in [(0, .2, 0), (.8, 1, -1)]:
        clip = pymupdf.Rect(0, top * height, width, bottom * height)
        words = page.get_text('words', clip=clip, sort=True)
        if not words:
            continue
        y = words[edge][1]
        line = sorted(w for w in words if abs(w[1] - y) < 4)
        for word, gap in [(line[0], line[1][0] - line[0][2] if len(line) > 1 else width),
                          (line[-1], line[-1][0] - line[-2][2] if len(line) > 1 else width)]:
            if gap < width * .04:
                continue
            text = word[4]
            if re.fullmatch(r'[1-9][0-9]{0,4}', text):
                candidates.add(int(text))
            elif _number(text):
                candidates.add(text)
    return candidates.pop() if len(candidates) == 1 else None


def _probe_pages(first, last):
    # Sample near the numbering change, then across the book, including its end.
    # Small documents don't need every page probed either.
    count = last - first + 1
    if count < 4:
        return []
    if count <= 20:
        return [*range(first, last, 2), last]
    # Include a second end sample: back covers often have no number.
    return [*range(first, first + 8),
            *(first + 8 + round(i * (count - 10) / 9) for i in range(9)), last - 1, last]


def page_mapping(doc, entries):
    """Build verified intervals, not a document-wide guess from the first folio."""
    result = {'sampledPages': [], 'segments': []}
    if not any(e.get('printedPage') and not e.get('linkPages') and not e.get('labelPages') for e in entries):
        return result
    first = max(e['contentsPage'] for e in entries) + 1
    samples = []
    for pdf in _probe_pages(first, len(doc)):
        result['sampledPages'].append(pdf)
        label = _margin_label(doc[pdf - 1])
        if label is not None:
            style, number = _number(label)
            samples.append((style, pdf - number, number, pdf, label))

    # A restart can repeat the same printed number at two physical locations.
    # Even short conflicting runs must not be discarded as outliers.
    runs = [(style, offset, list(rows)) for (style, offset), rows in groupby(samples, key=lambda r: r[:2])]
    for style, offset, rows in runs:
        if len(rows) < 3:
            continue
        low, high = rows[0][2], rows[-1][2]
        # A later reset can reuse *unsampled* numbers below its first probe.
        if any(other == style and ((group[-1][3] < rows[0][3] and group[-1][2] >= low)
                                  or (group[0][3] > rows[-1][3] and group[0][2] <= high))
               for other, _, group in runs):
            continue
        segment = dict(style=style, offset=offset, first=low, last=high,
                       anchors=[dict(printed=r[4], pdf=r[3]) for r in rows])
        result['segments'].append(segment)
        for entry in entries:
            printed = _number(entry.get('printedPage'))
            if printed and printed[0] == style and low <= printed[1] <= high:
                entry['mappedPage'] = printed[1] + offset
                entry['mappingIndex'] = len(result['segments']) - 1
    # A single user-provided offset is unsafe across an observed discontinuity.
    if len({offset for style, offset, _ in runs if style == 'decimal'}) > 1:
        for entry in entries:
            if isinstance(entry.get('printedPage'), int) and 'mappedPage' not in entry:
                entry['mappingAmbiguous'] = True
    return result
