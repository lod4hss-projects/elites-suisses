/* Shared core: SPARQL client, helpers, header & footer. */
window.ES = window.ES || {};

/* ---------- SPARQL ---------- */
ES.ENDPOINT = 'https://swiss-elites.lod4hss.cloud/wisski/endpoint/default_wisski_distillery_adapter';
/* Public SPARQL editor: links for readers go here, not to the WissKI back office behind ES.ENDPOINT. */
ES.SPARQL_GUI = 'https://lod4hss.org/elites_suisses_data/triplexplo/matgui/index.html';
ES.GRAPH = 'https://swiss-elites.lod4hss.cloud/resource/';
ES.NS = 'https://elites-suisses.lod4hss.org/resource/';

ES.PREFIXES = `PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
PREFIX crm: <http://www.cidoc-crm.org/cidoc-crm/>
PREFIX sdh: <https://sdhss.org/ontology/core/>
PREFIX sdh-short: <https://sdhss.org/ontology/shortcuts/>
PREFIX sdh-slc: <https://sdhss.org/ontology/social-life-core/>
PREFIX sdh-sls: <https://sdhss.org/ontology/social-life-specific/>
PREFIX es: <https://elites-suisses.lod4hss.org/resource/>
`;

/* Extra prefixes for federated queries to IdRef / Sudoc (https://data.idref.fr/sparql). */
ES.IDREF_PREFIXES = `PREFIX aut: <http://id.loc.gov/vocabulary/relators/>
PREFIX bibo: <http://purl.org/ontology/bibo/>
PREFIX dc: <http://purl.org/dc/elements/1.1/>
PREFIX dcterms: <http://purl.org/dc/terms/>
`;

/* Build a full query: prefixes + FROM clause inserted before the first WHERE. */
ES.q = function (body) {
  return ES.PREFIXES + body.trim().replace(/\bWHERE\s*\{/i, `FROM <${ES.GRAPH}>\nWHERE {`);
};

const _cache = new Map();
ES.sparql = async function (body) {
  const query = ES.q(body);
  if (_cache.has(query)) return _cache.get(query);
  const p = fetch(ES.ENDPOINT + '?query=' + encodeURIComponent(query), {
    headers: { Accept: 'application/sparql-results+json' },
  }).then(r => {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).then(j => j.results.bindings.map(b => {
    const o = {};
    for (const k in b) o[k] = b[k].value;
    return o;
  }));
  _cache.set(query, p);
  p.catch(() => _cache.delete(query));
  return p;
};
ES.guiUrl = (query) => ES.SPARQL_GUI + '?endpoint=' + encodeURIComponent(ES.ENDPOINT) + '&query=' + encodeURIComponent(query);
ES.queryUrl = (body) => ES.guiUrl(ES.q(body));

/* Starting point for the general links to the SPARQL editor. */
ES.SAMPLE_QUERY = `
SELECT ?person ?name ?birth WHERE {
  ?person a crm:E21 ; sdh-short:P9 ?name .
  OPTIONAL { ?person sdh-short:P2 ?birth }
}
LIMIT 50`;

/* Escape a user string for use inside a SPARQL "..." literal. */
ES.lit = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\n\r]/g, ' ');

/* ---------- helpers ---------- */
ES.esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
ES.localId = (uri) => String(uri || '').replace(ES.NS, '');
ES.param = (k) => new URLSearchParams(location.search).get(k);
/* Site root, derived from where core.js is served (works from sub-folders and the 404 page). */
ES.ROOT = (document.currentScript && document.currentScript.src)
  ? new URL('../../', document.currentScript.src).href : './';
ES.abs = (path) => /^(https?:)?\/\//.test(path) ? path : ES.ROOT + path.replace(/^\.?\//, '');
ES.href = (path) => { const p = ES.abs(path); return p + (p.includes('?') ? '&' : '?') + 'lang=' + ES.lang; };
ES.personLink = (uri, label) => `<a href="${ES.href('person.html?id=' + encodeURIComponent(ES.localId(uri)))}">${ES.esc(label)}</a>`;
ES.orgLink = (uri, label) => `<a href="${ES.href('organisation.html?id=' + encodeURIComponent(ES.localId(uri)))}">${ES.esc(label)}</a>`;
ES.typeNo = (uri) => { const m = String(uri || '').match(/g-ty(\d+)$/); return m ? m[1] : null; };
ES.typeLabel = (uri) => { const n = ES.typeNo(uri); return n ? ES.t('type.' + n) : ES.t('type.none'); };
ES.isWoman = (g) => /gen1$/.test(g || '');
ES.genderPill = (g) => !g ? '' : ES.isWoman(g)
  ? `<span class="pill w">${ES.t('common.female')}</span>`
  : `<span class="pill m">${ES.t('common.male')}</span>`;
