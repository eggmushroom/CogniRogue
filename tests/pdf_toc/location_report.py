"""Render the frozen location answers as a local, clickable review report."""
import argparse
from collections import Counter
from html import escape
from pathlib import Path

import pymupdf as pdf

from locate import HERE, digest
from score import read

STATUS = {
    'heading': '正文标题', 'source_anchor': '原 PDF 跳转锚点',
    'page_only': '仅确认到页', 'missing_body': '当前 PDF 缺正文', 'unresolved': '未确认',
}

STYLE = '''body{font:16px/1.55 system-ui,sans-serif;max-width:76rem;margin:2rem auto;padding:0 1rem}
a{color:#154db7} li{margin:.55rem 0} details{margin:.33rem 0} summary{cursor:pointer}
small{color:#495366} img{max-width:100%;height:auto;border:1px solid #c7d0dc}
.toc{display:flex;overflow:auto;gap:1rem}.toc img{width:290px;max-width:none}
.row{margin-left:calc(var(--depth) * 1.3rem);border-left:2px solid #d4dce9;padding-left:.55rem}
figure{margin:1rem 0} figcaption{font-size:.9rem;color:#394658}'''


def write_page(path, title, body):
    path.write_text(f'<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
                    f'<meta name="viewport" content="width=device-width, initial-scale=1">'
                    f'<title>{escape(title)}</title><style>{STYLE}</style><body>{body}</body></html>',
                    encoding='utf-8')


def annotate_crop(page, target, dest):
    """Render a body-title crop directly, without re-importing the parent PDF.

    The review report can contain thousands of crops.  Re-embedding the source
    page into a temporary PDF for every item is both slow and needlessly loses
    the original page coordinate system.  Render the clip once, then draw the
    evidence rectangle in pixmap coordinates.
    """
    rect = pdf.Rect(target['rect'])
    clip = (rect + (-16, -22, 16, 34)) & page.rect
    scale = min(1.65, 1250 / max(1, clip.width))
    pix = page.get_pixmap(matrix=pdf.Matrix(scale, scale), clip=clip, alpha=False)
    outline = pdf.Rect((rect.x0 - clip.x0) * scale - 3 * scale,
                       (rect.y0 - clip.y0) * scale - 2 * scale,
                       (rect.x1 - clip.x0) * scale + 3 * scale,
                       (rect.y1 - clip.y0) * scale + 2 * scale)
    # Pixmap has no drawing API in the installed PyMuPDF build.  Paint a
    # narrow blue border directly into the RGB samples.
    x0 = max(0, min(pix.width - 1, round(outline.x0)))
    y0 = max(0, min(pix.height - 1, round(outline.y0)))
    x1 = max(x0, min(pix.width - 1, round(outline.x1)))
    y1 = max(y0, min(pix.height - 1, round(outline.y1)))
    width = max(1, round(1.4 * scale))
    color = (20, 74, 181)
    for y in range(y0, min(y1 + 1, y0 + width)):
        for x in range(x0, x1 + 1): pix.set_pixel(x, y, color)
    for y in range(max(y0, y1 - width + 1), y1 + 1):
        for x in range(x0, x1 + 1): pix.set_pixel(x, y, color)
    for y in range(y0, y1 + 1):
        for x in range(x0, min(x1 + 1, x0 + width)): pix.set_pixel(x, y, color)
        for x in range(max(x0, x1 - width + 1), x1 + 1): pix.set_pixel(x, y, color)
    pix.save(dest)


