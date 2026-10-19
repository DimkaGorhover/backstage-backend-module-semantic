# Changelog

All notable changes to `@dhorkhover/backstage-plugin-search-backend-module-semantic` are documented
here. Versions follow [semver](https://semver.org).

---

## 0.1.0 — 2026-10-19

### ✨ Features

- **Initial release.** A `search` backend module that embeds indexed documents (default type
  `techdocs`) with a self-hosted Ollama model (default `bge-m3`, 1024
  dimensions) into the pgvector table `semantic_chunks`. Syncs run in the background after each
  collator run and embed only new or changed chunks.
- **`search:semantic-query` action.** Read-only action for MCP agents: takes a question, returns the
  nearest passages with an absolute `url` and cosine `score`. Passages are filtered by the caller's
  `catalog.entity.read` permission on the document's `authorization.resourceRef`.
- **Hybrid search.** With `semanticSearch.hybrid.enabled`, queries of 3 or more words fuse up to 25
  semantic documents into the Postgres keyword results by reciprocal rank fusion. Short queries, Ollama
  timeouts and failures fall back to keyword search. Off by default.
- **Engine registration.** The module registers the Postgres keyword engine itself and replaces
  `@backstage/plugin-search-backend-module-pg`. It falls back to keyword-only search when Ollama is not
  configured or pgvector is missing.
- **Evaluation harness.** `eval/run.mjs` scores the action on a live Backstage (hit@3, hit@5, MRR).
