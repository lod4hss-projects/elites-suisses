#!/usr/bin/env python3
"""Extract the BNE records of works by and about the persons linked to the BNE (reception in Spain and Latin America).

Source: the Linked Open Data of the Biblioteca Nacional de España, dumped on Zenodo by Gustavo Candela
(https://doi.org/10.5281/zenodo.24368266, CC BY 4.0), file clean.nt.gz (2 GB, about 23 GB of N-Triples).
The BNE refuses automated queries, so the graph cannot be asked live; this script keeps the part we need.

The persons and their BNE identifiers come from docs/data/bne_links.csv (scripts/link_bne.py).
A bibliographic record (datos.bne.es/def/C1003 and others) is kept if it names one of these identifiers with

    OP3003   main author                 (meaning inferred from the records: the person's own books)
    OP3006   further author, contributor (collected volumes, joint works)
    OP3008   subject                     (books, portraits, biographies about the person)

The record is kept with its literal properties (title P3002, publisher P3001, place P3003, date P3006,
language, extent, notes …) and these three links. Copies (C1004, shelf marks) and the internal links to
expressions and works (OP3001, OP3002), whose targets are not in the extract, are left out.

The dump is read once, in byte ranges of 100 MB with retries, and decompressed on the fly; nothing of it
is stored. Each subject of the dump forms one unbroken block of lines, so a record is decided when its block
ends. A run takes about half an hour.

Writes
  docs/data/bne_reception.ttl   the records, to be imported into the named graph GRAPH (with provenance)
  docs/data/bne_reception.csv   per person: BNE identifier, records as author / contributor / subject, in Spanish

Python 3.9+, no dependencies:

    python3 scripts/bne_reception.py
"""
import csv
import re
import time
import urllib.error
import urllib.request
import zlib
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / 'docs' / 'data'
LINKS = DATA / 'bne_links.csv'
TTL_OUT = DATA / 'bne_reception.ttl'
CSV_OUT = DATA / 'bne_reception.csv'

DUMP = 'https://zenodo.org/records/24368266/files/clean.nt.gz?download=1'
DOI = 'https://doi.org/10.5281/zenodo.24368266'
GRAPH = 'https://swiss-elites.lod4hss.cloud/bne/'
BNE = 'https://datos.bne.es/resource/'
DEF = 'https://datos.bne.es/def/'
NS = 'https://elites-suisses.lod4hss.org/resource/'
AGENT = 'bne-reception/1.0 (one range at a time; python-urllib)'
CHUNK = 100 * 1024 * 1024

ROLES = {f'<{DEF}OP3003>': 'author', f'<{DEF}OP3006>': 'contributor', f'<{DEF}OP3008>': 'subject'}
DROP = {f'<{DEF}OP3001>', f'<{DEF}OP3002>'}
LANG = '<http://purl.org/dc/terms/language>'
SPANISH = '<http://id.loc.gov/vocabulary/languages/spa>'
TYPE = '<http://www.w3.org/1999/02/22-rdf-syntax-ns#type>'
ITEM = f'<{DEF}C1004>'
LINE = re.compile(r'^(<[^>]+>) (<[^>]+>) (.+) \.\s*$')


def size(url):
    req = urllib.request.Request(url, method='HEAD', headers={'User-Agent': AGENT})
    with urllib.request.urlopen(req, timeout=120) as r:
        return int(r.headers['Content-Length'])


def ranges(url, total):
    """Yield the file in byte ranges; a range is retried until it arrives complete."""
    for start in range(0, total, CHUNK):
        end = min(start + CHUNK, total) - 1
        for attempt in range(8):
            try:
                req = urllib.request.Request(url, headers={'User-Agent': AGENT, 'Range': f'bytes={start}-{end}'})
                with urllib.request.urlopen(req, timeout=900) as r:
                    data = r.read()
                if len(data) == end - start + 1:
                    break
                print(f'  range {start}-{end}: {len(data)} bytes instead of {end - start + 1}, again')
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                print(f'  range {start}-{end}: {e}, again')
            time.sleep(20 * (attempt + 1))
        else:
            raise SystemExit(f'Zenodo keeps failing at byte {start}.')
        print(f'  {(end + 1) * 100 // total:3d} % of the dump read')
        yield data