ES.year = (v) => (v && v !== '0') ? v : '';
ES.life = (b, d) => { b = ES.year(b); d = ES.year(d); return b || d ? `${b || '?'}${d ? '–' + d : (b ? '–' : '')}` : ''; };
ES.unilUrl = (uri) => { const m = ES.localId(uri).match(/^p(\d+)$/); return m ? `https://elitessuisses.unil.ch/p/${m[1]}` : null; };
/* Name of the authority behind an owl:sameAs target (Wikidata, IdRef, otherwise the host) and its identifier. */
ES.authority = (uri) => {
  let m;
  if ((m = uri.match(/wikidata\.org\/(?:entity|wiki)\/(Q\d+)/))) return { uri, key: 'wikidata', name: 'Wikidata', id: m[1] };
  if ((m = uri.match(/idref\.fr\/(\d{8}[\dX])/))) return { uri, key: 'idref', name: 'IdRef', id: m[1] };
  if ((m = uri.match(/politics\.ld\.admin\.ch\/person\/(\d+)/))) return { uri, key: 'lindas', name: 'LINDAS', id: m[1] };
  if ((m = uri.match(/datos\.bne\.es\/resource\/(XX\d+)/))) return { uri, key: 'bne', name: 'BNE', id: m[1] };
  return { uri, key: '', name: uri.replace(/^https?:\/\//, '').split('/')[0], id: '' };
};
/* Space-separated GROUP_CONCAT of owl:sameAs targets → authorities, Wikidata first. */
ES.authorities = (uris) => (uris || '').split(' ').filter(Boolean).map(ES.authority)
  .sort((a, b) => (b.key === 'wikidata') - (a.key === 'wikidata') || a.uri.localeCompare(b.uri));
/* ---------- comparing names: "Geer, de-Krieg, Carl Frédéric" with "Carl Frédéric de Geer" ---------- */
const PARTICLES = new Set(['von', 'van', 'de', 'du', 'des', 'di', 'del', 'della', 'der', 'la', 'le', 'zu', 'zur', 'und', 'et', 'dit', 'the', 'of']);
ES.words = (s) => String(s || '').toLowerCase().replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[ao]e|ue/g, m => m[0]).split(/[^a-z]+/).filter(w => w.length > 1 && !PARTICLES.has(w));
ES.similar = (a, b) => {   /* at most one difference in five letters */
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > Math.max(a.length, b.length) / 5) return false;
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length] <= Math.max(a.length, b.length) / 5;
};
const nameParts = (name) => { const i = name.lastIndexOf(','); return i < 0 ? [name, ''] : [name.slice(0, i), name.slice(i + 1)]; };
/* Does a word of our family name occur in one of the labels? Also "Jean-maire" in "Jeanmaire". */
ES.sameFamilyName = (name, labels) => {
  const family = ES.words(nameParts(name)[0]), whole = family.join('');
  return !family.length || labels.some(l => { const w = ES.words(l); return family.some(f => w.some(x => ES.similar(f, x))) || (whole.length > 3 && w.join('').includes(whole)); });
};
/* The same person: the family name fits and the first given name, or any given name (for a father, "Jakob Heinrich" is "Heinrich"). */
ES.sameName = (name, label, any = false) => {
  const given = ES.words(nameParts(name)[1]).slice(0, any ? undefined : 1), w = ES.words(label);
  return ES.sameFamilyName(name, [label]) && (!given.length || given.some(g => w.some(x => ES.similar(g, x) || (Math.min(g.length, x.length) > 2 && (x.startsWith(g) || g.startsWith(x))))));
};
/* The same school: "Universität Bern" is "Université de Berne" and "University of Bern"; labels holds its names in several languages.
   Words that tell two schools of one town apart must occur in both names. */
