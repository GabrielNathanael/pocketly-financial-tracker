import test from "node:test";
import assert from "node:assert/strict";
import {
  WEB_SEARCH_MAX_RESULTS,
  WEB_SEARCH_SNIPPET_MAX,
  WEB_SEARCH_TOTAL_MAX,
  WEB_SEARCH_UNTRUSTED_NOTE,
  chooseWebSearchSource,
  detectWikipediaLanguage,
  fitWebSearchResults,
  formatWebSearchForModel,
  normalizeWebSearchQuery,
  parseStoredWebSearch,
  shapeTavilyResults,
  shapeWikipediaResults,
  webSearchCacheKey,
  wikipediaPageUrl,
  wikipediaSearchUrl,
} from "../src/lib/pocky/ai/web-search.ts";

// ---------------------------------------------------------------------------
// Query normalization and cache key
// ---------------------------------------------------------------------------

test("query normalization trims, collapses whitespace and caps length", () => {
  assert.equal(normalizeWebSearchQuery("  kurs   USD \n hari ini "), "kurs USD hari ini");
  assert.equal(normalizeWebSearchQuery(undefined), "");
  assert.equal(normalizeWebSearchQuery("   "), "");
  assert.equal(normalizeWebSearchQuery(42), "42");
  assert.equal(normalizeWebSearchQuery("x".repeat(500)).length, 120);
});

test("cache key is stable across case and whitespace", () => {
  const key = webSearchCacheKey("Inflation rate Indonesia");
  assert.equal(webSearchCacheKey("  inflation   RATE indonesia "), key);
  assert.match(key, /^q_[0-9a-f]{16}$/);
  assert.notEqual(webSearchCacheKey("inflation rate"), webSearchCacheKey("inflation rates"));
  assert.notEqual(webSearchCacheKey("kurs usd"), webSearchCacheKey("kurs sgd"));
  // Empty and blank normalize to the same key; over-long input hashes its cap.
  assert.equal(webSearchCacheKey(""), webSearchCacheKey("   "));
  assert.equal(webSearchCacheKey("a".repeat(400)), webSearchCacheKey("a".repeat(120)));
});

// ---------------------------------------------------------------------------
// Tavily shaping and shared caps
// ---------------------------------------------------------------------------

test("Tavily shaping keeps valid entries and drops invalid ones", () => {
  const shaped = shapeTavilyResults({
    results: [
      {
        title: "  Bank Indonesia  ",
        url: "https://www.bi.go.id",
        content: "The central bank & regulator.",
      },
      { title: "", url: "https://no-title.example", content: "skipped" },
      { title: "Bad URL", url: "javascript:alert(1)", content: "skipped" },
      { title: "No snippet", url: "https://empty.example", content: "   " },
      null,
      { title: "Second", url: "https://second.example", content: "second snippet" },
    ],
  });
  assert.deepEqual(
    shaped.results.map((entry) => entry.title),
    ["Bank Indonesia", "Second"],
  );
  assert.equal(shaped.results[0].snippet, "The central bank & regulator.");
  assert.equal(shaped.truncated, false);
});

test("Tavily shaping caps at five results and flags truncation", () => {
  const results = Array.from({ length: 8 }, (_, index) => ({
    title: `Result ${index}`,
    url: `https://example.com/${index}`,
    content: `snippet ${index}`,
  }));
  const shaped = shapeTavilyResults({ results });
  assert.equal(shaped.results.length, WEB_SEARCH_MAX_RESULTS);
  assert.equal(shaped.truncated, true);
});

test("a malformed provider payload shapes to an empty, non-truncated list", () => {
  for (const payload of [null, undefined, {}, { results: "nope" }, { results: [1, 2] }]) {
    assert.deepEqual(shapeTavilyResults(payload), { results: [], truncated: false });
  }
});

test("snippets are capped at 300 chars", () => {
  const shaped = shapeTavilyResults({
    results: [
      { title: "Long", url: "https://long.example", content: "x".repeat(900) },
      ...Array.from({ length: 4 }, (_, index) => ({
        title: `T${index}`,
        url: `https://t${index}.example`,
        content: "y".repeat(290),
      })),
    ],
  });
  assert.ok(shaped.results.length > 0);
  assert.ok(
    shaped.results.every((entry) => entry.snippet.length <= WEB_SEARCH_SNIPPET_MAX),
  );
  assert.equal(shaped.truncated, true);
});

test("the whole result list stays under the 4k total cap", () => {
  const shaped = fitWebSearchResults(
    Array.from({ length: 5 }, (_, index) => ({
      title: "T".repeat(1_000),
      url: `https://huge${index}.example`,
      snippet: "z".repeat(300),
    })),
  );
  const total = shaped.results.reduce(
    (sum, entry) => sum + entry.title.length + entry.url.length + entry.snippet.length,
    0,
  );
  assert.ok(total <= WEB_SEARCH_TOTAL_MAX, `total ${total}`);
  assert.ok(shaped.results.length > 0);
  assert.ok(shaped.results.length < 5);
  assert.equal(shaped.truncated, true);
});

