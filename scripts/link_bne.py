#!/usr/bin/env python3
"""Link the persons of the Swiss Elites knowledge graph to the Biblioteca Nacional de España (BNE).

The BNE publishes its authority records as https://datos.bne.es/resource/XX<number>. Its own
endpoint and pages refuse automated requests, and the bibliographic dump on Zenodo
(https://doi.org/10.5281/zenodo.24368266) contains no authority records, so a person cannot be
matched by name or dates. The link is taken from Wikidata instead:

    our person --owl:sameAs--> Wikidata item --P950 (BNE ID)--> datos.bne.es/resource/XX…

A link is kept only if

  1. the Wikidata item is plausibly our person: our family name occurs in its labels or aliases,
     and its years of birth or death are not more than ten years off ours (the check of person.html);
     persons whose item is known to be another person (WRONG, as in portraits.py) are left out;
  2. the identifier is a BNE authority for a person or body (XX followed by digits);
  3. it is unique in both directions: one BNE record for one person of our graph. A person with two
     BNE records in Wikidata keeps both (BNE has duplicates); a BNE record claimed by two of our
     persons is left out and listed.

Writes
  docs/data/bne_links.csv   person, bne, wikidata, note
  docs/data/bne_links.ttl   the same as owl:sameAs triples, ready for the import into WissKI

Nothing is written to the triplestore. Python 3.9+, no dependencies:

    python3 scripts/link_bne.py
"""
import csv
import json
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / 'docs' / 'data'
CSV_OUT = DATA / 'bne_links.csv'
TTL_OUT = DATA / 'bne_links.ttl'

ELITES = 'https://swiss-elites.lod4hss.cloud/wisski/endpoint/default_wisski_distillery_adapter'
GRAPH = 'https://swiss-elites.lod4hss.cloud/resource/'
NS = 'https://elites-suisses.lod4hss.org/resource/'
BNE = 'https://datos.bne.es/resource/'
# The Wikidata Query Service first (a few dozen queries are within its limits); QLever if it refuses.
WIKIDATA = ['https://query.wikidata.org/sparql', 'https://qlever.dev/api/wikidata']
AGENT = 'bne-links/1.0 (one request at a time; python-urllib)'
BATCH = 400
PAUSE = 3   # seconds after each Wikidata request

# owl:sameAs leads to a Wikidata item that is probably another person (the list of portraits.py)
WRONG = set('''p50291 p50392 p51008 p51104 p52027 p52046 p55790 p56047 p56211 p60946 p61144 p61355 p61677 p62367 p62718
p62743 p63653 p63986 p63993 p69446 p74446 p76261 p76293 p76459 p77064 p78229 p90578 p85146 p92960'''.split())

PARTICLES = {'von', 'van', 'de', 'du', 'des', 'di', 'del', 'della', 'der', 'la', 'le', 'zu', 'zur', 'und', 'et', 'dit', 'the', 'of'}


def get(url, data=None):
    """GET (or POST with data) JSON; respects 429 and Retry-After. Returns None if the service keeps refusing."""
    for attempt in range(8):
        try:
            req = urllib.request.Request(url, data=data, headers={
                'User-Agent': AGENT, 'Accept': 'application/sparql-results+json',
                **({'Content-Type': 'application/x-www-form-urlencoded'} if data else {})})
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504):
                wait = int(e.headers.get('Retry-After') or 0) or 15 * (attempt + 1)
                print(f'  {e.code}, waiting {wait} s')
                time.sleep(wait)
                continue
            raise
        except (urllib.error.URLError, TimeoutError) as e:
            print(f'  {e}, retrying')
            time.sleep(15 * (attempt + 1))
    return None


def elites(query):
    r = get(ELITES + '?' + urllib.parse.urlencode({'query': query}))
    if r is None:
        raise SystemExit('The Swiss Elites endpoint does not answer.')
    return [{k: v['value'] for k, v in b.items()} for b in r['results']['bindings']]


def wikidata(query):
    for endpoint in WIKIDATA:
        r = get(endpoint, urllib.parse.urlencode({'query': query}).encode())
        time.sleep(PAUSE)
        if r is not None:
            return [{k: v['value'] for k, v in b.items()} for b in r['results']['bindings']]
    raise SystemExit('Neither QLever nor the Wikidata Query Service answers.')


def words(s):
    """Words of a name, folded as ES.words in core.js: "Kägi" and "Kaegi" are both "kagi"."""
    s = unicodedata.normalize('NFD', str(s).lower().replace('ß', 'ss').replace('ø', 'o').replace('ł', 'l'))
    s = ''.join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r'[ao]e|ue', lambda m: m.group(0)[0], s)
    return [w for w in re.split(r'[^a-z]+', s) if len(w) > 1 and w not in PARTICLES]


def family_name(name):
    i = name.rfind(',')
    return name[:i] if i >= 0 else name


def plausible(person, item):
    """Our family name in the names of the item, and the years not far apart (as in person.html)."""
    family = words(family_name(person['name']))
    names = [w for n in item['names'] for w in words(n)]
    whole = ''.join(family)
    if item['names'] and family and not (any(f in names for f in family) or (len(whole) > 3 and whole in ''.join(names))):
        return False, 'family name not in Wikidata'
    for own, theirs in ((person.get('birth'), item['born']), (person.get('death'), item['died'])):
        if own and own != '0' and theirs and all(abs(int(own) - y) > 10 for y in theirs):
            return False, 'years far apart'
    return True, ''


