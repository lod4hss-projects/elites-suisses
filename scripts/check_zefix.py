#!/usr/bin/env python3
"""Check the links from our organisations to the commercial register on LINDAS.

docs/data/zefix_links.csv was compiled by hand. A comparison of names does not
work: our labels are short ("Sika", "SBS", "Sandoz"), and today's register has
unrelated companies with the names of old ones. The file links an organisation to
the company that carries on the name today, for a group its top company:

  same        the company itself, also under a new name or as the holding
  successor   a company into which it was merged or from which it was split off

Organisations without a certain counterpart are not in the file.

This script reports labels that differ from our graph and companies that are no
longer in the register (LINDAS has only companies that exist today), and prints
all pairs for reading. Python 3.9+, no dependencies:

    python3 scripts/check_zefix.py
"""
import csv
import io
import urllib.parse
import urllib.request
from pathlib import Path

LINKS = Path(__file__).resolve().parent.parent / 'docs' / 'data' / 'zefix_links.csv'
ELITES = 'https://swiss-elites.lod4hss.cloud/wisski/endpoint/default_wisski_distillery_adapter'
LINDAS = 'https://ld.admin.ch/query'


def sparql(endpoint, query):
    req = urllib.request.Request(endpoint + '?' + urllib.parse.urlencode({'query': query}),
                                 headers={'Accept': 'text/csv', 'User-Agent': 'elites-suisses-zefix/1.0'})
    with urllib.request.urlopen(req, timeout=180) as r:
        return list(csv.DictReader(io.StringIO(r.read().decode('utf-8'))))


def main():
    links = list(csv.DictReader(LINKS.open(encoding='utf-8')))
    labels = {r['org'].rsplit('/', 1)[-1]: r['label'] for r in sparql(ELITES, '''
PREFIX crm: <http://www.cidoc-crm.org/cidoc-crm/>
PREFIX sdh-short: <https://sdhss.org/ontology/shortcuts/>
SELECT ?org ?label FROM <https://swiss-elites.lod4hss.cloud/resource/> WHERE { ?org a crm:E74 ; sdh-short:P9 ?label }''')}
    ids, companies = sorted({r['zefix'] for r in links}), {}
    for i in range(0, len(ids), 80):
        values = ' '.join(f'<https://register.ld.admin.ch/zefix/company/{z}>' for z in ids[i:i + 80])
        for r in sparql(LINDAS, f'''
PREFIX schema: <http://schema.org/>
SELECT ?company ?name ?place WHERE {{ VALUES ?company {{ {values} }}
  GRAPH <https://lindas.admin.ch/foj/zefix> {{ ?company schema:legalName ?name ; schema:address/schema:addressLocality ?place }} }}'''):
            companies[r['company'].rsplit('/', 1)[-1]] = f"{r['name']}, {r['place']}"
    for r in links:
        if labels.get(r['organisation']) != r['label']:
            print(f"LABEL   {r['organisation']}: {r['label']!r} is now {labels.get(r['organisation'])!r}")
        if r['zefix'] not in companies:
            print(f"MISSING {r['organisation']} {r['label']}: {r['zefix']} is not in the register")
    for r in links:
        print(f"{r['organisation']:6} {r['label']} {'=' if r['relation'] == 'same' else '→'} {companies.get(r['zefix'], '?')}")
    print(f"{len(links)} organisations, {len(ids)} companies, {sum(r['relation'] == 'successor' for r in links)} successors, "
          f"{len(ids) - len(companies)} companies missing")


if __name__ == '__main__':
    main()
