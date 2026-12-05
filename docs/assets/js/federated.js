/* Federated queries used by more than one page: the charts, the page of an organisation and the overview of federated queries.
   The queries of the person page are in live.js. */
window.ES = window.ES || {};

ES.FED = {
  /* Places of birth for persons without one in our graph */
  mapWiki: () => `PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
# Federated query: birthplaces from Wikidata (P19, through QLever) for persons whose birthplace our graph does not know
SELECT ?place (SAMPLE(?name) AS ?label) (SAMPLE(?coordinates) AS ?point) ?generation (COUNT(DISTINCT ?person) AS ?n) WHERE {
  {
    SELECT ?item ?place ?name ?coordinates WHERE {
      SERVICE <https://qlever.dev/api/wikidata> {
        ?item wdt:P6231 ?number ; wdt:P19 ?place .
        ?place wdt:P625 ?coordinates .
        OPTIONAL { ?place rdfs:label ?local . FILTER(LANG(?local) = "${ES.lang}") }
        OPTIONAL { ?place rdfs:label ?general . FILTER(LANG(?general) = "en") }
        BIND(COALESCE(?local, ?general) AS ?name)
      }
    }
  }
  ?person owl:sameAs ?item ; sdh-short:P2 ?year .
  FILTER(?year > 0)
  FILTER NOT EXISTS { ?birth crm:P98 ?person ; sdh:P6 ?own }
  BIND(IF(?year < 1801, 1775, IF(?year > 1975, 1976, 1801 + 25 * FLOOR((?year - 1801) / 25))) AS ?generation)
}
GROUP BY ?place ?generation`,
  /* IdRef cuts off large answers without an error, so the persons are restricted to one body first. */
  books: (body) => `${ES.IDREF_PREFIXES}
# Federated query: books written by the members of a federal body, from Sudoc through IdRef
# es:g80 Federal Council · es:g81 Council of States · es:g79 National Council
SELECT ?person ?name (COUNT(DISTINCT ?book) AS ?n) WHERE {
  {
    SELECT DISTINCT ?person ?name ?idRef WHERE {
      ?m sdh-slc:P2 es:${body} ; sdh-slc:P1 ?person .
      ?person sdh-short:P9 ?name ; owl:sameAs ?idRef .
      FILTER(CONTAINS(STR(?idRef), "idref.fr"))
    }
  }
  SERVICE <https://data.idref.fr/sparql> {
    ?book aut:aut ?idRef ; a bibo:Book .
  }
}
GROUP BY ?person ?name
ORDER BY DESC(?n) ?name
LIMIT 20`,
  academic: `PREFIX wdt: <http://www.wikidata.org/prop/direct/>
# Federated query: doctoral advisors and students who are both in our graph, from Wikidata through QLever
# P184 doctoral advisor · P185 doctoral student · P6231 identifier of the Swiss elites database
SELECT DISTINCT ?advisor ?advisorName ?student ?studentName WHERE {
  {
    SELECT DISTINCT ?a ?s WHERE {
      SERVICE <https://qlever.dev/api/wikidata> {
        ?a wdt:P6231 ?idA . ?s wdt:P6231 ?idS .
        { ?s wdt:P184 ?a } UNION { ?a wdt:P185 ?s }
      }
    }
  }
  ?advisor owl:sameAs ?a ; sdh-short:P9 ?advisorName .
  ?student owl:sameAs ?s ; sdh-short:P9 ?studentName .
}`,
  kin: `PREFIX wdt: <http://www.wikidata.org/prop/direct/>
# Federated query: family relations between two persons of our graph, from Wikidata through QLever
# P22 father · P25 mother · P40 child · P26 spouse · P3373 sibling · P1038 relative · P6231 identifier of the Swiss elites database
SELECT DISTINCT ?relation ?a ?aName ?b ?bName WHERE {
  {
    SELECT DISTINCT ?x ?y ?relation WHERE {
      SERVICE <https://qlever.dev/api/wikidata> {
        ?x wdt:P6231 ?idX . ?y wdt:P6231 ?idY .
        { { ?x wdt:P40 ?y } UNION { ?y wdt:P22 ?x } UNION { ?y wdt:P25 ?x } BIND("parent" AS ?relation) }
        UNION { ?x wdt:P26 ?y . BIND("spouse" AS ?relation) }
        UNION { ?x wdt:P3373 ?y . BIND("sibling" AS ?relation) }
        UNION { ?x wdt:P1038 ?y . BIND("relative" AS ?relation) }
      }
    }
  }
  ?a owl:sameAs ?x ; sdh-short:P9 ?aName .
  ?b owl:sameAs ?y ; sdh-short:P9 ?bName .
}`,

  /* Commercial register on LINDAS. The links were compiled by hand, see scripts/check_zefix.py. */
  register: (zefix) => `PREFIX schema: <http://schema.org/>
# Entry of the company in the commercial register (Zefix), from LINDAS
SELECT ?legalName ?uid ?form ?street ?postcode ?place ?purpose WHERE {
  SERVICE <https://ld.admin.ch/query> {
    GRAPH <https://lindas.admin.ch/foj/zefix> {
      <https://register.ld.admin.ch/zefix/company/${zefix}> schema:legalName ?legalName ;
        schema:identifier ?id ; schema:additionalType ?type ; schema:address ?address .
      ?id schema:name "CompanyUID" ; schema:value ?uid .
      ?address schema:addressLocality ?place .
      OPTIONAL { ?address schema:streetAddress ?street }
      OPTIONAL { ?address schema:postalCode ?postcode }
      OPTIONAL { <https://register.ld.admin.ch/zefix/company/${zefix}> schema:description ?purpose }
    }
    OPTIONAL { ?type schema:name ?form . FILTER(LANG(?form) = "${ES.lang === 'fr' ? 'fr' : 'de'}") }
  }
}
LIMIT 1`,
};
