# Deployment

The module needs two things next to Backstage: pgvector in the search database and an Ollama server.
Without either, Backstage starts normally with keyword search only.

## Postgres and pgvector

Install pgvector 0.8 or newer on the Postgres server (package `postgresql-<version>-pgvector` from the
PGDG repositories, or an image such as `pgvector/pgvector`). Then enable the extension in the search
plugin's database. With Backstage's default `pluginDivisionMode: database` that is
`backstage_plugin_search`:

```sh
psql -d backstage_plugin_search -c 'CREATE EXTENSION IF NOT EXISTS vector'
```

`vector` is not a trusted extension, so this needs a superuser. The module checks `pg_extension` at
startup and never creates the extension itself. It does create its own table and HNSW index, so the
Backstage database user needs `CREATE` on the database's schema.

**Why 0.8.** Every query runs `SET LOCAL hnsw.iterative_scan = strict_order` so that type-filtered
queries still return `limit` rows. Older pgvector versions ignore the setting without an error, and
filtered queries come back short.

## Ollama

Run Ollama where the backend can reach it and pull the model:

```sh
ollama pull bge-m3
```

Point the backend at it:

```sh
export SEMANTIC_SEARCH_OLLAMA_URL=http://localhost:11434
```

```yaml
semanticSearch:
  ollama:
    baseUrl: ${SEMANTIC_SEARCH_OLLAMA_URL}
    numThread: 2
```

Notes:

- Set `numThread` to the CPU cores Ollama may use. See [Configuration](configuration.md#ollama).
- Requests send `keep_alive: -1`, so the model stays loaded after the first request.
- `bge-m3` is multilingual: a question in one language can match documents written in another.
- If Ollama serves one request at a time (`OLLAMA_NUM_PARALLEL=1`), indexing and queries share that
  worker. During a large sync, action calls can wait behind embedding batches, and hybrid queries can
  hit their timeout and fall back to keyword results.
- Ollama has no authentication. Do not expose it beyond the backend.

## First index

Nothing is embedded at startup. Each type is embedded after its next scheduled collator run. The first
run embeds every chunk and can take hours on CPU, depending on corpus size and cores; it runs in the
background and does not delay keyword indexing. Later runs embed only new or changed chunks. Batches of
16 are committed as they finish, so a restart resumes where it stopped.

Check coverage:

```sql
SELECT type, count(DISTINCT location) AS documents, count(*) AS chunks, count(document) AS with_metadata
FROM semantic_chunks
GROUP BY type;
```

A document missing here but present in keyword search usually means its collator run has not completed
since startup, or the sync failed (check the log).

## Enabling hybrid search

1. Run with `hybrid.enabled: false` until the first index is complete for the types you care about.
1. Calibrate `minScore` (below).
1. Set `semanticSearch.hybrid.enabled: true` (or `SEMANTIC_SEARCH_HYBRID=true` with
   `enabled: ${SEMANTIC_SEARCH_HYBRID:-false}`) and restart. Expect
   `Hybrid UI search enabled: ...` in the log.
1. To turn it off, set it back to `false` and restart. The action keeps working.

### Calibrating `minScore`

`minScore` is a cosine similarity floor and depends on the model and your documents. Embed a handful of
real questions and a few nonsense queries, and for each find the best score per document (the action
returns `score` for each passage). Set the floor between the two groups. With `bge-m3`, nonsense
queries scored up to 0.43 and relevant documents 0.55-0.72 on the data the default 0.5 was tuned on.
Calibrate again after changing the model.

## Changing the embedding model

The model must produce 1024-dimensional vectors; the table is `vector(1024)` and other sizes are
rejected. Using another size requires changing `EMBEDDING_DIMENSIONS` in `src/ollama.ts` and dropping
the table.

To switch to another 1024-dim model:

1. `ollama pull <model>` on the Ollama server.
1. Set `semanticSearch.ollama.model` and restart.

The model name is part of every chunk hash, so the next collator run re-embeds every chunk of each type.
Until it finishes, the table holds vectors from both models while queries are embedded with the new one,
so results are degraded. To avoid mixed results, run `TRUNCATE semantic_chunks;` before restarting:
the action and hybrid search then return nothing for a type until its re-embed completes (hybrid search
falls back to keyword results).

To force a full re-embed with the same model, `TRUNCATE semantic_chunks;` and wait for the next
collator runs.

## Troubleshooting

| Symptom                                                                   | Cause and fix                                                                                                                                                                                    |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Backend fails at startup with `Multiple Search engines is not supported`  | `@backstage/plugin-search-backend-module-pg` is still added in the backend. Remove it.                                                                                                           |
| No `Semantic search enabled` line at startup                              | The log line before it says why: `baseUrl` unset, `vector` extension missing, or the vector store could not be prepared (missing privileges, no `hnsw` access method, a lock held on the table). |
| `Postgres search engine is not supported` at startup                      | The backend database is not Postgres. Search runs on Lunr; this module does nothing.                                                                                                             |
| `Semantic sync for <type> failed` next to a successful collator run       | Ollama unreachable, out of memory, or returned an error. Keyword indexing is unaffected and no vectors are deleted; the next collator run retries.                                               |
| `Model <model> returned <n>-dim vectors; semantic_chunks expects 1024`    | The configured model does not produce 1024-dim vectors. Use a 1024-dim model.                                                                                                                    |
| `Semantic sync for <type> still running; skipping this snapshot`          | The previous sync of that type is still embedding (normal during the first index).                                                                                                               |
| Action calls slow (seconds) during the first index                        | Ollama is busy with indexing. Expected with one Ollama worker.                                                                                                                                   |
| Every query embedding is slow, even when idle                             | `numThread` higher than the CPU available to Ollama. Set it to the CPU limit.                                                                                                                    |
| `Semantic half of hybrid search failed, serving keyword results for 30 s` | Ollama slow or down, or the query embedding exceeded `timeoutMs`. Users get keyword results. If persistent, check Ollama load and CPU, or raise `timeoutMs`.                                     |
| Same warning with `TimeoutError` right after an Ollama restart            | The cold model load exceeds `timeoutMs`. The module warms the model in the background; hybrid resumes after the 30 s cooldown.                                                                   |
| A nonsense query returns semantic hits in hybrid search                   | `minScore` too low for your model and data. Recalibrate.                                                                                                                                         |
| Type-filtered action calls return fewer results than `limit`              | pgvector older than 0.8 ignores `hnsw.iterative_scan`. Upgrade pgvector.                                                                                                                         |
