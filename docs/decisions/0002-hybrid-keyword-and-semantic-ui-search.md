---
status: accepted
date: 2026-10-04
decision-makers: Dmytro Horkhover
---

# ADR-0002: Serve UI Search from a Hybrid Keyword and Semantic Engine

## Context and Problem Statement

The Postgres search engine turns a query into a `tsquery` that ANDs every word. It is good at names, IDs
and error strings and bad at questions, and a question in another language than the documentation
finds nothing at all.

[ADR-0001](0001-semantic-doc-search-for-mcp-agents.md) added semantic search for AI agents only and
left hybrid ranking for later. The vectors now exist and are kept current by the collators, but people
using the search page and the sidebar search cannot benefit from them. This ADR revisits the deferred
hybrid option; everything ADR-0001 decided (chunking, model, storage, the action) stays.

Three things had to be decided: how UI search reaches the vectors without breaking keyword search, how
two differently scored result lists become one ranked list, and how to keep result metadata current
without re-embedding.

## Decision Drivers

- Keyword search must never regress: exact names, IDs and short queries keep their results, and an
  Ollama outage must not fail a search.
- No new infrastructure beyond what ADR-0001 introduced.
- Semantic hits must render like keyword hits, honour the search filters and pass permission filtering.
- Metadata changes (owner, lifecycle) must not trigger re-embedding.
- Interactive latency: the search bar queries on every debounced keystroke, and Ollama may serve one
  request at a time.
- A kill switch that needs only a config change.

## Considered Options

- **A hybrid engine that wraps `PgSearchEngine`** and fuses keyword and semantic hits by reciprocal
  rank fusion, registered by the semantic module.
- A separate "Ask the docs" tab on the search page that calls `search:semantic-query`.
- Replace keyword search with semantic search.
- Move search to an external engine with built-in hybrid search (OpenSearch or Elasticsearch with kNN).

## Decision Outcome

Chosen option: **a hybrid engine that wraps `PgSearchEngine`**, because every existing search surface
(the search page, the sidebar search and the `search.query` MCP tool) gets meaning-based recall while
keyword search stays the floor, with no new infrastructure.

The Backstage search plugin accepts exactly one engine. The semantic module therefore builds
`PgSearchEngine` itself and registers it, and `@backstage/plugin-search-backend-module-pg` is removed
from the backend. The keyword engine is registered in a `finally`, so every early return of the semantic
setup still leaves keyword search in place.

With `semanticSearch.hybrid.enabled` (default off), `HybridSearchEngine` routes each query:

- fewer than 3 words, no vector type requested, or the semantic half in its 30 s cooldown: Postgres,
  unchanged;
- otherwise the Postgres top 100 and the 25 nearest documents with cosine score at least `minScore`
  (0.5) run in parallel and are merged by reciprocal rank fusion (`K = 60`). A document found by both
  keeps the keyword hit and its highlight.

Rank fusion was chosen over blending scores because `ts_rank` and cosine similarity live on different
scales; ranks do not. The 3-word gate keeps names and IDs on keyword search and spares Ollama most
keystrokes. The default `minScore` was calibrated with `bge-m3` on a real documentation set: nonsense
queries scored at most 0.43, relevant pages 0.55-0.72.

`semantic_chunks` stores `document jsonb` and `meta_hash` next to each embedding. The stored document carries the collator
fields that result list items, filters and `authorization` need, so semantic hits render, filter and
are permission-checked like keyword hits. The embedding hash covers only the model and text; the separate `meta_hash` lets a
collator run refresh the document without calling Ollama. Rows without a document are never served.

### Consequences

- Good, because natural-language and cross-language questions find documentation in the regular search.
- Good, because 1-2 word queries return exactly what the Postgres engine returns, and a nonsense
  question still returns nothing.
- Good, because an Ollama outage costs at most one `timeoutMs` wait: the query is served by keyword
  search and the semantic half pauses for 30 s.
- Good, because metadata-only changes re-embed nothing, and the switch is a config value.
- Bad, because Ollama is now on the interactive path. When it cannot keep up, queries hit the timeout
  and fall back to keyword results.
- Bad, because a hybrid query pages through a fused window of 100 keyword and 25 semantic hits, while
  `numberOfResults` reports the full keyword total plus the semantic-only hits, so the count can exceed
  what paging reaches.
- Neutral, because the semantic module owns engine registration: adding module-pg back fails startup.
- Neutral, because `minScore` has to be calibrated again when the embedding model changes.

### Amendment 2026-10-04: model cold start

After an Ollama restart the model load can exceed the 1 s query budget, and an aborted request also
cancels the load. Without help, hybrid search never recovered: every attempt timed out and restarted
the cooldown, and the sync only calls Ollama when chunks change. On a semantic failure the engine now
fires a background warm-up through the 120 s indexing client (every request sends `keep_alive: -1`, so
the model stays loaded), and the first query after the cooldown is fast again.

## Pros and Cons of the Options

### A hybrid engine that wraps `PgSearchEngine`

- Good, because every search surface benefits without UI changes.
- Good, because keyword search stays the floor and the switch is reversible.
- Bad, because the semantic module also owns engine registration.
- Bad, because Ollama latency and capacity become part of interactive search.

### A separate "Ask the docs" tab

- Good, because the engine and keyword results stay untouched.
- Bad, because users must know to use a second tab, and the sidebar search and `search.query` do not
  benefit.
- Bad, because the tab needs its own result rendering and filters.

### Replace keyword search with semantic search

- Good, because there is only one ranking to reason about.
- Bad, because embeddings are weak at exact names, IDs and error strings.
- Bad, because every search would depend on Ollama.

### An external engine with built-in hybrid search

- Good, because fusion, kNN and scaling come with the product.
- Bad, because it adds a cluster to run, secure and back up, and re-indexes everything.

## More Information

- Builds on, and does not supersede, [ADR-0001](0001-semantic-doc-search-for-mcp-agents.md).
- Code: `src/HybridSearchEngine.ts`, `src/fuse.ts`, `src/ChunkStore.ts` (`searchDocuments`),
  `src/queryCache.ts`, `src/module.ts`.
- [Architecture](../architecture.md#query-flow-hybrid-search),
  [Deployment](../deployment.md#enabling-hybrid-search).
- Cormack, Clarke and Büttcher,
  [Reciprocal Rank Fusion outperforms Condorcet and individual Rank Learning Methods](https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf)
  (SIGIR 2009).