const SCHOOL = { universite: 'univ', universitat: 'univ', university: 'univ', universita: 'univ', ecole: 'school', hochschule: 'school', haute: 'school', scuola: 'school',
  eidgenossische: 'federal', federale: 'federal', technische: 'tech', technischen: 'tech', technology: 'tech', technical: 'tech', technique: 'tech', technologie: 'tech', polytechnique: 'tech', polytechnic: 'tech',
  institute: 'institut', freie: 'free', libre: 'free', padagogische: 'teachers', pedagogique: 'teachers', catholique: 'catholic', katholische: 'catholic', hopital: 'hospital', hospitalier: 'hospital', spital: 'hospital',
  universitatsspital: 'hospital', musik: 'music', musique: 'music', brisgau: 'breisgau' };
const APART = /^(school|institut|tech|free|teachers|catholic|pontifical|hospital|music|applied|state|normal[ea]?|business|law|gymnasium|college|breisgau|brisgovia|[ivx]+|\d+)$/;
const schoolWords = (s) => new Set(String(s || '').replace(/\([^)]*\)/g, ' ').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .split(/[^a-z0-9]+/).filter(w => w && !PARTICLES.has(w) && !/^(d|l|a|in|im|am|en|degli|studi)$/.test(w)).map(w => SCHOOL[w] || w));
ES.sameSchool = (name, labels) => {
  const own = [...schoolWords(name)];
  if (!own.some(w => !Object.values(SCHOOL).includes(w))) return false;
  return labels.some(l => {
    const w = schoolWords(l);
    return own.every(x => w.has(x)) && [...w].every(x => !APART.test(x) || own.includes(x));
  });
};
ES.debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

ES.loading = (el) => { el.innerHTML = `<div class="status"><span class="spinner"></span>${ES.t('common.loading')}</div>`; };
ES.fail = (el, err) => { console.error(err); el.innerHTML = `<div class="status error">${ES.t('common.error')}</div>`; };

/* "SPARQL query" disclosure under a chart / table */
ES.queryBox = function (el, body) {
  if (!el) return;
  el.innerHTML = `<details class="sparql"><summary>${ES.t('common.showQuery')}</summary>
    <pre><code>${ES.esc(ES.q(body))}</code></pre>
    <a class="btn btn-sm" href="${ES.queryUrl(body)}" target="_blank" rel="noopener">${ES.t('common.runQuery')} ↗</a></details>`;
};

/* tooltip */
ES.tip = (() => {
  let el;
  const ensure = () => { if (!el) { el = document.createElement('div'); el.className = 'tooltip'; document.body.appendChild(el); } return el; };
  return {
    show(html, ev) { const t = ensure(); t.innerHTML = html; t.style.opacity = 1; this.move(ev); },
    move(ev) { if (!el) return; const x = Math.min(ev.clientX + 14, innerWidth - el.offsetWidth - 8); el.style.left = x + 'px'; el.style.top = (ev.clientY + 14) + 'px'; },
    hide() { if (el) el.style.opacity = 0; },
  };
})();

/* ---------- layout ---------- */
const NAV = [
  ['index.html', 'nav.home'],
  ['description.html', 'nav.description'],
  ['visualisations.html', 'nav.viz'],
  ['persons.html', 'nav.persons'],
  ['organisations.html', 'nav.orgs'],
  ['federation.html', 'nav.federation'],
];

ES.renderHeader = function () {
  const here = (location.pathname.split('/').pop() || 'index.html');
  const section = document.body.dataset.section || here;
  const h = document.createElement('header');
  h.className = 'site-header';
  h.innerHTML = `
  <a class="skip-link" href="#main" data-i18n="nav.skip"></a>
  <div class="container header-inner">
    <a class="brand" href="${ES.abs('index.html')}" data-nav>
      <span class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke-width="1.6">
          <path d="M5 17 L12 6 L19 15" stroke="#94d2e1"/><path d="M12 6 L12 19" stroke="#e193d2"/>
          <circle cx="5" cy="17" r="2.3" fill="#fff" stroke="none"/><circle cx="12" cy="6" r="2.3" fill="#e193d2" stroke="none"/>
          <circle cx="19" cy="15" r="2.3" fill="#94d2e1" stroke="none"/><circle cx="12" cy="19" r="1.8" fill="#fff" stroke="none"/>
        </svg>
      </span>
      <span class="brand-text"><span class="brand-title" data-i18n="site.title"></span><span class="brand-sub">OBELIS · LOD</span></span>
    </a>
    <button class="nav-toggle" aria-expanded="false" aria-controls="main-nav"><span data-i18n="nav.menu"></span></button>
    <nav class="main-nav" id="main-nav" aria-label="Main">
      ${NAV.map(([href, key]) => `<a href="${ES.abs(href)}" data-nav data-i18n="${key}"${href === section ? ' aria-current="page"' : ''}></a>`).join('')}
      <div class="lang-switch" role="group" aria-label="Language">
        ${ES.LANGS.map(l => `<button type="button" data-lang="${l}" aria-pressed="${l === ES.lang}">${l.toUpperCase()}</button>`).join('')}
      </div>
    </nav>
  </div>`;
  document.body.prepend(h);
  h.querySelectorAll('.lang-switch button').forEach(b => b.addEventListener('click', () => ES.setLang(b.dataset.lang)));
  const tog = h.querySelector('.nav-toggle'), nav = h.querySelector('.main-nav');
  tog.addEventListener('click', () => { const o = nav.classList.toggle('open'); tog.setAttribute('aria-expanded', o); });
};