def main():
    print('Persons with a Wikidata link in our graph …')
    rows = elites(f'''PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX crm: <http://www.cidoc-crm.org/cidoc-crm/>
PREFIX sdh-short: <https://sdhss.org/ontology/shortcuts/>
SELECT ?person ?name ?birth ?death ?item FROM <{GRAPH}> WHERE {{
  ?person a crm:E21 ; sdh-short:P9 ?name ; owl:sameAs ?item .
  FILTER(STRSTARTS(STR(?item), "http://www.wikidata.org/entity/Q"))
  OPTIONAL {{ ?person sdh-short:P2 ?birth }}
  OPTIONAL {{ ?person sdh-short:P13 ?death }}
}}''')
    persons = {}
    for r in rows:
        pid = r['person'].replace(NS, '')
        p = persons.setdefault(pid, {'name': r['name'], 'birth': r.get('birth'), 'death': r.get('death'), 'items': set()})
        p['items'].add(r['item'].rsplit('/', 1)[-1])
    items = sorted({q for p in persons.values() for q in p['items']})
    print(f'  {len(persons)} persons, {len(items)} Wikidata items')

    print('BNE identifiers (P950) in Wikidata …')
    info = defaultdict(lambda: {'bne': set(), 'names': set(), 'born': set(), 'died': set()})
    for i in range(0, len(items), BATCH):
        values = ' '.join('wd:' + q for q in items[i:i + BATCH])
        for r in wikidata(f'''PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
SELECT ?item ?bne WHERE {{ VALUES ?item {{ {values} }} ?item wdt:P950 ?bne }}'''):
            info[r['item'].rsplit('/', 1)[-1]]['bne'].add(r['bne'].strip())
        print(f'  {min(i + BATCH, len(items))} of {len(items)} items, {len(info)} with a BNE identifier so far')

    print('Names and years of these items …')
    with_bne = sorted(info)
    for i in range(0, len(with_bne), 100):
        values = ' '.join('wd:' + q for q in with_bne[i:i + 100])
        for r in wikidata(f'''PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
SELECT ?item ?name ?born ?died WHERE {{
  VALUES ?item {{ {values} }}
  {{ ?item rdfs:label|skos:altLabel ?name }} UNION {{ ?item wdt:P569 ?b BIND(YEAR(?b) AS ?born) }} UNION {{ ?item wdt:P570 ?d BIND(YEAR(?d) AS ?died) }}
}}'''):
            d = info[r['item'].rsplit('/', 1)[-1]]
            if r.get('name'):
                d['names'].add(r['name'])
            for k in ('born', 'died'):
                if r.get(k):
                    d[k].add(int(float(r[k])))
        print(f'  {min(i + 100, len(with_bne))} of {len(with_bne)} items')

    candidates, skipped = [], []
    for pid, p in sorted(persons.items(), key=lambda x: int(x[0][1:])):
        for q in sorted(p['items']):
            if q not in info:
                continue
            if pid in WRONG:
                skipped.append((pid, q, '', 'Wikidata item known to be another person'))
                continue
            ok, why = plausible(p, info[q])
            for bne in sorted(info[q]['bne']):
                if not ok:
                    skipped.append((pid, q, bne, why))
                elif not re.fullmatch(r'XX\d+', bne):
                    skipped.append((pid, q, bne, 'not a BNE authority identifier'))
                else:
                    candidates.append((pid, q, bne))

    claimed = defaultdict(set)
    for pid, q, bne in candidates:
        claimed[bne].add(pid)
    links = []
    for pid, q, bne in candidates:
        if len(claimed[bne]) > 1:
            skipped.append((pid, q, bne, 'BNE record claimed by ' + ' '.join(sorted(claimed[bne]))))
        else:
            several = sum(1 for p2, _, _ in candidates if p2 == pid) > 1
            links.append((pid, bne, q, 'person has several BNE records' if several else ''))

    DATA.mkdir(parents=True, exist_ok=True)
    with CSV_OUT.open('w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(['person', 'bne', 'wikidata', 'note'])
        w.writerows(links)
    with TTL_OUT.open('w', encoding='utf-8') as f:
        f.write('# Links of the Swiss Elites persons to the BNE authority records, through Wikidata (P950).\n'
                '# Built by scripts/link_bne.py; to be imported into the graph ' + GRAPH + '\n'
                '@prefix owl: <http://www.w3.org/2002/07/owl#> .\n'
                f'@prefix es: <{NS}> .\n'
                f'@prefix bne: <{BNE}> .\n\n')
        for pid, bne, q, note in links:
            f.write(f'es:{pid} owl:sameAs bne:{bne} .\n')

    print(f'\n{len(links)} links for {len({l[0] for l in links})} persons → {CSV_OUT.relative_to(DATA.parent.parent)}, {TTL_OUT.name}')
    print(f'{len(skipped)} left out:')
    for pid, q, bne, why in skipped:
        print(f'  {pid}  {q}  {bne or "-"}  {why}')


if __name__ == '__main__':
    main()
