#!/usr/bin/env python3
"""Link the persons of the Swiss Elites knowledge graph to LINDAS.

LINDAS (https://lindas.admin.ch) publishes the members of the Swiss Federal
Assembly since 1848 as https://politics.ld.admin.ch/person/<id>, in the graph
https://lindas.admin.ch/fch/curia. <id> is the identifier used by parlament.ch.

Persons are linked in three steps, and only if the link is unique in both
directions:

  1. wikidata   Wikidata holds both identifiers: P1307 (Swiss parliament ID) and
                P6231 (BDEL ID, the number in es:p<number>). The item is found
                through P6231 or through owl:sameAs in our own graph.
  2. parlament  The export of the source database in docs/data (30 January 2026)
                has links to parlament.ch with the same identifier. They are not
                in the triplestore.
  3. name       For the remaining persons with a seat in the National Council or
                the Council of States: same family name, same first given name,
                same year of birth and of death (our graph has years only), same
                chamber, and overlapping years in that chamber.

Each later step is also run on the persons already linked, as a test; the script
prints how often they agree.

Writes docs/data/lindas_links.csv (person, lindas, method). Nothing is written
to the triplestore. Python 3.9+, no dependencies:

    python3 scripts/link_lindas.py
"""
import csv
import io
import re
import unicodedata
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / 'docs' / 'data'
OUT = DATA / 'lindas_links.csv'
EXPORT = DATA / 'statements_20260130_wisski.ttl'

ELITES = 'https://swiss-elites.lod4hss.cloud/wisski/endpoint/default_wisski_distillery_adapter'
LINDAS = 'https://ld.admin.ch/query'
WIKIDATA = 'https://query.wikidata.org/sparql'

ELITES_PREFIXES = '''PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX crm: <http://www.cidoc-crm.org/cidoc-crm/>
PREFIX sdh-short: <https://sdhss.org/ontology/shortcuts/>
PREFIX sdh-slc: <https://sdhss.org/ontology/social-life-core/>
PREFIX es: <https://elites-suisses.lod4hss.org/resource/>
'''
CHAMBERS = {'g79': 'N', 'g81': 'S'}   # National Council, Council of States

# Particles are written "Arx, von, Kurt" in our graph and "von Arx" in LINDAS.
PARTICLES = {'von', 'van', 'de', 'du', 'des', 'd', 'di', 'del', 'della', 'der', 'la', 'le', 'zu', 'zur', 'zum', 'im', 'in', 'am', 'auf'}


def sparql(endpoint, query):
    url = endpoint + '?' + urllib.parse.urlencode({'query': query})
    req = urllib.request.Request(url, headers={'Accept': 'text/csv', 'User-Agent': 'elites-suisses-linking/1.0'})
    with urllib.request.urlopen(req, timeout=180) as r:
        return list(csv.DictReader(io.StringIO(r.read().decode('utf-8'))))


def local(uri):
    return uri.rsplit('/', 1)[-1]


def year(value):
    return value[:4] if value and value != '0' else ''


def words(name):
    s = name.lower()
    for a, b in (('ä', 'ae'), ('ö', 'oe'), ('ü', 'ue'), ('ß', 'ss')):
        s = s.replace(a, b)
    s = ''.join(c for c in unicodedata.normalize('NFKD', s) if not unicodedata.combining(c))
    return re.findall('[a-z]+', s)


def name_key(family, given):
    """First family name (without particle or alliance name) and first given name."""
    f = [w for w in words(family) if w not in PARTICLES]
    g = words(given)
    return (f[0], g[0]) if f and g else None


def load():
    persons = {}
    for r in sparql(ELITES, ELITES_PREFIXES + '''
SELECT ?person ?name ?birth ?death FROM <https://swiss-elites.lod4hss.cloud/resource/>
WHERE { ?person a crm:E21 ; sdh-short:P9 ?name .
  OPTIONAL { ?person sdh-short:P2 ?birth } OPTIONAL { ?person sdh-short:P13 ?death } }'''):
        family, _, given = r['name'].rpartition(',')
        persons[local(r['person'])] = {
            'name': r['name'], 'key': name_key(family, given),
            'birth': year(r['birth']), 'death': year(r['death']), 'seats': [], 'qid': None}
    for r in sparql(ELITES, ELITES_PREFIXES + '''
SELECT ?person ?org ?start ?end FROM <https://swiss-elites.lod4hss.cloud/resource/>
WHERE { VALUES ?org { es:g79 es:g81 } ?m sdh-slc:P2 ?org ; sdh-slc:P1 ?person ; sdh-short:P4 ?start .
  OPTIONAL { ?m sdh-short:P7 ?end } }'''):
        if local(r['person']) in persons and year(r['start']):
            persons[local(r['person'])]['seats'].append(
                (CHAMBERS[local(r['org'])], int(r['start']), int(year(r['end']) or 9999)))
    for r in sparql(ELITES, ELITES_PREFIXES + '''
SELECT ?person ?item FROM <https://swiss-elites.lod4hss.cloud/resource/>
WHERE { ?person a crm:E21 ; owl:sameAs ?item . FILTER(CONTAINS(STR(?item), "wikidata.org")) }'''):
        if local(r['person']) in persons:
            persons[local(r['person'])]['qid'] = local(r['item'])

    lindas = {}
    for r in sparql(LINDAS, '''
PREFIX schema: <http://schema.org/>
SELECT ?person ?name ?given ?family ?birth ?death FROM <https://lindas.admin.ch/fch/curia>
WHERE { ?person a schema:Person ; schema:name ?name ; schema:givenName ?given ; schema:familyName ?family .
  OPTIONAL { ?person schema:birthDate ?birth } OPTIONAL { ?person schema:deathDate ?death } }'''):
        if r['person'].startswith('https://politics.ld.admin.ch/person/'):
            lindas[local(r['person'])] = {
                'name': r['name'], 'key': name_key(r['family'], r['given']),
                'birth': year(r['birth']), 'death': year(r['death']), 'seats': []}
    for r in sparql(LINDAS, '''
PREFIX schema: <http://schema.org/>
SELECT ?person ?council ?start ?end FROM <https://lindas.admin.ch/fch/curia>
WHERE { VALUES ?council { <https://politics.ld.admin.ch/council/N> <https://politics.ld.admin.ch/council/S> }
  ?role schema:memberOf ?council ; schema:member ?person ; schema:startDate ?start .
  OPTIONAL { ?role schema:endDate ?end } }'''):
        if local(r['person']) in lindas:
            lindas[local(r['person'])]['seats'].append(
                (local(r['council']), int(year(r['start'])), int(year(r['end']) or 9999)))

    items = sparql(WIKIDATA, 'SELECT ?item ?parl ?bdel WHERE { ?item wdt:P1307 ?parl OPTIONAL { ?item wdt:P6231 ?bdel } }')
    return persons, lindas, items


