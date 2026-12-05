#!/usr/bin/env python3
"""Cache the portraits of the persons from Wikidata and Wikimedia Commons.

Loading thousands of images from Commons on every visit would not be fair use. This
script asks slowly and keeps the answers in the repository:

  docs/data/portraits/<person>.<ext>     thumbnail, 250 px wide
  docs/data/portraits/meta/<nn>.json     data of all persons whose number ends in <nn>:
                                         image (file, artist, licence, page) and Wikidata item

The data of Wikidata come from the public mirror QLever, because the Wikidata Query
Service throttles a series of queries for thousands of items.

Only images with a free licence (public domain or Creative Commons) are kept, and
the page shows artist and licence. One request at a time, with a pause after each;
"429 Too Many Requests" and "Retry-After" are respected. The script can be
interrupted: the lists are kept in .portraits-cache.json, and images that are already
there are not loaded again. A full run takes about half a day. To refresh everything,
delete the cache file.

Python 3.9+, no dependencies:

    python3 scripts/portraits.py
"""
import csv
import html
import io
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'docs' / 'data' / 'portraits'
CACHE = Path(__file__).resolve().parent.parent / '.portraits-cache.json'
ELITES = 'https://swiss-elites.lod4hss.cloud/wisski/endpoint/default_wisski_distillery_adapter'
WIKIDATA = 'https://qlever.dev/api/wikidata'
WIKIDATA_PREFIXES = '''PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
'''
COMMONS = 'https://commons.wikimedia.org/w/api.php'
AGENT = 'portrait-cache/1.0 (one request at a time; python-urllib)'
PAUSE = {'wikidata': 5, 'commons': 2, 'image': 10}   # seconds after each request
WIDTH = 250                                         # a standard thumbnail size of Commons
# owl:sameAs leads to a Wikidata item that is probably another person (see the check in person.html, PR 17):
# no picture of the wrong person in the repository.
WRONG = set('''p50291 p50392 p51008 p51104 p52027 p52046 p55790 p56047 p56211 p60946 p61144 p61355 p61677 p62367 p62718
p62743 p63653 p63986 p63993 p69446 p74446 p76261 p76293 p76459 p77064 p78229 p90578 p85146 p92960'''.split())
FREE = re.compile(r'public domain|^pd|^cc0|^cc[ -]by|no restrictions|attribution', re.I)


def get(url, kind, data=None, accept='*/*'):
    for attempt in range(40):
        try:
            req = urllib.request.Request(url, data=data, headers={'User-Agent': AGENT, 'Accept': accept})
            with urllib.request.urlopen(req, timeout=120) as r:
                body = r.read()
            time.sleep(PAUSE.get(kind, 1))
            return body
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                print(f'  {e.code} {url[:120]}', flush=True)
                return None
            wait = e.headers.get('Retry-After', '')
            wait = int(wait) if wait.isdigit() else 30 * (attempt + 1)
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            wait = min(600, 30 * (attempt + 1))
        print(f'  waiting {wait} s', flush=True)
        time.sleep(wait)
    raise SystemExit(f'gave up: {url[:200]}')


def sparql(endpoint, query, kind):
    body = get(endpoint, kind, urllib.parse.urlencode({'query': query}).encode(), 'text/csv')
    return list(csv.DictReader(io.StringIO(body.decode('utf-8'))))


def blocks(items, size):
    return (items[i:i + size] for i in range(0, len(items), size))


def plain(markup):
    return re.sub(r'\s+', ' ', html.unescape(re.sub('<[^>]+>', ' ', markup or ''))).strip()


