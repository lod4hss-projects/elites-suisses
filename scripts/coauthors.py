#!/usr/bin/env python3
"""Find persons of the Swiss Elites knowledge graph who wrote together.

Uses the IdRef links (owl:sameAs) of our persons and the documents in Sudoc
(https://data.idref.fr/sparql): two persons are linked if both are authors
(relator aut) of the same bibo:Document. Each edition counts as one document.

A single federated query cannot do this for all persons, because IdRef cuts off
large answers without an error. The script therefore asks in small blocks and
stops if a block comes near the limit of 10,000 rows.

Writes docs/data/coauthors.csv (a, name_a, b, name_b, documents), read by the
chart on the visualisations page. Nothing is written to the triplestore.
Python 3.9+, no dependencies:

    python3 scripts/coauthors.py
"""
import csv
import io
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'docs' / 'data' / 'coauthors.csv'
ELITES = 'https://swiss-elites.lod4hss.cloud/wisski/endpoint/default_wisski_distillery_adapter'
IDREF = 'https://data.idref.fr/sparql'
BLOCK, ROW_LIMIT = 50, 10000


def sparql(endpoint, query):
    data = urllib.parse.urlencode({'query': query}).encode()
    req = urllib.request.Request(endpoint, data=data, headers={'Accept': 'text/csv', 'User-Agent': 'elites-suisses-coauthors/1.0'})
    with urllib.request.urlopen(req, timeout=180) as r:
        return list(csv.DictReader(io.StringIO(r.read().decode('utf-8'))))


def authors_of_documents(ids):
    """Document → IdRef ids of its authors; halves a block that comes near the row limit."""
    rows = sparql(IDREF, '''
PREFIX aut: <http://id.loc.gov/vocabulary/relators/>
SELECT DISTINCT ?doc ?author WHERE { VALUES ?author { %s }
  ?doc aut:aut ?author ; a <http://purl.org/ontology/bibo/Document> }''' % ' '.join(f'<{i}>' for i in ids))
    if len(rows) >= ROW_LIMIT - 1:
        if len(ids) == 1:
            raise SystemExit(f'{ids[0]} has too many documents for one answer')
        half = len(ids) // 2
        return authors_of_documents(ids[:half]) + authors_of_documents(ids[half:])
    return rows


def main():
    persons, names = defaultdict(set), {}
    for r in sparql(ELITES, '''
PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX crm: <http://www.cidoc-crm.org/cidoc-crm/>
PREFIX sdh-short: <https://sdhss.org/ontology/shortcuts/>
SELECT ?person ?name ?idRef FROM <https://swiss-elites.lod4hss.cloud/resource/>
WHERE { ?person a crm:E21 ; sdh-short:P9 ?name ; owl:sameAs ?idRef . FILTER(CONTAINS(STR(?idRef), "idref.fr")) }'''):
        p = r['person'].rsplit('/', 1)[-1]
        persons[r['idRef']].add(p)
        names[p] = r['name']
    print(f'{len(names)} persons with {len(persons)} IdRef ids')

    documents = defaultdict(set)
    ids = sorted(persons)
    for i in range(0, len(ids), BLOCK):
        for r in authors_of_documents(ids[i:i + BLOCK]):
            documents[r['doc']] |= persons[r['author']]
    pairs = Counter(pair for people in documents.values()
                    for pair in combinations(sorted(people, key=lambda p: int(p[1:])), 2))
    print(f'{len(documents)} documents, {len(pairs)} pairs, {len({p for pair in pairs for p in pair})} persons')

    with OUT.open('w', encoding='utf-8', newline='') as f:
        w = csv.writer(f, lineterminator='\n')
        w.writerow(['a', 'name_a', 'b', 'name_b', 'documents'])
        for (a, b), n in sorted(pairs.items(), key=lambda x: (-x[1], int(x[0][0][1:]), int(x[0][1][1:]))):
            w.writerow([a, names[a], b, names[b], n])
    print(f'written: {OUT}')


if __name__ == '__main__':
    main()
