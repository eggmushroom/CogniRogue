"""Repeat the chapter-location benchmark with local originals; no browser or model."""
import json
import sys
from pathlib import Path

from score import main, read

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from server.pdf_document import preview
from server.pdf_plan import apply_pages, make_plan, missing_pages
from tools.pdf_toc import DirectoryError


def replay(manifest, output):
    paths = read(manifest)
    answers = read(Path(__file__).with_name('answers.json'))
    output.mkdir(parents=True, exist_ok=False)
    (output/'plans').mkdir()
    (output/'paths.json').write_text(json.dumps(paths))
    for name, book in answers.items():
        path = Path(paths[name])
        result = output/(name+'.json')
        try:
            plan = make_plan(preview(path, path.name, ''), path.name)
        except DirectoryError as e:
            result.write_text(json.dumps({'detail': str(e)}))
            continue
        result.write_text(json.dumps(plan['pdf']))
        missing = missing_pages(plan)
        manual = book.get('manual', {})
        selected = None
        if missing and not manual:
            # Simulate selecting only independently usable units. No answer
            # titles or locations are consulted when choosing this subset.
            selected = [t['sourceNodeId'] for t in plan['topics'] if not t['missingPageIds']]
            if not selected:
                continue
        pages = {}
        anchor = None
        if missing and manual.get('perChapter'):
            by_code = {x['code']: x['pdf'] for x in book['chapters']}
            pages = {n['id']: by_code[n['code']] for n in plan['pdf']['structure'] if n.get('code') in by_code}
        elif missing and manual:
            anchor = {k: manual[k] for k in ('printed', 'pdf')}
            pages = {m['id']: manual['preface'] for m in missing if m['printed'] == 'vii' and 'preface' in manual}
        try:
            apply_pages(plan, pages, 1, selected, anchor)
        except DirectoryError as e:
            print(name, e)
            continue
        (output/'plans'/(name+'.json')).write_text(json.dumps(plan))
    main(output)


if __name__ == '__main__':
    replay(Path(sys.argv[1]), Path(sys.argv[2]))
