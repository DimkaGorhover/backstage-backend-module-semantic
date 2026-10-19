# Getting Started

## Prerequisites

- A Backstage backend on the new backend system with `@backstage/plugin-search-backend` and at least
  one collator for a type you want to embed (for example
  `@backstage/plugin-search-backend-module-techdocs`).
- PostgreSQL as the Backstage database. The module stores vectors in the search plugin's database,
  next to the keyword index.
- pgvector 0.8 or newer installed on the Postgres server, and the extension enabled in the search
  plugin's database (see [Deployment](deployment.md#postgres-and-pgvector)).
- Ollama reachable from the backend with a 1024-dimension embedding model pulled (default `bge-m3`,
  see [Deployment](deployment.md#ollama)).

## Install

The package is not yet published to npm. Once it is:

```sh
yarn --cwd packages/backend add @dhorkhover/backstage-plugin-search-backend-module-semantic
```

## Wire it into the backend

In `packages/backend/src/index.ts`, add the module and remove
`@backstage/plugin-search-backend-module-pg` if it is there:

```ts
backend.add(import('@backstage/plugin-search-backend'));
// Registers the Postgres search engine (wrapped in the hybrid engine when
// semanticSearch.hybrid.enabled). Do not add @backstage/plugin-search-backend-module-pg:
// a second engine fails backend startup.
backend.add(
  import('@dhorkhover/backstage-plugin-search-backend-module-semantic'),
);

// collators
backend.add(import('@backstage/plugin-search-backend-module-catalog'));
backend.add(import('@backstage/plugin-search-backend-module-techdocs'));
```

The module depends on the actions registry service from `@backstage/backend-plugin-api/alpha` to
register `search:semantic-query`.

## Configure

```yaml
semanticSearch:
  ollama:
    baseUrl: ${SEMANTIC_SEARCH_OLLAMA_URL}
    model: bge-m3
    numThread: 2 # CPU cores available to Ollama
  types:
    - techdocs
  hybrid:
    enabled: ${SEMANTIC_SEARCH_HYBRID:-false}
```

`types` defaults to `techdocs`, `adr` and `announcements`. List only types you have collators for.
All keys are described in [Configuration](configuration.md).

## Check it started

On startup the backend logs one of:

- `Semantic search enabled for techdocs using bge-m3`
- `Semantic search disabled: semanticSearch.ollama.baseUrl is not set`
- `Semantic search disabled: pgvector extension "vector" is not installed in this database`
- `Semantic search disabled: could not prepare the vector store` (with the error)
- `Postgres search engine is not supported; search falls back to the in-memory Lunr engine`

With hybrid enabled it also logs
`Hybrid UI search enabled: queries of 3+ words fuse semantic hits (timeout 1000 ms, min score 0.5)`.

The first embedding happens on the next scheduled collator run for each type. After each run the log
shows `Semantic sync <type>: embedded N, refreshed R, deleted D`.

## Expose the action to MCP clients

The action is registered under the `search` plugin. With `@backstage/plugin-mcp-actions-backend`
installed, include `search` in the plugin sources the MCP server exposes, for example:

```yaml
backend:
  actions:
    pluginSources:
      - search
```

Tell agents which tool to use in the MCP server instructions: the semantic tool for questions, the
keyword `search.query` for exact names, IDs and error strings. The action's own description already
says this.

## Try it

Invoke the action over REST with a token that may call the `search` plugin:

```sh
curl -s -X POST \
  -H "Authorization: Bearer $BACKSTAGE_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"question": "how do I rotate the database password", "limit": 3}' \
  "$BACKSTAGE_URL/api/search/.backstage/actions/v1/actions/search:semantic-query/invoke"
```