ES.renderFooter = function () {
  const f = document.createElement('div');
  f.innerHTML = `
  <section class="partners" aria-labelledby="coop-label">
    <div class="container">
      <span class="eyebrow" id="coop-label" data-i18n="footer.coop"></span>
      <div class="partner-logos">
        <a href="https://www.unil.ch/obelis" target="_blank" rel="noopener" title="UNIL · OBELIS – Swiss Elite Observatory">
          <img src="${ES.ROOT}assets/img/logos/unil-obelis.png" alt="UNIL – OBELIS, The Swiss Elite Observatory"></a>
        <a href="https://www.epfl.ch/schools/cdh/fr/" target="_blank" rel="noopener" title="EPFL – Collège des Humanités">
          <img src="${ES.ROOT}assets/img/logos/epfl-cdh.png" alt="EPFL – Collège des Humanités"></a>
        <a class="dsl" href="https://www.dsl.unibe.ch/" target="_blank" rel="noopener" title="Data Science Lab, University of Bern">
          <img src="${ES.ROOT}assets/img/logos/unibe.svg" alt="Universität Bern"><span>Data Science<br>Lab</span></a>
        <a href="https://dhbern.github.io/" target="_blank" rel="noopener" title="Digital Humanities Center, University of Bern">
          <img src="${ES.ROOT}assets/img/logos/dh-unibe.png" alt="Digital Humanities, University of Bern"></a>
      </div>
    </div>
  </section>
  <footer class="site-footer">
    <div class="container footer-main">
      <div>
        <h4 data-i18n="site.title"></h4>
        <p data-i18n="footer.about"></p>
      </div>
      <div>
        <h4 data-i18n="footer.site"></h4>
        <ul>${NAV.map(([href, key]) => `<li><a href="${ES.abs(href)}" data-nav data-i18n="${key}"></a></li>`).join('')}</ul>
      </div>
      <div>
        <h4 data-i18n="footer.data"></h4>
        <ul>
          <li><a href="${ES.queryUrl(ES.SAMPLE_QUERY)}" target="_blank" rel="noopener" data-i18n="footer.endpoint"></a></li>
          <li><a href="https://elitessuisses.unil.ch" target="_blank" rel="noopener" data-i18n="footer.original"></a></li>
          <li><a href="https://ontome.net/project/269" target="_blank" rel="noopener" data-i18n="footer.ontome"></a></li>
          <li><a href="https://github.com/lod4hss-projects/elites-suisses" target="_blank" rel="noopener" data-i18n="footer.repo"></a></li>
        </ul>
      </div>
    </div>
    <div class="container footer-bottom">
      <span data-i18n="footer.licence"></span>
      <span>LOD4HSS · LESSH — <span data-i18n="footer.experimental"></span></span>
    </div>
  </footer>`;
  document.body.append(...f.children);
};

/* keep ?lang on internal navigation links */
ES.syncNavLinks = function () {
  document.querySelectorAll('a[data-nav]').forEach(a => {
    const u = new URL(a.href);   /* browser-resolved; keep existing query, set lang */
    u.searchParams.set('lang', ES.lang);
    a.setAttribute('href', u.href);
  });
};

ES.init = function (pageInit) {
  ES.renderHeader();
  ES.renderFooter();
  ES.applyI18n();
  ES.syncNavLinks();
  document.addEventListener('es:lang', ES.syncNavLinks);
  if (pageInit) pageInit();
};