def lists():
    """Persons, their image files, and the data of the files on Commons."""
    if CACHE.exists():
        cached = json.loads(CACHE.read_text(encoding='utf-8'))
        return cached[0], cached[1], cached[-1]   # an older cache also has the parties
    persons = {}
    for r in sparql(ELITES, '''
PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX crm: <http://www.cidoc-crm.org/cidoc-crm/>
SELECT ?person ?item FROM <https://swiss-elites.lod4hss.cloud/resource/>
WHERE { ?person a crm:E21 ; owl:sameAs ?item . FILTER(CONTAINS(STR(?item), "wikidata.org")) }''', 'elites'):
        persons[r['person'].rsplit('/', 1)[-1]] = r['item'].rsplit('/', 1)[-1]
    items = sorted(set(persons.values()))
    print(f'{len(persons)} persons with a Wikidata item', flush=True)

    files = {}
    for n, block in enumerate(blocks(items, 400)):
        values = ' '.join('wd:' + q for q in block)
        for r in sparql(WIKIDATA, WIKIDATA_PREFIXES + f'SELECT ?item (MIN(?f) AS ?file) WHERE {{ VALUES ?item {{ {values} }} ?item wdt:P18 ?f }} GROUP BY ?item', 'wikidata'):
            files[r['item'].rsplit('/', 1)[-1]] = urllib.parse.unquote(r['file'].rsplit('/', 1)[-1]).replace('_', ' ')
        print(f'Wikidata block {n + 1}: {len(files)} images', flush=True)

    info = {}
    for block in blocks(sorted(set(files.values())), 50):
        q = urllib.parse.urlencode({'action': 'query', 'format': 'json', 'prop': 'imageinfo', 'iiprop': 'url|extmetadata', 'maxlag': 5,
                                    'iiextmetadatafilter': 'Artist|LicenseShortName|LicenseUrl|Credit', 'iiurlwidth': WIDTH,
                                    'titles': '|'.join('File:' + f for f in block)}).encode()
        answer = json.loads(get(COMMONS, 'commons', q))['query']
        back = {n['to']: n['from'] for n in answer.get('normalized', [])}
        for page in answer['pages'].values():
            if 'imageinfo' in page:
                title = back.get(page['title'], page['title'])
                info[title[len('File:'):]] = page['imageinfo'][0]
    print(f'Commons: data of {len(info)} files', flush=True)
    CACHE.write_text(json.dumps([persons, files, info]), encoding='utf-8')
    return persons, files, info


def main():
    (OUT / 'meta').mkdir(parents=True, exist_ok=True)
    persons, files, info = lists()

    meta, unfree, missing, loaded = defaultdict(dict), 0, 0, 0
    for p, q in sorted(persons.items(), key=lambda x: int(x[0][1:])):
        entry = {}
        if p in WRONG:
            for old in OUT.glob(p + '.*'):
                old.unlink()
            continue
        image = info.get(files.get(q))
        if q in files and not image:
            missing += 1
        if image:
            ext = image.get('extmetadata', {})
            licence = plain(ext.get('LicenseShortName', {}).get('value'))
            if not FREE.search(licence):
                unfree += 1
            else:
                thumb = image['thumburl']
                name = p + (Path(urllib.parse.urlparse(thumb).path).suffix.lower() or '.jpg')
                target = OUT / name
                if not target.exists():
                    body = get(thumb, 'image')
                    if body:
                        target.write_bytes(body)
                        loaded += 1
                        if loaded % 100 == 0:
                            print(f'{loaded} images loaded', flush=True)
                if target.exists():
                    entry['image'] = {'file': name, 'page': image['descriptionurl'], 'licence': licence,
                                      'artist': plain(ext.get('Artist', {}).get('value'))[:160],
                                      'licenceUrl': ext.get('LicenseUrl', {}).get('value', '')}
        if entry:
            entry['item'] = q
            meta[p[-2:]][p] = entry
    for nn, entries in meta.items():
        (OUT / 'meta' / f'{nn}.json').write_text(json.dumps(entries, ensure_ascii=False, separators=(',', ':'), sort_keys=True), encoding='utf-8')
    everyone = [e for m in meta.values() for e in m.values()]
    print(f'{len(everyone)} portraits; {len(WRONG)} persons left out whose Wikidata item is probably another person; '
          f'{unfree} images without a free licence left out, {missing} files not found on Commons')


if __name__ == '__main__':
    main()
