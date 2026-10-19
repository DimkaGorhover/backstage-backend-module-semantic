# @dhorkhover/backstage-plugin-search-backend-module-semantic

A [Backstage](https://backstage.io) search backend module that adds semantic (meaning-based) search
over documents your search collators already index, such as TechDocs pages.

- Embeds indexed documents with a self-hosted [Ollama](https://ollama.com) model and stores the
  vectors in Postgres with [pgvector](https://github.com/pgvector/pgvector).
- Registers the read-only action `search:semantic-query`, which AI agents reach through the Backstage
  MCP server: pass a question, get back the closest passages with links to cite.
- Optionally fuses semantic hits into the regular search (search page, sidebar search, REST
  `/api/search/query`) with reciprocal rank fusion. Off by default.
- Registers the Postgres keyword search engine itself, so it replaces
  `@backstage/plugin-search-backend-module-pg` in your backend.

**Status: pre-release.** Version 0.1.0 is not yet published to npm.

## Requirements

- A Backstage backend on the new backend system with `@backstage/plugin-search-backend`.
- PostgreSQL as the backend database, with pgvector 0.8 or newer and `CREATE EXTENSION vector` run
  in the search plugin's database. The module never creates the extension itself.
- A running Ollama reachable from the backend, serving an embedding model that produces
  **1024-dimensional** vectors. The default is `bge-m3`. Other sizes are rejected.

## Installation

```sh
yarn --cwd packages/backend add @dhorkhover/backstage-plugin-search-backend-module-semantic
```

In `packages/backend/src/index.ts`:

```ts
backend.add(import('@backstage/plugin-search-backend'));
// Registers the Postgres search engine. Do not also add
// @backstage/plugin-search-backend-module-pg: the search plugin accepts one engine only.
backend.add(
  import('@dhorkhover/backstage-plugin-search-backend-module-semantic'),
);
// your collators, e.g.
backend.add(import('@backstage/plugin-search-backend-module-techdocs'));
```

**Remove `@backstage/plugin-search-backend-module-pg` from the backend.** This module builds the
`PgSearchEngine` itself and registers it (or the hybrid engine wrapping it). A second engine fails
backend startup.

Minimal `app-config.yaml`:

```yaml
semanticSearch:
  ollama:
    baseUrl: ${SEMANTIC_SEARCH_OLLAMA_URL} # unset => semantic search disabled
```

## Configuration

All keys are optional. Without `semanticSearch.ollama.baseUrl` the module only registers the Postgres
keyword engine.

| Key                               | Default      | Description                                                                                 |
| --------------------------------- | ------------ | ------------------------------------------------------------------------------------------- |
| `semanticSearch.ollama.baseUrl`   | unset        | Ollama base URL, e.g. `http://localhost:11434`. Unset disables semantic search.             |
| `semanticSearch.ollama.model`     | `bge-m3`     | Embedding model. Must produce 1024-dim vectors.                                             |
| `semanticSearch.ollama.numThread` | `2`          | Sent as `options.num_thread` on every request. Set it to the CPU cores available to Ollama. |
| `semanticSearch.types`            | `[techdocs]` | Search document types to embed. List only types that have a registered collator.            |
| `semanticSearch.hybrid.enabled`   | `false`      | Fuse semantic hits into regular search results.                                             |
| `semanticSearch.hybrid.minWords`  | `3`          | Queries with fewer words stay keyword-only.                                                 |
| `semanticSearch.hybrid.timeoutMs` | `1000`       | Query-embedding timeout for hybrid search. On timeout the query gets keyword results.       |
| `semanticSearch.hybrid.minScore`  | `0.5`        | Cosine similarity floor for semantic hits in hybrid search. Calibrate against your data.    |

Details: [docs/configuration.md](docs/configuration.md).

## The `search:semantic-query` action

Registered in the actions registry with `readOnly: true`. If the MCP actions backend
(`@backstage/plugin-mcp-actions-backend`) exposes the `search` plugin's actions, MCP clients see it as
a tool next to the keyword `search.query`.

Input:

- `question` (string, required): the whole question.
- `types` (string array, optional): restrict to these types. Types not in `semanticSearch.types` are
  dropped.
- `limit` (integer 1-20, default 5): number of passages.

Output: `{ results: [...] }`, nearest first. Each result has `type`, `title`, `location`, `url`
(`location` resolved against `app.baseUrl`), `text` (the passage, about 200 words) and `score`
(cosine similarity, 1 = identical). One document can contribute several passages. Passages are
permission-filtered: a passage whose document has `authorization.resourceRef` is returned only if the
caller may read that catalog entity (`catalog.entity.read`). Denied passages are dropped, not replaced,
so a call can return fewer than `limit` results. The action applies no score floor; callers see
`score` and judge relevance themselves.

## Fallback behaviour

The module logs one line and degrades instead of failing startup:

| Condition                                                           | Result                                                                                            |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Database is not Postgres (`PgSearchEngine.supported` is false)      | No engine registered; the search plugin uses its in-memory Lunr engine.                           |
| `semanticSearch.ollama.baseUrl` unset                               | Postgres keyword engine only.                                                                     |
| `vector` extension not installed in the search database             | Postgres keyword engine only.                                                                     |
| Table or index creation fails (missing privileges, no HNSW support) | Postgres keyword engine only.                                                                     |
| Ollama down during indexing                                         | Keyword indexing succeeds; the semantic sync logs a failure and retries on the next collator run. |
| Ollama slow or down during a hybrid query                           | Keyword results; the semantic half pauses for 30 s.                                               |

An invalid config value (for example `hybrid.enabled: maybe`) still fails startup.

## Documentation

The `docs/` folder is published as TechDocs; start at [docs/index.md](docs/index.md):
[getting started](docs/getting-started.md), [configuration](docs/configuration.md),
[architecture](docs/architecture.md), [deployment](docs/deployment.md),
[evaluation](docs/evaluation.md), [decisions](docs/decisions/).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Release notes are in [CHANGELOG.md](CHANGELOG.md).

## License

[Apache-2.0](LICENSE)
