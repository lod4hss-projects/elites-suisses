/* Panels of the person page that are filled by federated queries (IdRef/Sudoc, DNB, LINDAS, Wikidata).

   ES.live(id, { idref, wikidata, lindas, parliament, onWikidata, onSchools }) returns { html, mount }: html is the markup of the
   (still hidden) panels, mount() fills them. The queries of one source run one after the other,
   so that a profile never sends more than one request per source at a time. */
window.ES = window.ES || {};

ES.DNB_PREFIXES = `PREFIX aut: <http://id.loc.gov/vocabulary/relators/>
PREFIX dc: <http://purl.org/dc/elements/1.1/>
PREFIX dcterms: <http://purl.org/dc/terms/>
PREFIX rdau: <http://rdaregistry.info/Elements/u/>
`;

ES.live = function (id, has) {
  const P = `es:${id}`, SHORT = 10;

  const sudoc = (comment, pattern) => `${ES.IDREF_PREFIXES}
# ${comment}, from Sudoc through IdRef
SELECT ?doc ?citation (MIN(?date) AS ?year) WHERE {
  ${P} owl:sameAs ?idRef .
  FILTER(CONTAINS(STR(?idRef), "idref.fr"))
  SERVICE <https://data.idref.fr/sparql> {
    ${pattern} ; dcterms:bibliographicCitation ?citation .
    OPTIONAL { ?doc dc:date ?date }
  }
}
GROUP BY ?doc ?citation
ORDER BY ?year ?citation`;

  /* Two steps, because the DNB needs up to ten seconds if it has to find person and titles in one go. */
  const dnb = (comment, pattern) => `${ES.DNB_PREFIXES}
# ${comment}, from the German National Library (DNB) through the Wikidata item
SELECT ?doc ?title (SAMPLE(?sub) AS ?subtitle) (SAMPLE(?pub) AS ?imprint) (MIN(?date) AS ?year) WHERE {
  ${P} owl:sameAs ?item .
  FILTER(CONTAINS(STR(?item), "wikidata.org"))
  SERVICE <https://sparql.dnb.de/api/gnd> { ?gnd owl:sameAs ?item }
  SERVICE <https://sparql.dnb.de/api/dnbgnd> {
    ${pattern}
    ?doc dc:title ?title .
    OPTIONAL { ?doc rdau:P60493 ?sub }
    OPTIONAL { ?doc rdau:P60333 ?pub }
    OPTIONAL { ?doc dcterms:issued ?date }
  }
}
GROUP BY ?doc ?title
ORDER BY ?year ?title`;

  /* Our graph links the member of parliament to LINDAS (owl:sameAs), and LINDAS has the interests. */
  const interests = () => `PREFIX schema: <http://schema.org/>
# Interests declared by the member of parliament: our graph → LINDAS
SELECT ?mandate ?organisation ?paid ?function WHERE {
  ${P} owl:sameAs ?member .
  FILTER(STRSTARTS(STR(?member), "https://politics.ld.admin.ch/person/"))
  SERVICE <https://ld.admin.ch/query> {
    GRAPH <https://lindas.admin.ch/fch/curia> {
      ?mandate schema:member ?member ; schema:memberOf ?org .
      ?org a schema:LobbyOrganization ; schema:name ?organisation .
      OPTIONAL { ?mandate schema:hasSalary ?paid }
      OPTIONAL { ?mandate schema:additionalType/schema:name ?function . FILTER(LANG(?function) = "${ES.lang}") }
    }
  }
}
ORDER BY ?organisation`;

  /* For members of parliament without a link to LINDAS in our graph: Wikidata knows the number of the member (P1307).
     The address must be built inside the SERVICE block of Wikidata, otherwise LINDAS returns everyone. */
  const interestsWikidata = () => `PREFIX schema: <http://schema.org/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
# Interests declared by the member of parliament: our graph → Wikidata (P1307, through QLever) → LINDAS
SELECT ?mandate ?organisation ?paid ?function WHERE {
  ${P} owl:sameAs ?item .
  FILTER(CONTAINS(STR(?item), "wikidata.org"))
  SERVICE <https://qlever.dev/api/wikidata> {
    ?item wdt:P1307 ?number .
    BIND(IRI(CONCAT("https://politics.ld.admin.ch/person/", ?number)) AS ?member)
  }
  SERVICE <https://ld.admin.ch/query> {
    GRAPH <https://lindas.admin.ch/fch/curia> {
      ?mandate schema:member ?member ; schema:memberOf ?org .
      ?org a schema:LobbyOrganization ; schema:name ?organisation .
      OPTIONAL { ?mandate schema:hasSalary ?paid }
      OPTIONAL { ?mandate schema:additionalType/schema:name ?function . FILTER(LANG(?function) = "${ES.lang}") }
    }
  }
}
ORDER BY ?organisation`;

  const coauthors = `${ES.IDREF_PREFIXES}
# Persons of our graph who wrote at least one document together with the person, from Sudoc through IdRef
SELECT ?person ?name (COUNT(DISTINCT ?doc) AS ?n) WHERE {
  ${P} owl:sameAs ?idRef .
  FILTER(CONTAINS(STR(?idRef), "idref.fr"))
  SERVICE <https://data.idref.fr/sparql> {
    ?doc aut:aut ?idRef , ?other ; a bibo:Document .
  }
  ?person owl:sameAs ?other ; sdh-short:P9 ?name .
  FILTER(?person != ${P})
}
GROUP BY ?person ?name
ORDER BY DESC(?n) ?name`;

  /* Labels from Wikidata: QLever is fast only if it returns the labels in all languages. Our endpoint drops the language
     tags on the way, so the language comes as a value of its own, and the filter stands
     outside the SERVICE block. Without !BOUND our endpoint moves it inside, which QLever rejects. */
  const LANGUAGES = '"mul", "en", "fr", "de", "it"';
  const rank = (l) => l === ES.lang ? 0 : ['mul', 'en', 'fr', 'de', 'it', ''].indexOf(l) + 1;

  /* One query for the names of the item, life dates, birthplace, relatives, advisors and students, awards, memberships and archives.
     It comes first, because it shows whether the item is the right person.
     QLever mirrors Wikidata; the Wikidata Query Service itself refuses requests from our endpoint. */
  const wikidata = () => `PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX p: <http://www.wikidata.org/prop/>
PREFIX psv: <http://www.wikidata.org/prop/statement/value/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
# Names, relatives, doctoral advisors and students, awards, memberships, archives, birthplace and life dates, from Wikidata through QLever
SELECT DISTINCT ?relation ?other ?label ?language ?year ?person ?name WHERE {
  ${P} owl:sameAs ?item .
  FILTER(CONTAINS(STR(?item), "wikidata.org"))
  SERVICE <https://qlever.dev/api/wikidata> {
    { { ?item rdfs:label ?label } UNION { ?item skos:altLabel ?label } BIND("self" AS ?relation) BIND(?item AS ?other) }
    UNION {
      { ?item wdt:P184 ?other . BIND("advisor" AS ?relation) } UNION { ?other wdt:P185 ?item . BIND("advisor" AS ?relation) }
      UNION { ?item wdt:P185 ?other . BIND("student" AS ?relation) } UNION { ?other wdt:P184 ?item . BIND("student" AS ?relation) }
      UNION { ?item wdt:P166 ?other . BIND("award" AS ?relation) }
      UNION { ?item wdt:P463 ?other . BIND("member" AS ?relation) }
      UNION { ?item wdt:P485 ?other . BIND("archive" AS ?relation) }
      UNION { ?item wdt:P19 ?other . BIND("birthplace" AS ?relation) }
      UNION { ?item wdt:P22 ?other . BIND("father" AS ?relation) }
      UNION { ?item wdt:P25 ?other . BIND("mother" AS ?relation) }
      UNION { ?other wdt:P40 ?item . BIND("parent" AS ?relation) }
      UNION { { ?item wdt:P26 ?other } UNION { ?other wdt:P26 ?item } BIND("spouse" AS ?relation) }
      UNION { { ?item wdt:P40 ?other } UNION { ?other wdt:P22 ?item } UNION { ?other wdt:P25 ?item } BIND("child" AS ?relation) }
      UNION { { ?item wdt:P3373 ?other } UNION { ?other wdt:P3373 ?item } BIND("sibling" AS ?relation) }
      UNION { { ?item wdt:P1038 ?other } UNION { ?other wdt:P1038 ?item } BIND("relative" AS ?relation) }
      UNION { ?item p:P569 ?birth . ?birth a wikibase:BestRank ; psv:P569 ?born . ?born wikibase:timeValue ?date ; wikibase:timePrecision ?precision .
        FILTER(?precision >= 9) BIND(YEAR(?date) AS ?year) BIND("born" AS ?relation) BIND(?item AS ?other) }
      UNION { ?item p:P570 ?death . ?death a wikibase:BestRank ; psv:P570 ?died . ?died wikibase:timeValue ?date ; wikibase:timePrecision ?precision .
        FILTER(?precision >= 9) BIND(YEAR(?date) AS ?year) BIND("died" AS ?relation) BIND(?item AS ?other) }
      ?other rdfs:label ?label
    }
    BIND(LANG(?label) AS ?language)
  }
  FILTER(!BOUND(?language) || ?language IN (${LANGUAGES}))
  OPTIONAL { ?person owl:sameAs ?other ; a crm:E21 ; sdh-short:P9 ?name }
}`;
  /* Schools and universities: one row for each name of a school and each degree, subject and year. */
  const schools = () => `PREFIX p: <http://www.wikidata.org/prop/>
PREFIX ps: <http://www.wikidata.org/prop/statement/>
PREFIX pq: <http://www.wikidata.org/prop/qualifier/>
PREFIX pqv: <http://www.wikidata.org/prop/qualifier/value/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
# Schools and universities (P69) with degree, subject and years, from Wikidata through QLever
SELECT DISTINCT ?study ?value ?field ?text ?language WHERE {
  ${P} owl:sameAs ?item .
  FILTER(CONTAINS(STR(?item), "wikidata.org"))
  SERVICE <https://qlever.dev/api/wikidata> {
    {
      { ?item p:P69 ?study . ?study ps:P69 ?value . BIND("name" AS ?field) }
      UNION { ?item p:P69 ?study . ?study pq:P512 ?value . BIND("degree" AS ?field) }
      UNION { ?item p:P69 ?study . ?study pq:P812 ?value . BIND("discipline" AS ?field) }
      ?value rdfs:label ?text
    }
    UNION { ?item p:P69 ?study . ?study ps:P69 ?value . ?value skos:altLabel ?text . BIND("alias" AS ?field) }
    UNION { ?item p:P69 ?study . ?study wikibase:rank ?rank . BIND(STR(?rank) AS ?text) BIND("rank" AS ?field) }
    UNION { ?item p:P69 ?study . ?study pqv:P580 ?time . ?time wikibase:timeValue ?date ; wikibase:timePrecision ?precision . FILTER(?precision >= 9) BIND(STR(YEAR(?date)) AS ?text) BIND("from" AS ?field) }
    UNION { ?item p:P69 ?study . ?study pqv:P582 ?time . ?time wikibase:timeValue ?date ; wikibase:timePrecision ?precision . FILTER(?precision >= 9) BIND(STR(YEAR(?date)) AS ?text) BIND("to" AS ?field) }
    UNION { ?item p:P69 ?study . ?study pqv:P585 ?time . ?time wikibase:timeValue ?date ; wikibase:timePrecision ?precision . FILTER(?precision >= 9) BIND(STR(YEAR(?date)) AS ?text) BIND("to" AS ?field) }
    BIND(LANG(?text) AS ?language)
  }
  FILTER(!BOUND(?language) || ?language IN ("", ${LANGUAGES}))
}`;
  const studies = (rows) => {
    const all = new Map();
    rows.filter(r => r.study).forEach(r => {
      const s = all.get(r.study) || { names: [], best: {} };
      all.set(r.study, s);
      if (/^(name|alias)$/.test(r.field)) { s.names.push(r.text); s.school = r.value; }
      if (!s.best[r.field] || rank(r.language) < rank(s.best[r.field].language)) s.best[r.field] = r;
    });
    const list = [...all.values()].filter(s => s.school && !/DeprecatedRank$/.test((s.best.rank || {}).text)).map(s => {
      const text = (k) => (s.best[k] || {}).text || '', from = text('from'), to = text('to');
      return { school: s.school, names: s.names, label: text('name') || s.school.split('/').pop(), degree: text('degree'), discipline: text('discipline'), from, to,
        year: from === to ? from : from && to ? `${from}–${to}` : from ? `${from}–` : to };
    });
    /* a school without any details only if there is no other entry for it */
    const bare = (s) => !s.year && !s.degree && !s.discipline, seen = new Set();
    return list.filter(s => !(bare(s) && list.some(x => x.school === s.school && !bare(x))))
      .filter(s => { const k = [s.school, s.year, s.degree, s.discipline].join('|'); return !seen.has(k) && seen.add(k); })
      .sort((a, b) => (a.from || a.to || '9999').localeCompare(b.from || b.to || '9999') || a.label.localeCompare(b.label, ES.lang));
  };
  /* Articles, obituaries, encyclopaedia entries: one row for each title, kind, journal and date. */
  const articles = () => `PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
# Articles and other texts about the person (P921 main subject) and the entry in the Historical Dictionary of Switzerland (P902), from Wikidata through QLever
SELECT DISTINCT ?doc ?field ?text ?language ?type WHERE {
  ${P} owl:sameAs ?item .
  FILTER(CONTAINS(STR(?item), "wikidata.org"))
  SERVICE <https://qlever.dev/api/wikidata> {
    { ?doc wdt:P921 ?item ; rdfs:label ?text . BIND("title" AS ?field) }
    UNION { ?doc wdt:P921 ?item ; wdt:P31 ?type . ?type rdfs:label ?text . BIND("kind" AS ?field) }
    UNION { ?doc wdt:P921 ?item ; wdt:P1433 ?journal . ?journal rdfs:label ?text . BIND("container" AS ?field) }
    UNION { ?doc wdt:P921 ?item ; wdt:P577 ?text . BIND("date" AS ?field) }
    UNION { ?item wdt:P902 ?text . BIND(?item AS ?doc) BIND("hls" AS ?field) }
    BIND(LANG(?text) AS ?language)
  }
  FILTER(!BOUND(?language) || ?language IN ("", ${LANGUAGES}))
}`;
  /* Portraits, busts and other pictures of the person are not literature. */
  const PICTURES = /\/(Q3305213|Q860861|Q241045|Q125191|Q93184|Q11060274|Q179700|Q838948|Q4502142|Q11835431)$/;
  const texts = (rows) => {
    const docs = new Map();
    rows.filter(r => r.doc).forEach(r => {
      const d = docs.get(r.doc + (r.field === 'hls')) || { fields: {}, uri: r.doc };
      docs.set(r.doc + (r.field === 'hls'), d);
      if (PICTURES.test(r.type || '')) d.picture = true;
      const old = d.fields[r.field];
      if (!old || rank(r.language) < rank(old.language)) d.fields[r.field] = r;
    });
    const text = (d, k) => (d.fields[k] || {}).text || '';
    return [...docs.values()].filter(d => !d.picture).map(d => d.fields.hls
      ? { hls: 1, doc: `https://hls-dhs-dss.ch/${ES.lang === 'fr' ? 'fr' : 'de'}/articles/${text(d, 'hls').padStart(6, '0')}/`, year: '', title: ES.t('person.about.hls'), imprint: ES.t('person.about.entry') }
      : { hls: 0, doc: d.uri, year: text(d, 'date').slice(0, 4), title: text(d, 'title') || d.uri.split('/').pop(), imprint: [text(d, 'container'), text(d, 'kind')].filter(Boolean).join(', ') })
      .sort((a, b) => b.hls - a.hls || (a.year || '9999').localeCompare(b.year || '9999') || a.title.localeCompare(b.title, ES.lang));
  };
  /* Each person or thing once per panel group; "parent" only if it is not known whether father or mother. */
  const relations = (...keep) => (rows) => {
    const best = new Map();
    rows.filter(r => keep.includes(r.relation) && !(r.relation === 'parent' && rows.some(x => x.other === r.other && /^(father|mother)$/.test(x.relation)))).forEach(r => {
      const old = best.get(r.relation + r.other);
      if (!old || rank(r.language) < rank(old.language)) best.set(r.relation + r.other, r);
    });
    return [...best.values()].map(r => ({ ...r, label: r.name || r.label }))
      .sort((a, b) => keep.indexOf(a.relation) - keep.indexOf(b.relation) || a.label.localeCompare(b.label, ES.lang));
  };

  const Q = {
    sudocBooks: sudoc('Books written by the person', '?doc aut:aut ?idRef ; a bibo:Book'),
    sudocAbout: sudoc('Literature about the person', '?doc dcterms:subject ?idRef'),
    sudocTheses: sudoc('Theses supervised by the person', '?doc aut:ths ?idRef'),
    dnbBooks: dnb('Titles written by the person', '{ ?doc aut:aut ?gnd } UNION { ?doc dcterms:creator ?gnd }'),
    dnbAbout: dnb('Literature about the person', '?doc dcterms:subject ?gnd .'),
  };
  const PANELS = [
    { key: 'books', tabs: [
      { name: 'Sudoc', source: 'idref', query: Q.sudocBooks },
      { name: 'DNB', source: 'wikidata', query: Q.dnbBooks }] },
    { key: 'about', tabs: [
      { name: 'Sudoc', source: 'idref', query: Q.sudocAbout },
      { name: 'DNB', source: 'wikidata', query: Q.dnbAbout },
      { name: 'Wikidata', source: 'wiki', query: articles, pick: texts }] },
    { key: 'theses', tabs: [
      { name: 'Sudoc', source: 'idref', query: Q.sudocTheses }] },
    { key: 'academic', tabs: [{ name: 'Wikidata', source: 'wiki', query: wikidata, kind: 'relations', pick: relations('advisor', 'student') }] },
    { key: 'coauthors', tabs: [{ name: 'Sudoc', source: 'idref', query: coauthors, kind: 'persons' }] },
    /* the link of our graph first; through Wikidata only for members of parliament without one */
    { key: 'interests', tabs: [has.lindas ? { name: 'LINDAS', source: 'lindas', query: interests, kind: 'interests' }
      : { name: 'LINDAS', source: 'parliament', query: interestsWikidata, kind: 'interests' }] },
    { key: 'honours', tabs: [{ name: 'Wikidata', source: 'wiki', query: wikidata, kind: 'relations', pick: relations('award', 'member', 'archive') }] },
  ].map(p => ({ ...p, tabs: p.tabs.filter(t => ({ ...has, wiki: has.wikidata, parliament: has.wikidata && has.parliament })[t.source]), active: 0, all: false })).filter(p => p.tabs.length);

  const queryOf = (t) => typeof t.query === 'function' ? t.query() : t.query;
  const table = (cols, rows) => `<div class="table-wrap"><table class="data"><thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  /* The catalogues put control characters around articles that are ignored in sorting. */
  const clean = (s) => String(s || '').replace(/[\u0080-\u009f]/g, '').replace(/\s+/g, ' ').replace(/ ([,;:])(?= )/g, '$1').trim();
  const citation = (r) => clean(r.citation || [r.title + (r.subtitle ? ': ' + r.subtitle : ''), r.imprint].filter(Boolean).join(' / '));
  const ROWS = {
    documents: (rows) => table([ES.t('col.year'), ES.t('col.book')], rows.map(r =>
      [ES.esc(ES.year(r.year)), `<a href="${ES.esc(r.doc)}" target="_blank" rel="noopener">${ES.esc(citation(r))}</a>`])),
    persons: (rows) => table([ES.t('col.name'), ES.t('col.documents')], rows.map(r => [ES.personLink(r.person, r.name), ES.fmt(r.n)])),
    interests: (rows) => table([ES.t('col.org'), ES.t('col.function'), ES.t('col.paid')], rows.map(r =>
      [ES.esc(r.organisation), ES.esc(r.function || ''), r.paid === 'true' ? ES.t('person.interests.paid') : r.paid === 'false' ? ES.t('person.interests.unpaid') : ''])),
    relations: (rows) => table([ES.t('col.relation'), ES.t('col.name')], rows.map(r => [ES.t('relation.' + r.relation),
      r.person ? ES.personLink(r.person, r.name) : `<a href="${ES.esc(r.other)}" target="_blank" rel="noopener">${ES.esc(r.label)}</a> ↗`])),
  };

  function draw(p) {
    const el = document.getElementById(p.key + 'Panel');
    if (!el) return;
    /* Books are announced while loading; the other panels appear only if there is something to show. */
    const pending = p.tabs.some(t => !t.rows && !t.error);
    el.hidden = p.key !== 'books' && !p.tabs.some(t => t.rows && t.rows.length);
    if (!p.chosen) { const i = p.tabs.findIndex(t => t.rows && t.rows.length); if (i >= 0) p.active = i; }
    const t = p.tabs[p.active], rows = t.rows;
    const count = (x) => x.rows ? ` ${ES.fmt(x.rows.length)}` : '';
    el.querySelector('.live-tabs').innerHTML = p.tabs.map((x, i) =>
      `<button type="button" data-i="${i}" aria-pressed="${i === p.active}">${x.name}${count(x)}</button>`).join('');
    el.querySelectorAll('.live-tabs button').forEach(b => b.onclick = () => { p.active = +b.dataset.i; p.chosen = true; p.all = false; draw(p); });
    const box = el.querySelector('.live-rows');
    if (t.error) box.innerHTML = `<p class="empty">${ES.t('person.live.error', { s: t.name })}</p>`;
    else if (!rows) ES.loading(box);
    else if (!rows.length) box.innerHTML = `<p class="empty">${pending ? ES.t('common.loading') : ES.t('person.live.none', { s: t.name })}</p>`;
    else {
      const shown = p.all ? rows : rows.slice(0, SHORT);
      box.innerHTML = ROWS[t.kind || 'documents'](shown) +
        (shown.length < rows.length ? `<button type="button" class="btn btn-sm live-more">${ES.t('person.live.all', { n: ES.fmt(rows.length) })}</button>` : '');
      const more = box.querySelector('.live-more');
      if (more) more.onclick = () => { p.all = true; draw(p); };
    }
    el.querySelector('.note').textContent = ES.t(`person.${p.key}.note`);
    ES.queryBox(el.querySelector('.live-query'), queryOf(t));
  }

  /* The other endpoints sometimes refuse a single request, so there is one more try after a pause. */
  const ask = (query) => ES.sparql(query).catch(() => new Promise(r => setTimeout(r, 4000)).then(() => ES.sparql(query)));
  const load = (p, t) => ask(queryOf(t))
    /* An aggregate without any solution still returns one empty row; undated titles go to the end. */
    .then(r => t.pick ? t.pick(r) : r.filter(x => x.doc || x.person || x.mandate))
    .then(r => t.pick ? r : [...new Map(r.map(x => [x.doc || x.person || x.mandate, x])).values()])   /* a title can have two citations */
    .then(r => { const dated = (x) => /^\d{4}/.test(x.year || ''); t.rows = t.kind || t.pick ? r : [...r.filter(dated), ...r.filter(x => !dated(x)).map(x => ({ ...x, year: '' }))]; t.error = false; })
    .catch(e => { console.error(e); t.error = true; })
    .then(() => {
      draw(p);
      const el = follow && document.getElementById(follow.key + 'Panel');
      if (el && !el.hidden) el.scrollIntoView({ behavior: 'instant' });
    });

  const facts = (rows) => {
    const years = (k) => [...new Set(rows.filter(x => x.relation === k && x.year).map(x => String(+x.year)))];
    const self = rows.filter(x => x.relation === 'self');
    return { item: (self[0] || {}).other, names: self.map(x => x.label), name: (relations('self')(rows.map(x => ({ ...x, name: '' })))[0] || {}).label, born: years('born'), died: years('died'),
      place: relations('birthplace')(rows)[0], kin: relations('father', 'mother', 'parent', 'spouse', 'child', 'sibling', 'relative')(rows) };
  };
  let started = false, follow = null;
  return {
    /* every federated query of the person page as text, for the overview of federated queries */
    queries: () => ({ ...Q, wikidata: wikidata(), schools: schools(), articles: articles(), coauthors, interests: interests(), interestsWikidata: interestsWikidata() }),
    html: () => PANELS.map(p => `<div class="panel live" id="${p.key}Panel"${p.key === 'books' ? '' : ' hidden'}>
      <div class="live-head"><h2>${ES.t('person.' + p.key)}</h2><div class="seg live-tabs"></div></div>
      <div class="live-rows"></div><p class="note"></p><div class="live-query"></div></div>`).join(''),
    mount() {
      PANELS.forEach(draw);
      const all = PANELS.flatMap(p => p.tabs.map(t => [p, t]));
      /* Everything except IdRef is found through the Wikidata item, so it waits for the check of the item. */
      const checked = has.wikidata ? ask(wikidata()).then(r => has.onWikidata(facts(r))).catch(e => { console.error(e); return true; }) : Promise.resolve(true);
      checked.then(ok => ok && has.wikidata && ask(schools()).then(r => has.onSchools(studies(r), schools()))).catch(console.error);
      if (started) {   /* after a change of language: LINDAS and Wikidata have texts per language */
        checked.then(ok => ok && all.filter(([, t]) => typeof t.query === 'function').forEach(([p, t]) => load(p, t)));
        return;
      }
      started = true;
      const verdict = checked.then(ok => {
        if (ok) return;
        PANELS.forEach(p => {
          p.tabs = p.tabs.filter(t => t.source === 'idref' || t.source === 'lindas'); p.active = 0;
          if (!p.tabs.length) document.getElementById(p.key + 'Panel')?.remove();
        });
        PANELS.splice(0, PANELS.length, ...PANELS.filter(p => p.tabs.length));
        PANELS.forEach(draw);
      });
      const queue = {};
      all.forEach(([p, t]) => { queue[t.source] = (queue[t.source] || (/^(idref|lindas)$/.test(t.source) ? Promise.resolve() : verdict)).then(() => p.tabs.includes(t) ? load(p, t) : null); });
      /* keep the panel named in the address in view while panels above it appear, until the reader scrolls */
      follow = PANELS.find(p => location.hash === `#${p.key}Panel`);
      ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(e => addEventListener(e, () => { follow = null; }, { once: true, passive: true }));
    },
  };
};