def lines(url):
    total = size(url)
    gz = zlib.decompressobj(wbits=47)   # gzip header
    rest = b''
    for data in ranges(url, total):
        rest += gz.decompress(data)
        *complete, rest = rest.split(b'\n')
        for line in complete:
            yield line.decode('utf-8', 'replace')
    rest += gz.flush()
    if rest:
        yield rest.decode('utf-8', 'replace')


def main():
    persons = defaultdict(list)          # BNE IRI → our persons
    for row in csv.DictReader(LINKS.open(encoding='utf-8')):
        persons[f'<{BNE}{row["bne"]}>'].append(row['person'])
    print(f'{len(persons)} BNE identifiers of {len({p for ps in persons.values() for p in ps})} persons')

    kept, counts, spanish, records = [], defaultdict(Counter), Counter(), defaultdict(set)
    block, subject = [], None

    def close(block):
        hits = [(ROLES[p], o) for s, p, o in block if p in ROLES and o in persons]
        if not hits or any(p == TYPE and o == ITEM for s, p, o in block):
            return
        kept.append([t for t in block if t[1] not in DROP])
        is_spanish = any(p == LANG and o == SPANISH for s, p, o in block)
        for role, o in set(hits):
            counts[o][role] += 1
        for o in {o for _, o in hits}:
            spanish[o] += is_spanish
            records[o].add(block[0][0])

    print('Reading the BNE dump …')
    for line in lines(DUMP):
        m = LINE.match(line)
        if not m:
            continue
        s, p, o = m.groups()
        if s != subject:
            if block:
                close(block)
            block, subject = [], s
        block.append((s, p, o))
    if block:
        close(block)

    today = date.today().isoformat()
    with TTL_OUT.open('w', encoding='utf-8') as f:
        f.write(f'''# Reception of the Swiss elites in the Biblioteca Nacional de España: the records that name a linked person
# as author (bne:OP3003), contributor (bne:OP3006) or subject (bne:OP3008). Built by scripts/bne_reception.py.
# To be imported into the named graph <{GRAPH}>; the persons are linked by owl:sameAs in docs/data/bne_links.ttl.
@prefix dcterms: <http://purl.org/dc/terms/> .
@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix void: <http://rdfs.org/ns/void#> .

<{GRAPH}> a void:Dataset ;
  dcterms:title "Swiss Elites in the Biblioteca Nacional de España"@en ;
  dcterms:source <{DOI}> ;
  dcterms:license <https://creativecommons.org/licenses/by/4.0/> ;
  dcterms:rightsHolder "Biblioteca Nacional de España" ;
  prov:wasDerivedFrom <{DOI}> ;
  dcterms:created "{today}" ;
  void:triples {sum(len(r) for r in kept)} ;
  void:entities {len(kept)} .

''')
        for record in kept:
            for s, p, o in record:
                f.write(f'{s} {p} {o} .\n')
            f.write('\n')

    with CSV_OUT.open('w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(['person', 'bne', 'records', 'author', 'contributor', 'subject', 'spanish'])
        for iri in sorted(persons, key=lambda i: persons[i][0]):
            c = counts.get(iri)
            if not c:
                continue
            for person in persons[iri]:
                w.writerow([person, iri[len(BNE) + 1:-1], len(records[iri]), c['author'], c['contributor'], c['subject'], spanish[iri]])

    found = {iri for iri in persons if iri in counts}
    print(f'\n{len(kept)} records for {len(found)} of {len(persons)} BNE identifiers → '
          f'{TTL_OUT.name} ({sum(len(r) for r in kept)} triples), {CSV_OUT.name}')


if __name__ == '__main__':
    main()