def build(paths, out):
    frozen = read(HERE / 'locations.json')
    for field, file in [('baseSha256', 'answers.json'), ('sectionsSha256', 'sections.json'),
                        ('printedSha256', 'printed.json')]:
        if frozen[field] != digest(HERE / file):
            raise ValueError(f'Fixture changed: {file}')
    base = read(HERE / 'answers.json')
    printed_data = read(HERE / 'printed.json')
    out.mkdir(parents=True, exist_ok=True)
    groups = read(HERE / 'classification.json')
    index = {}
    if set(groups['usable']) | set(groups['unusable']) != set(frozen['books']):
        raise ValueError('Incomplete classification')
    for name, book in frozen['books'].items():
        # locations.json stores the frozen result; the original page list is
        # kept in printed.json (older frozen results may call it pages).
        toc_pages = book.get('tocPages') or book.get('pages') or printed_data['books'][name].get('pages', [])
        source = Path(paths[name]).resolve()
        if digest(source) != base[name]['sha256']:
            raise ValueError(f'PDF changed: {name}')
        folder = out / name
        folder.mkdir(exist_ok=True)
        html = ['<p><a href="../index.html">← 全部样本</a></p>', f'<h1>{escape(name)}</h1>']
        usable = name in groups['usable']
        note = groups['notes'].get(name, '') if usable else groups['reasons'][name]
        review = printed_data['books'][name].get('manualReview', {})
        verified = review.get('method') == 'direct_visual_inspection' and review.get('tocPages') == toc_pages
        overview_review = printed_data['books'][name].get('pageReview', {})
        state = '已逐项目核' if verified else '待目核'
        if not verified and overview_review.get('tocPages') == toc_pages:
            state = '已看目录页，未逐字复核全部条目'
            note += overview_review['note']
        group = '可利用目录' if usable else '不可完整利用目录'
        html.append(f'<p>{group} · {state}。{escape(note)}</p>')
        with pdf.open(source) as doc:
            if not toc_pages:
                html.append('<p>文件没有独立印刷目录；不把正文提纲伪造为印刷目录。</p>')
            else:
                html.append('<h2>PDF 印刷目录原图</h2><div class="toc">')
                for p in toc_pages:
                    page = doc[p - 1]
                    file = f'toc-{p}.png'
                    page.get_pixmap(alpha=False).save(folder / file)
                    html.append(f'<figure><a href="{file}"><img src="{file}" loading="lazy" '
                                f'alt="原目录 PDF 第 {p} 页"></a><figcaption>PDF 第 {p} 页</figcaption></figure>')
                html.append('</div><h2>目录条目 → 对应位置</h2>')
                if not book['entries']:
                    html.append('<p>本轮仅保存目录原图，尚无逐项定位答案。</p>')
            counts = Counter()
            for i, row in enumerate(book['entries'], 1):
                target = row['location']
                status = target['status']
                counts[status] += 1
                p = target.get('pdfPage')
                label = escape(row.get('label', f'目录原图第 {i} 条')).replace('\n', ' · ')
                printed = escape(row['printed'] or '—')
                title = f'{label} <small>印刷页 {printed} · {STATUS[status]}'
                if p:
                    title += f' · PDF 第 {p} 页'
                title += '</small>'
                html.append(f'<details class="row" id="entry-{i}" style="--depth:{row.get("level", 1)-1}">'
                            f'<summary>{title}</summary>')
                html.append(f'<p><a href="toc-{row["toc"]}.png">目录原图：PDF 第 {row["toc"]} 页</a>')
                if p:
                    uri = escape(source.as_uri())
                    html.append(f' · <a href="{uri}#page={p}" target="_blank">打开原 PDF 第 {p} 页</a>')
                html.append('</p>')
                if row.get('sourceRect'):
                    pg = doc[row['toc'] - 1]
                    file = f'row-{i}.png'
                    pg.get_pixmap(matrix=pdf.Matrix(1.45, 1.45), clip=pdf.Rect(row['sourceRect']),
                                  alpha=False).save(folder / file)
                    html.append(f'<img src="{file}" loading="lazy" alt="原目录对应条目">')
                if target.get('rect'):
                    file = f'body-{i}.png'
                    annotate_crop(doc[p - 1], target, folder / file)
                    html.append(f'<figure><img src="{file}" loading="lazy" alt="正文定位截图">'
                                f'<figcaption>PDF 第 {p} 页 · 距页顶 {target["rect"][1]:.1f} pt'
                                f'</figcaption></figure>')
                elif p:
                    file = f'page-{p}.png'
                    if not (folder / file).exists():
                        doc[p - 1].get_pixmap(alpha=False).save(folder / file)
                    html.append(f'<figure><img src="{file}" loading="lazy" alt="正文目标整页">'
                                f'<figcaption>仅确认目标页，不标记未确认的页内位置。'
                                f'{escape(target.get("folio", ""))}</figcaption></figure>')
                html.append('</details>')
        counts_label = ' / '.join(f'{STATUS[s]} {counts[s]}' for s in STATUS if counts[s])
        write_page(folder / 'index.html', name, ''.join(html))
        index[name] = (f'<li><a href="{escape(name)}/index.html">{escape(name)}</a> · {state}'
                       f'<br><small>{counts_label}。{escape(note)}</small></li>')
        print(name, counts_label, flush=True)
    overview = ['<h1>PDF 目录标准答案核对</h1><p>按原目录能否定位完整正文分类，含需手填的文档。'
                '这不是程序自动识别率。点击文档可查看目录原图和各项正文位置；物理页从 1 起算。仅确认到页的条目不提供页内标题框。</p>']
    for key, title in [('usable', '可利用目录'), ('unusable', '不可完整利用目录（正文残缺）')]:
        names = groups[key]
        if not names:
            continue
        overview.append(f'<h2 id="{key}">{title} · {len(names)} 份</h2><ul>')
        overview.extend(index[name] for name in names)
        overview.append('</ul>')
    write_page(out / 'index.html', 'PDF 目录标准答案核对', ''.join(overview))


if __name__ == '__main__':
    p = argparse.ArgumentParser(__doc__)
    p.add_argument('paths', type=Path)
    p.add_argument('output', type=Path)
    a = p.parse_args()
    build(read(a.paths), a.output)
