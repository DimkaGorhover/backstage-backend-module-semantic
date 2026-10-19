# Architecture

## Startup

`src/module.ts` registers a `search` backend module (`moduleId: semantic`). On init:

1. If `PgSearchEngine.supported(database)` is false, it logs a warning and returns without registering
   an engine. The search plugin then uses its in-memory Lunr engine.
1. It builds `PgSearchEngine.fromConfig(...)`, the keyword engine. A `finally` block registers this
   engine on every early return below, so keyword search always works.
1. Without `semanticSearch.ollama.baseUrl`, it stops here.
1. It checks for the `vector` extension and creates the `semantic_chunks` table and its HNSW index.
   Any failure logs a warning and stops here.
1. It registers one decorator per configured type and the `search:semantic-query` action.
1. With `hybrid.enabled`, it registers a `HybridSearchEngine` wrapping the keyword engine instead of the
   keyword engine alone.

The search plugin accepts exactly one engine, which is why this module replaces
`@backstage/plugin-search-backend-module-pg` rather than running next to it.

## Storage

Table `semantic_chunks` in the search plugin's database, created idempotently at startup:

| Column        | Type           | Content                                     |
| ------------- | -------------- | ------------------------------------------- |
| `type`        | `text`         | Search document type, e.g. `techdocs`       |
| `location`    | `text`         | Document location                           |
| `chunk_index` | `integer`      | Position of the chunk in the document       |
| `title`       | `text`         | Document title                              |
| `text`        | `text`         | Chunk text                                  |
| `hash`        | `text`         | SHA-256 of model name, title and chunk text |
| `embedding`   | `vector(1024)` | The chunk embedding                         |
| `updated_at`  | `timestamptz`  | Last upsert                                 |
| `document`    | `jsonb`        | The indexed document without its `text`     |
| `meta_hash`   | `text`         | SHA-256 of `document`                       |

Primary key `(type, location, chunk_index)`. Index `semantic_chunks_embedding_idx` uses
`hnsw (embedding vector_cosine_ops)`. Both are created with `IF NOT EXISTS`; startup runs no other DDL.

The module never runs `CREATE EXTENSION`.

## Indexing flow

```
collator (scheduled by the search plugin)
   | documents
   v
SemanticDecorator (pass-through, one per type) ----> keyword index (unchanged)
   | on clean stream end: snapshot of all documents (not awaited)
   v
snapshot handler: one sync per type at a time
   v
chunk -> hash -> refresh metadata + delete vanished -> embed new/changed (Ollama) -> upsert
   v
semantic_chunks (pgvector, HNSW)
```

**Decorator** (`SemanticDecoratorFactory.ts`). A pass-through `Transform` registered with
`indexRegistry.addDecorator` for one type. Documents flow to the keyword index untouched; a copy is
collected. Only when the stream ends cleanly (`flush`) is the snapshot handed on. A collator run that
errors never reaches `flush`, so it never deletes vectors.

**Snapshot handler** (`snapshotHandler.ts`). Starts the sync in the background and does not await it,
so keyword indexing never waits for embeddings. If a sync for the same type is still running, the new
snapshot is skipped and logged. Results and failures are logged:
`Semantic sync <type>: embedded N, refreshed R, deleted D` or `Semantic sync for <type> failed: ...`.
The lock is in memory, per backend instance.

**Chunking** (`chunk.ts`). HTML tags are replaced by spaces, a few entities are decoded (`&lt;`,
`&gt;`, `&quot;`, `&#39;`, `&nbsp;`, `&amp;`), and whitespace is collapsed. The text is split into
windows of 200 words that overlap by 40 words. The embedded text is `<title>\n<chunk text>`, with no
task prefix. Each chunk carries:

- `hash`: SHA-256 of `<model>\n<title>\n<chunk text>`. Changing the model changes every hash.
- `document`: the indexed document minus `text`, which keeps collator fields (`kind`, `lifecycle`,
  `authorization`, ...) for hybrid search.
- `metaHash`: SHA-256 of `document`.

**Sync** (`syncType.ts`), per type:

1. An empty snapshot is ignored, so a collator that yields nothing (for example, the catalog not ready
   at startup) never wipes the index.
1. Stored hashes for the type are loaded.
1. Chunks whose `hash` matches but whose `metaHash` differs get their `document` updated without
   re-embedding.
1. Stored chunks missing from the snapshot are deleted.
1. Chunks that are new or whose `hash` changed are embedded in batches of 16 and upserted. Each batch is
   committed on its own, so a restart mid-sync resumes instead of starting over.

Steps 3 and 4 do not call Ollama, so they run even when embedding fails.

**Embedding** (`ollama.ts`). `POST <baseUrl>/api/embed` with `model`, `input`, `keep_alive: -1` and
`options.num_thread`. The response must contain one 1024-dim vector per input, or the call throws.
Indexing uses a 120 s timeout.

## Query flow: `search:semantic-query`

