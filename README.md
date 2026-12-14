# Elites Suisses

This website is part of the LESSH project


[Experimental website](https://lod4hss-projects.github.io/elites-suisses/)




## Public website (branch `public`)

The `public` branch holds the public website, served by GitHub Pages from `/docs`
(Settings → Pages → Branch: `public`, folder: `/docs`; custom domain in `docs/CNAME`).

* Static HTML/CSS/JS, no build step. All data is queried live from the SPARQL endpoint
  `https://swiss-elites.lod4hss.cloud/wisski/endpoint/default_wisski_distillery_adapter`
  (graph `https://swiss-elites.lod4hss.cloud/resource/`).
* Tri-lingual (EN / FR / DE): texts in `docs/assets/js/i18n.js`; language via `?lang=` or the header switch.
* Pages: `index.html` (home), `description.html`, `visualisations.html`, `persons.html` / `person.html?id=p…`,
  `organisations.html` / `organisation.html?id=g…`.
* `404.html` dereferences resource URIs (`/resource/p…`, `/resource/g…`) to the person / organisation pages.
* Shared code: `docs/assets/js/core.js` (SPARQL client, header/footer), `docs/assets/js/charts.js` (D3 charts),
  `docs/assets/css/site.css` (design tokens).

Local preview:

```bash
cd docs && python -m http.server 9999
```

## Links to LINDAS

Since December 2026 the graph links members of parliament to [LINDAS](https://lindas.admin.ch) with
`owl:sameAs <https://politics.ld.admin.ch/person/<id>>` (3,512 persons). The person page shows this link and
asks LINDAS for the declared interests with it, in one federated query. For members of parliament without this
link the page takes their number from Wikidata (P1307) instead, which reaches five more members of the register.

## Links to the Biblioteca Nacional de España (BNE)

`docs/data/bne_links.csv` and `docs/data/bne_links.ttl` link persons to the authority records of the BNE
(`owl:sameAs <https://datos.bne.es/resource/XX…>`). The link comes from Wikidata (P950), because the BNE refuses
automated requests and its bibliographic dump on Zenodo (https://doi.org/10.5281/zenodo.24368266) holds no authority
records. `python3 scripts/link_bne.py` keeps a link only if the Wikidata item fits our person (family name and years,
the check of the person page), the identifier is a BNE authority (`XX` and digits), and no other person of our graph
claims the same record; it prints the links it leaves out. Nothing is written to the triplestore: the `.ttl` file is to
be imported into the graph, as for the LINDAS links. The person page shows the link (button "BNE") once it is in the graph.

## Reception in Spain and Latin America (BNE records)

`docs/data/bne_reception.ttl` holds the records of the BNE that name a person of `bne_links.csv` as main author
(`bne:OP3003`), further author or contributor (`bne:OP3006`) or subject (`bne:OP3008`); the meanings are inferred
from the records, because the BNE's own definitions are not reachable. Each record keeps its title (`P3002`),
publisher (`P3001`), place (`P3003`), date (`P3006`), language (`dcterms:language`) and other literal properties;
copies and the internal links to expressions and works are left out. The file is meant for the named graph
`https://swiss-elites.lod4hss.cloud/bne/`, with source (Zenodo, https://doi.org/10.5281/zenodo.24368266),
licence (CC BY 4.0) and date of extraction. `docs/data/bne_reception.csv` sums it up per person (records as author,
contributor and subject; records in Spanish).

`python3 scripts/bne_reception.py` reads the dump once (2 GB, about 23 GB of N-Triples) in byte ranges and keeps
only these records, which takes about half an hour; run it again after `bne_links.csv` changes. Nothing is written
to the triplestore. Once the graph is imported, the records can be asked through our endpoint with
`FROM <https://swiss-elites.lod4hss.cloud/bne/>`, joined to the persons through their `owl:sameAs` to the BNE.

## Queries to other sources

The person page asks IdRef/Sudoc, the German National Library (DNB) and Wikidata live, through federated
queries of our endpoint (`docs/assets/js/live.js`). IdRef cuts off large answers without an error,
so a query must be restricted to one person or one organisation. Wikidata
is asked through its public mirror QLever, because the Wikidata Query Service refuses our endpoint.

`docs/federation.html` lists every federated query of the site, with a diagram of the endpoints, the query text
and a live test. It takes the texts from `docs/assets/js/live.js` (person page) and `docs/assets/js/federated.js`
(charts and organisation page), so a query changed there changes on the overview too.

## Links to the commercial register

`docs/data/zefix_links.csv` links organisations to the company in the commercial register (Zefix, on
LINDAS) that carries on the name today. It was compiled by hand, because a comparison of names leads
to unrelated companies. `python3 scripts/check_zefix.py` checks the file and prints all pairs.

## Portraits

`docs/data/portraits/` holds thumbnails (250 px) of the portraits in Wikidata (P18), with artist and licence from Wikimedia
Commons. They are cached instead of loaded on every visit, so that the site does not send thousands of requests to Commons.
Only images with a free licence are kept. `python3 scripts/portraits.py` refreshes the cache slowly, one image every ten
seconds; it leaves out persons whose Wikidata item is probably another person. The person page shows a portrait only after
its live check of the Wikidata item has passed.