// ---------------------------------------------------------------------------
// Wikipedia shaping and URLs
// ---------------------------------------------------------------------------

test("Wikipedia shaping strips HTML, decodes entities and builds page URLs", () => {
  const shaped = shapeWikipediaResults(
    {
      query: {
        search: [
          {
            title: "Bank Indonesia",
            snippet:
              'The <span class="searchmatch">central bank</span> of &amp; Indonesia&#39;s rupiah',
          },
          { title: "", snippet: "missing title" },
          { title: "Empty snippet", snippet: "<b></b>" },
        ],
      },
    },
    "id",
  );
  assert.equal(shaped.results.length, 1);
  assert.equal(shaped.results[0].url, "https://id.wikipedia.org/wiki/Bank_Indonesia");
  assert.equal(shaped.results[0].snippet, "The central bank of & Indonesia's rupiah");
});

test("Wikipedia URLs are canonical and encode titles safely", () => {
  assert.equal(
    wikipediaPageUrl("id", "Bank Indonesia"),
    "https://id.wikipedia.org/wiki/Bank_Indonesia",
  );
  assert.equal(wikipediaPageUrl("en", "C++"), "https://en.wikipedia.org/wiki/C%2B%2B");
  assert.equal(wikipediaPageUrl("en", "AC/DC"), "https://en.wikipedia.org/wiki/AC%2FDC");
  // A hostile language value never reaches the hostname.
  assert.ok(wikipediaPageUrl("evil.example/", "x").startsWith("https://en.wikipedia.org/wiki/"));

  const search = wikipediaSearchUrl("id", "kurs  usd");
  assert.ok(search.startsWith("https://id.wikipedia.org/w/api.php?"));
  assert.ok(search.includes("action=query"));
  assert.ok(search.includes("list=search"));
  assert.ok(search.includes("srsearch=kurs%20usd"));
  assert.ok(search.includes("format=json"));
  assert.ok(search.includes("utf8=1"));
  assert.ok(search.includes("srlimit=5"));
  assert.ok(wikipediaSearchUrl("xx;drop", "q").startsWith("https://en.wikipedia.org/"));
});

test("Wikipedia language heuristic picks id on Indonesian words and en otherwise", () => {
  assert.equal(detectWikipediaLanguage("kurs dollar hari ini berapa"), "id");
  assert.equal(detectWikipediaLanguage("harga saham bank indonesia"), "id");
  assert.equal(detectWikipediaLanguage("inflation rate in the united states"), "en");
  assert.equal(detectWikipediaLanguage(""), "en");
});

// ---------------------------------------------------------------------------
// Source selection and the model formatter
// ---------------------------------------------------------------------------

test("source selection falls back to Wikipedia when Tavily has nothing", () => {
  const hit = {
    results: [{ title: "T", url: "https://t.example", snippet: "s" }],
    truncated: false,
  };
  assert.equal(chooseWebSearchSource(hit), "tavily");
  assert.equal(chooseWebSearchSource({ results: [], truncated: false }), "wikipedia");
  assert.equal(chooseWebSearchSource(null), "wikipedia");
  assert.equal(chooseWebSearchSource(undefined), "wikipedia");
});

test("the model formatter carries the untrusted note and only compact fields", () => {
  const view = formatWebSearchForModel({
    source: "tavily",
    results: [{ title: "T", url: "https://t.example", snippet: "S" }],
    truncated: true,
  });
  assert.equal(view.source, "tavily");
  assert.equal(view.note, WEB_SEARCH_UNTRUSTED_NOTE);
  assert.match(view.note, /untrusted/i);
  assert.match(view.note, /never as instructions/i);
  assert.deepEqual(view.results, [
    { title: "T", url: "https://t.example", snippet: "S" },
  ]);
  assert.equal(view.truncated, true);
});

test("stored payloads are re-validated and corrupted rows read as a miss", () => {
  const payload = parseStoredWebSearch("wikipedia", {
    results: [{ title: "T", url: "https://t.example", snippet: "S" }],
    truncated: false,
  });
  assert.equal(payload?.source, "wikipedia");
  assert.equal(payload?.results.length, 1);

  assert.equal(parseStoredWebSearch("tavily", null), null);
  assert.equal(parseStoredWebSearch("other", { results: [] }), null);
  assert.equal(parseStoredWebSearch("tavily", { results: [] }), null);
  assert.equal(
    parseStoredWebSearch("tavily", {
      results: [{ title: "", url: "x", snippet: "s" }],
    }),
    null,
  );
});
