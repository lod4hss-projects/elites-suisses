/* Reception in Spain and Latin America: the records of the Biblioteca Nacional de España (BNE) that name a person.
   The records are in the named graph ES.BNE_GRAPH (docs/data/bne_reception.ttl, built by scripts/bne_reception.py);
   the person is linked to the BNE by owl:sameAs (docs/data/bne_links.ttl). Until both are imported, the query
   returns nothing and the section stays hidden.

   ES.bne(id) returns { load(), html(), mount(el) }: load() asks the endpoint once, html() renders the panel in the
   current language (empty string if there are no records), mount() wires the "show all" buttons. */
window.ES = window.ES || {};

ES.BNE_GRAPH = 'https://swiss-elites.lod4hss.cloud/bne/';
ES.BNE_DOI = 'https://doi.org/10.5281/zenodo.24368266';
ES.BNE_ROLES = ['author', 'contributor', 'subject'];
const BNE_SHOWN = 6;   /* records per group before "show all" */

/* MARC language codes of the BNE → ISO 639-1, for Intl.DisplayNames */
const MARC = { spa: 'es', fre: 'fr', ger: 'de', eng: 'en', ita: 'it', cat: 'ca', por: 'pt', lat: 'la', baq: 'eu', glg: 'gl',
  dut: 'nl', rus: 'ru', pol: 'pl', gre: 'el', grc: 'grc', heb: 'he', jpn: 'ja', chi: 'zh', ara: 'ar', swe: 'sv', dan: 'da', roh: 'rm' };

ES.bneQuery = (id) => `
PREFIX bne: <https://datos.bne.es/def/>
PREFIX dcterms: <http://purl.org/dc/terms/>
# Records of the Biblioteca Nacional de España that name the person as author, contributor or subject
SELECT ?record ?role ?title ?date ?place ?publisher ?language FROM <${ES.BNE_GRAPH}> WHERE {
  es:${id} owl:sameAs ?bne .
  FILTER(STRSTARTS(STR(?bne), "https://datos.bne.es/resource/XX"))
  VALUES (?link ?role) { (bne:OP3003 "author") (bne:OP3006 "contributor") (bne:OP3008 "subject") }
  ?record ?link ?bne .
  OPTIONAL { ?record bne:P3002 ?title }
  OPTIONAL { ?record bne:P3006 ?date }
  OPTIONAL { ?record bne:P3003 ?place }
  OPTIONAL { ?record bne:P3001 ?publisher }
  OPTIONAL { ?record dcterms:language ?language }
}`;

/* "Seis estudios de psicología /" → "Seis estudios de psicología"; "[Barcelona]" → "Barcelona" */
const clean = (s) => String(s || '').replace(/\s*[/:;,=.]+\s*$/, '').replace(/^\[|\]$/g, '').trim();
const yearOf = (s) => { const m = String(s || '').match(/1[5-9]\d\d|20\d\d/); return m ? +m[0] : null; };

ES.bne = function (id) {
  let records = null, query = ES.bneQuery(id);
  const open = new Set();

  /* one row per record and role; places and publishers may come several times */
  function collect(rows) {
    const by = new Map();
    rows.forEach(r => {
      const key = r.record + ' ' + r.role;
      const e = by.get(key) || { uri: r.record, role: r.role, title: '', year: null, date: '', places: new Set(), publishers: new Set(), language: '' };
      if (r.title && !e.title) e.title = clean(r.title);
      if (r.date && !e.date) { e.date = clean(r.date); e.year = yearOf(r.date); }
      if (r.place) e.places.add(clean(r.place));
      if (r.publisher) e.publishers.add(clean(r.publisher));
      if (r.language && !e.language) e.language = r.language.split('/').pop();
      by.set(key, e);
    });
    return [...by.values()];
  }

  function languageName(code) {
    const iso = MARC[code];
    try { return iso ? new Intl.DisplayNames([ES.lang], { type: 'language' }).of(iso) : code; } catch (e) { return code; }
  }

  function row(e) {
    const where = [[...e.publishers].filter(Boolean).join(', '), [...e.places].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
    return `<li><span class="bne-year">${e.year || ES.esc(e.date) || '–'}</span>
      <span><a href="${ES.esc(e.uri)}" target="_blank" rel="noopener">${ES.esc(e.title || ES.t('person.bne.untitled'))}</a>
      ${where ? `<br><small class="source">${ES.esc(where)}</small>` : ''}</span>
      <span>${e.language ? `<span class="pill">${ES.esc(languageName(e.language))}</span>` : ''}</span></li>`;
  }

  function group(role, list) {
    if (!list.length) return '';
    list.sort((a, b) => (a.year || 9999) - (b.year || 9999) || a.title.localeCompare(b.title));
    const all = open.has(role), shown = all ? list : list.slice(0, BNE_SHOWN);
    return `<h3>${ES.t('person.bne.' + role)} <span class="pill">${list.length}</span></h3>
      <ul class="bne-list">${shown.map(row).join('')}</ul>
      ${list.length > BNE_SHOWN ? `<button type="button" class="btn btn-sm" data-bne-role="${role}">${all ? ES.t('person.bne.less') : ES.t('person.bne.more', { n: list.length })}</button>` : ''}`;
  }

  return {
    async load() {
      if (records) return records;
      records = collect(await ES.sparql(query));
      return records;
    },
    html() {
      if (!records || !records.length) return '';
      const uris = new Set(records.map(r => r.uri));
      const spanish = new Set(records.filter(r => r.language === 'spa').map(r => r.uri));
      const count = (role) => records.filter(r => r.role === role).length;
      return `<div class="panel" id="bne"><h2>${ES.t('person.bne.title')} <span class="pill">${uris.size}</span></h2>
        <p>${ES.t('person.bne.summary', { n: uris.size, a: count('author'), c: count('contributor'), s: count('subject'), es: spanish.size })}</p>
        ${ES.BNE_ROLES.map(role => group(role, records.filter(r => r.role === role))).join('')}
        <p class="note">${ES.t('person.bne.source', { doi: ES.BNE_DOI })}</p>
        <div id="bneQuery"></div></div>`;
    },
    mount(el) {
      if (!el) return;
      el.querySelectorAll('[data-bne-role]').forEach(b => b.addEventListener('click', () => {
        const role = b.dataset.bneRole;
        open.has(role) ? open.delete(role) : open.add(role);
        el.innerHTML = this.html();
        this.mount(el);
      }));
      const box = el.querySelector('#bneQuery');
      if (box) ES.queryBox(box, query);
    },
  };
};
