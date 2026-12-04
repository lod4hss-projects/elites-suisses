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

Person pages link to [LINDAS](https://lindas.admin.ch) (`https://politics.ld.admin.ch/person/<id>`)
where the person is known there. The links are kept in `docs/data/lindas_links.csv`, not in the
triplestore. `python3 scripts/link_lindas.py` rebuilds the file; the script describes the method.

## Queries to other sources

The person page asks IdRef/Sudoc, the German National Library (DNB) and LINDAS live, through
federated queries of our endpoint (`docs/assets/js/live.js`). IdRef cuts off large answers without
an error, so a query must be restricted to one person or one organisation. The network of persons
who wrote together is therefore calculated beforehand: `python3 scripts/coauthors.py` writes
`docs/data/coauthors.csv`.