def unique(pairs):
    """Keep pairs whose person and whose LINDAS id occur once; return them and the rest."""
    left, right = defaultdict(set), defaultdict(set)
    for p, l in pairs:
        left[p].add(l)
        right[l].add(p)
    good = {p: l for p, l in pairs if len(left[p]) == 1 and len(right[l]) == 1}
    return good, {(p, l) for p, l in pairs if p not in good}


def by_wikidata(persons, items):
    qids = defaultdict(set)
    for p, d in persons.items():
        if d['qid']:
            qids[d['qid']].add(p)
    pairs = set()
    for r in items:
        for p in qids[local(r['item'])] | ({'p' + r['bdel']} if r['bdel'] else set()):
            if p in persons:
                pairs.add((p, r['parl']))
    return pairs


def by_parlament(persons):
    """owl:sameAs links of persons to parlament.ch in the Turtle export (a subject starts in column 1)."""
    pairs, person = set(), None
    with EXPORT.open(encoding='utf-8') as f:
        for line in f:
            if not line[0].isspace():
                m = re.match(r'<[^>]*/resource/(p\d+)>', line)
                person = m and m[1]
            if person in persons:
                pairs |= {(person, l) for l in re.findall(r'<https://www\.parlament\.ch/[^>]*CouncillorId=(\d+)>', line)}
    return pairs


def by_name(persons, lindas):
    index = defaultdict(list)
    for l, d in lindas.items():
        if d['key'] and d['birth']:
            index[d['key'], d['birth'], d['death']].append(l)
    return {(p, l) for p, d in persons.items() if d['birth'] and d['seats']
            for l in index.get((d['key'], d['birth'], d['death']), ())
            if any(c == lc and s <= le and ls <= e for c, s, e in d['seats'] for lc, ls, le in lindas[l]['seats'])}


def main():
    persons, lindas, items = load()
    sitting = {p for p, d in persons.items() if d['seats']}
    print(f'{len(persons)} persons in our graph, {len(sitting)} of them with a seat in the Federal Assembly')
    print(f'{len(lindas)} persons in LINDAS')

    links, taken = {}, {}
    for method, pairs in (('wikidata', by_wikidata(persons, items)),
                          ('parlament', by_parlament(persons)),
                          ('name', by_name(persons, lindas))):
        missing = {(p, l) for p, l in pairs if l not in lindas}
        found, dropped = unique(pairs - missing)
        agree = sum(links.get(p, ('',))[0] == l for p, l in found.items())
        clash = sorted((p, l) for p, l in found.items() if links.get(p, (l,))[0] != l or taken.get(l, p) != p)
        new = {p: l for p, l in found.items() if p not in links and l not in taken}
        links.update({p: (l, method) for p, l in new.items()})
        taken.update({l: p for p, l in new.items()})
        print(f'{method}: {len(new)} new links, {agree} agree with earlier steps, {len(clash)} contradict {clash or ""}, '
              f'{len(dropped)} ambiguous pairs dropped {sorted(dropped) or ""}, {len(missing)} parliament IDs not in LINDAS')

    print(f'total: {len(links)} links; {len(sitting & set(links))} of {len(sitting)} persons with a seat; '
          f'{len(lindas) - len(links)} LINDAS persons without link')
    with OUT.open('w', encoding='utf-8', newline='') as f:
        w = csv.writer(f, lineterminator='\n')
        w.writerow(['person', 'lindas', 'method'])
        for p in sorted(links, key=lambda p: int(p[1:])):
            w.writerow([p, *links[p]])
    print(f'written: {OUT}')


if __name__ == '__main__':
    main()
