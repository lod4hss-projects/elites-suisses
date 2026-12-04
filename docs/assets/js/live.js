/* Panels of the person page that are filled by federated queries (IdRef/Sudoc, DNB, LINDAS, Wikidata).

   ES.live(id, { idref, wikidata, parliament, onBirthplace }) returns { html, mount }: html is the markup of the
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

  /* Three endpoints: our graph knows the Wikidata item, Wikidata the number of the member of parliament,
     and LINDAS the interests. The address must be built inside the SERVICE block, otherwise LINDAS returns everyone. */
  const interests = () => `PREFIX schema: <http://schema.org/>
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

  /* One query for three panels and the birthplace: relatives, advisors and students, awards, memberships and archives.
     QLever mirrors Wikidata; the Wikidata Query Service itself refuses requests from our endpoint. */
  const wikidata = () => `PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
# Relatives, doctoral advisors and students, awards, memberships, archives and birthplace, from Wikidata through QLever
SELECT DISTINCT ?relation ?other ?label ?general ?person ?name WHERE {
  ${P} owl:sameAs ?item .
  FILTER(CONTAINS(STR(?item), "wikidata.org"))
  SERVICE <https://qlever.dev/api/wikidata> {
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
    OPTIONAL { ?other rdfs:label ?label . FILTER(LANG(?label) = "${ES.lang}") }
    OPTIONAL { ?other rdfs:label ?general . FILTER(LANG(?general) IN ("mul", "en")) }
  }
  OPTIONAL { ?person owl:sameAs ?other ; a crm:E21 ; sdh-short:P9 ?name }
}`;
  /* Each person or thing once per panel group; "parent" only if it is not known whether father or mother. */
  const relations = (...keep) => (rows) => [...new Map(rows.filter(r => keep.includes(r.relation)
      && !(r.relation === 'parent' && rows.some(x => x.other === r.other && /^(father|mother)$/.test(x.relation))))
    .map(r => [r.relation + r.other, { ...r, label: r.name || r.label || r.general || r.other.split('/').pop() }])).values()]
    .sort((a, b) => keep.indexOf(a.relation) - keep.indexOf(b.relation) || a.label.localeCompare(b.label, ES.lang));

  const PANELS = [
    { key: 'books', tabs: [
      { name: 'Sudoc', source: 'idref', query: sudoc('Books written by the person', '?doc aut:aut ?idRef ; a bibo:Book') },
      { name: 'DNB', source: 'wikidata', query: dnb('Titles written by the person', '{ ?doc aut:aut ?gnd } UNION { ?doc dcterms:creator ?gnd }') }] },
    { key: 'about', tabs: [
      { name: 'Sudoc', source: 'idref', query: sudoc('Literature about the person', '?doc dcterms:subject ?idRef') },
      { name: 'DNB', source: 'wikidata', query: dnb('Literature about the person', '?doc dcterms:subject ?gnd .') }] },
    { key: 'theses', tabs: [
      { name: 'Sudoc', source: 'idref', query: sudoc('Theses supervised by the person', '?doc aut:ths ?idRef') }] },
    { key: 'kin', tabs: [{ name: 'Wikidata', source: 'wiki', query: wikidata, kind: 'relations', pick: relations('father', 'mother', 'parent', 'spouse', 'child', 'sibling', 'relative') }] },
    { key: 'academic', tabs: [{ name: 'Wikidata', source: 'wiki', query: wikidata, kind: 'relations', pick: relations('advisor', 'student') }] },
    { key: 'coauthors', tabs: [{ name: 'Sudoc', source: 'idref', query: coauthors, kind: 'persons' }] },
    { key: 'interests', tabs: [{ name: 'LINDAS', source: 'parliament', query: interests, kind: 'interests' }] },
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
    .then(r => { if (t.source === 'wiki' && has.onBirthplace) has.onBirthplace(relations('birthplace')(r)[0]); return r; })
    /* An aggregate without any solution still returns one empty row; undated titles go to the end. */
    .then(r => t.pick ? t.pick(r) : r.filter(x => x.doc || x.person || x.mandate))
    .then(r => t.pick ? r : [...new Map(r.map(x => [x.doc || x.person || x.mandate, x])).values()])   /* a title can have two citations */
    .then(r => { const dated = (x) => /^\d{4}/.test(x.year || ''); t.rows = t.kind ? r : [...r.filter(dated), ...r.filter(x => !dated(x)).map(x => ({ ...x, year: '' }))]; t.error = false; })
    .catch(e => { console.error(e); t.error = true; })
    .then(() => {
      draw(p);
      const el = follow && document.getElementById(follow.key + 'Panel');
      if (el && !el.hidden) el.scrollIntoView({ behavior: 'instant' });
    });

  let started = false, follow = null;
  return {
    html: () => PANELS.map(p => `<div class="panel live" id="${p.key}Panel"${p.key === 'books' ? '' : ' hidden'}>
      <div class="live-head"><h2>${ES.t('person.' + p.key)}</h2><div class="seg live-tabs"></div></div>
      <div class="live-rows"></div><p class="note"></p><div class="live-query"></div></div>`).join(''),
    mount() {
      PANELS.forEach(draw);
      if (started) {   /* after a change of language: LINDAS and Wikidata have texts per language */
        PANELS.forEach(p => p.tabs.filter(t => typeof t.query === 'function').forEach(t => load(p, t)));
        return;
      }
      started = true;
      const queue = {};
      PANELS.forEach(p => p.tabs.forEach(t => { queue[t.source] = (queue[t.source] || Promise.resolve()).then(() => load(p, t)); }));
      /* keep the panel named in the address in view while panels above it appear, until the reader scrolls */
      follow = PANELS.find(p => location.hash === `#${p.key}Panel`);
      ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(e => addEventListener(e, () => { follow = null; }, { once: true, passive: true }));
    },
  };
};
