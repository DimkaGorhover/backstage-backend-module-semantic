# Configuration

All keys live under `semanticSearch` and are optional. The schema is in
[`config.d.ts`](https://github.com/DimkaGorhover/backstage-backend-module-semantic/blob/main/config.d.ts).

```yaml
semanticSearch:
  ollama:
    baseUrl: ${SEMANTIC_SEARCH_OLLAMA_URL}
    model: bge-m3
    numThread: 2
  types:
    - techdocs
    - adr
    - announcements
  hybrid:
    enabled: false
    minWords: 3
    timeoutMs: 1000
    minScore: 0.5
```

## `ollama`

| Key         | Default  | Description                                                                     |
| ----------- | -------- | ------------------------------------------------------------------------------- |
| `baseUrl`   | unset    | Ollama base URL, e.g. `http://localhost:11434`. Unset disables semantic search. |
| `model`     | `bge-m3` | Embedding model name as Ollama knows it.                                        |
| `numThread` | `2`      | Sent as `options.num_thread` with every embedding request.                      |

**`baseUrl`.** When unset or empty, the module registers only the Postgres keyword engine: no
decorators, no action, no hybrid engine. Trailing slashes are stripped; requests go to
`<baseUrl>/api/embed`.

**`model`.** The model must return 1024-dimensional vectors. The table column is `vector(1024)`, and
every response is checked: a different size fails the sync with
`Model <model> returned <n>-dim vectors; semantic_chunks expects 1024`. Supporting another size means
changing `EMBEDDING_DIMENSIONS` in `src/ollama.ts`. The model name is part of every chunk hash, so
changing it re-embeds every chunk on the next collator run (see
[Deployment](deployment.md#changing-the-embedding-model)).

**`numThread`.** Set it to the number of CPU cores Ollama may use (its container CPU limit, if it has
one). Without `num_thread`, Ollama starts one thread per host core; under a lower CPU limit the
threads get throttled and a single query embedding can take seconds instead of milliseconds.

Every request also sends `keep_alive: -1`, so Ollama keeps the model loaded.

## `types`

Default: `techdocs`, `adr`, `announcements`. One pass-through decorator is registered per type.
A type only gets vectors if a collator for it is registered in the backend; listing a type without a
collator does nothing. The `search:semantic-query` action and hybrid search only consider these types.

## `hybrid`

Hybrid search applies to everything that goes through the search engine: the search page, the
sidebar search, `/api/search/query` and the keyword `search:query` action.

| Key         | Default | Description                                                                        |
| ----------- | ------- | ---------------------------------------------------------------------------------- |
| `enabled`   | `false` | Register the hybrid engine instead of the plain Postgres engine.                   |
| `minWords`  | `3`     | Queries with fewer words stay keyword-only.                                        |
| `timeoutMs` | `1000`  | Timeout for the query embedding. On timeout the query is served by keyword search. |
| `minScore`  | `0.5`   | Cosine similarity floor (1 = identical) for semantic hits.                         |

**`enabled`** accepts a boolean or the strings `true` / `false`, so it can come from an environment
variable: `enabled: ${SEMANTIC_SEARCH_HYBRID:-false}`. Any other value fails startup. Setting it back
to `false` and restarting is the kill switch; the `search:semantic-query` action is not affected.

**`minWords`.** Words are counted by splitting the trimmed term on whitespace. Names and IDs match
better by keyword, and the gate keeps most keystrokes away from Ollama.

**`timeoutMs`** applies only to hybrid queries. Indexing and the `search:semantic-query` action use a
120 s timeout.

**`minScore`.** Without a floor, every query gets the 25 nearest documents however unrelated, so a
nonsense query never returns "no results". The right value depends on the model and your documents;
see [Deployment](deployment.md#calibrating-minscore).

## Other config the module reads

- `app.baseUrl`: required. The action turns each passage's `location` into an absolute `url` with it.
- `search.pg.*`: passed to `PgSearchEngine.fromConfig`, as with
  `@backstage/plugin-search-backend-module-pg`.