1. Requested `types` are intersected with `semanticSearch.types` (all configured types when omitted).
1. The question is embedded (120 s timeout, no cache).
1. `ChunkStore.search` returns the `limit` nearest chunks of those types that have a stored `document`,
   ordered by cosine distance, with `score = 1 - distance` and the document's
   `authorization.resourceRef`.
1. The distinct `resourceRef`s are checked in one batched `permissions.authorize` call with the caller's
   credentials, each against `catalog.entity.read` (`catalogEntityReadPermission`). Hits whose ref is
   denied are dropped; hits without a ref are kept.
1. Each remaining hit gets `url = new URL(location, app.baseUrl)`.

The query runs in a transaction with `SET LOCAL hnsw.iterative_scan = strict_order`. An HNSW scan
otherwise yields only `ef_search` candidates (40 by default) before the type filter runs, so a query for
a small type could come back nearly empty. Iterative scan (pgvector 0.8+) keeps scanning until `limit`
rows pass the filter, and `strict_order` keeps the results exactly ordered by distance.

Results are passages, not documents: one long document can fill several slots. Denied hits are not
backfilled, so a call can return fewer than `limit` results. Rows without a stored `document` carry no
authorization data and are never served. The action has no score floor by design: agents see `score`.

The permission check mirrors the search plugin's `AuthorizedSearchEngine` but always uses
`catalog.entity.read`, the visibility permission of the TechDocs and ADR collators. A type whose
collator guards documents with a different permission is still checked against
`catalog.entity.read`.

## Query flow: hybrid search

```
/api/search/query, search page, sidebar search, search:query action
   v
search plugin (permission filtering when enabled)
   v
HybridSearchEngine
   |- fewer than minWords words, no vector type requested, or in cooldown --> PgSearchEngine
   '- otherwise, in parallel:
        PgSearchEngine top 100
        semantic_chunks top 25 documents with score >= minScore
      --> reciprocal rank fusion --> page
```

`HybridSearchEngine` (`HybridSearchEngine.ts`) delegates indexing and query translation to the keyword
engine. For each query:

- **Types.** If the query names types, only those in `semanticSearch.types` are searched semantically;
  if none are, the query goes to the keyword engine unchanged. A query without types searches all
  configured types semantically.
- **Gate.** Queries with fewer than `minWords` words go to the keyword engine unchanged.
- **Candidates.** The keyword engine is asked for the first 100 results (`pageLimit: 100`, no cursor).
  The semantic half fetches up to `25 × 4` nearest chunks matching the types and filters, walks them
  nearest first, stops at the first one below `minScore`, and keeps the best chunk per document until it
  has 25 documents. Rows without a stored `document` are skipped.
- **Filters.** Applied the same way as the Postgres keyword engine: every key must match, a list means
  any of its values, a document field may hold the value or an array containing it, and an empty list
  is no filter.
- **No semantic hits.** If the semantic half returns nothing (no document above `minScore`, or a
  failure), the original query goes to the keyword engine unchanged.
- **Result shape.** A semantic hit is the stored `document` with `text` set to the best-matching chunk,
  so it renders, filters and passes permission checks (`authorization`) like a keyword hit.

### Reciprocal rank fusion

`fuse.ts` merges the keyword and semantic lists by rank, because the scores (`ts_rank` vs cosine) are
not on the same scale:

- Each result scores `1 / (60 + rank)` per list it appears in, with rank starting at 1. `K = 60` is the
  standard RRF constant; it damps the advantage of the very top ranks.
- A document is identified by `(type, location)`. A document in both lists sums both scores and keeps
  its keyword result, including the keyword highlight.
- Results are sorted by fused score. The sort is stable, and keyword results are inserted first, so ties
  keep keyword order.

### Paging

The fused list is paged with `pageLimit` (default 25) and cursors in the Postgres engine's format
(base64 of the page index). An invalid or negative cursor is treated as page 0, and the keyword engine
never receives an invalid cursor. Paging covers only the fused window of 100 keyword and 25 semantic
candidates. `numberOfResults` is the keyword engine's total plus the semantic-only hits, so it can be
larger than what paging reaches.

### Failures and cooldown

If the semantic half throws (Ollama down, timeout after `timeoutMs`, database error), the query is
served by keyword results, `Semantic half of hybrid search failed, serving keyword results for 30 s` is
logged, and hybrid queries go straight to the keyword engine for the next 30 s.

After each failure the module also sends a background `warm-up` embedding through the 120 s indexing
client. An aborted request also aborts Ollama's model load, so without the warm-up a cold model (for
example, after an Ollama restart) could keep timing out every query after each cooldown.

### Query cache

Hybrid query embeddings go through an in-memory LRU cache (`queryCache.ts`) of 500 questions, keyed by
the trimmed term. The search bar queries on every debounced keystroke and users repeat questions, so a
hit skips the Ollama round trip. The cache stores the promise, so identical concurrent queries share
one request. Failed requests are evicted. The `search:semantic-query` action does not use this cache.

## Multiple backend replicas

The per-type sync lock is in memory. The search plugin's scheduler runs each collator on one instance
at a time, so syncs for one type do not overlap in practice. The query cache and the hybrid cooldown are
per instance.
