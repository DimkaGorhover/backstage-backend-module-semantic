---
status: accepted
date: 2026-09-30
decision-makers: Dmytro Horkhover
---

# ADR-0001: Offer Semantic Documentation Search to MCP Agents

## Context and Problem Statement

Backstage can run a read-only MCP server for AI agents. Its documentation tool, `search.query`, is
backed by the Postgres full-text engine (`@backstage/plugin-search-backend-module-pg`), which returns
only documents that contain every term. A natural-language question therefore finds nothing, while two
or three well-chosen keywords do. Telling agents to pass keywords helps, but it cannot bridge vocabulary
gaps ("credentials" vs "token"), and agents have to guess the words the documentation uses.

The question was how to let an agent send a plain question and get back the most relevant
documentation passages, each with a link to cite, without putting keyword search at risk and without
sending documentation to an external service.

## Decision Drivers

- Keyword search must not change or slow down, and its indexing must never fail because of the new
  feature.
- Documentation and questions stay on infrastructure the Backstage operator runs: no hosted embedding
  or LLM API.
- Reuse what exists: the search collators and schedules and the Postgres database. No second crawler.
- CPU only; no GPU assumed.
- Backstage must start normally when the embedding service or pgvector is missing.
- Questions may be in a different language than the documentation.

## Considered Options

- **A semantic search action**: a `search` backend module embeds documentation chunks with a
  self-hosted Ollama into pgvector and registers the read-only action `search:semantic-query`.
- Keyword search only, with better agent instructions.
- Embeddings from a hosted API instead of a self-hosted model.
- Hybrid ranking: fuse keyword and vector results inside `search.query`.
- Generate answers inside Backstage (retrieval plus an LLM).

## Decision Outcome

Chosen option: **a semantic search action**, because it answers questions by meaning with only an
Ollama server and a Postgres extension added, and leaves keyword search and its index untouched.

- **Indexing.** A pass-through decorator per type is registered with `addDecorator`. It passes every
  document to the keyword index unchanged and, on stream end, hands a snapshot to a background sync that
  is not awaited. Sync errors are logged, never propagated. A failed collator run or an empty snapshot
  never deletes vectors.
- **Chunking and embedding.** HTML is stripped, text is split into 200-word windows with a 40-word
  overlap and embedded with Ollama `bge-m3` (1024 dimensions, multilingual). Each chunk is keyed by
  `(type, location, chunk_index)` and hashed with the model name; only new or changed chunks are
  embedded, and batches are committed as they finish, so a restart resumes.
- **Storage.** Table `semantic_chunks` in the search plugin's database with an HNSW index
  (`vector_cosine_ops`). The module creates the table idempotently and never runs `CREATE EXTENSION`.
- **Query.** `search:semantic-query` (`readOnly: true`) takes `question`, optional `types` and `limit`
  (1-20, default 5) and returns passages with `url` and cosine `score`, without a score floor. Every query runs with
  `SET LOCAL hnsw.iterative_scan = strict_order`, so a type filter on a small type is not lost behind
  closer chunks of other types.

The calling agent writes the answer; Backstage only retrieves passages.

`bge-m3` was chosen over `nomic-embed-text` (768 dimensions, English only) because it matched 4 of 4
cross-language test questions against 2 of 4.

### Consequences

- Good, because agents can pass the whole question and get citable passages; keyword search stays the
  tool for exact names and IDs.
- Good, because keyword indexing is never blocked: with Ollama stopped, the collator run still succeeds
  and only the semantic sync logs a failure.
- Good, because the feature fails safe: with no Ollama URL, no `vector` extension or no table, the
  module logs and disables itself and Backstage starts normally.
- Good, because no document or question leaves the operator's infrastructure, and there is no API key or
  per-query cost.
- Bad, because Ollama is new infrastructure to run, and `bge-m3` needs about 3 GiB of memory.
- Bad, because the first full embedding takes hours on CPU, and one Ollama worker serves both indexing
  and queries.
- Neutral, because the action filters passages by the caller's `catalog.entity.read` permission on the
  document's `authorization.resourceRef`, like keyword search. Denied passages are dropped, not
  replaced, so a caller can get fewer than `limit`.
- Neutral, because Ollama must run with `num_thread` equal to its CPU allowance: without it, it starts
  one thread per host core, and CPU throttling made a query embedding take 9.7 s instead of 19 ms in
  testing.
- Neutral, because it requires pgvector 0.8 or newer. On older versions the iterative scan setting is
  silently ignored and filtered queries return fewer results.

## Pros and Cons of the Options

### A semantic search action

- Good, because it bridges vocabulary and language gaps that keywords cannot.
- Good, because it reuses the collators, schedules and Postgres, and keyword search is unchanged.
- Bad, because it adds Ollama to run and a long first index.

### Keyword search only, with better agent instructions

- Good, because there is nothing new to run.
- Bad, because a question still returns nothing unless the agent guesses the exact words, and questions
  in another language never match.

### Embeddings from a hosted API

- Good, because there is no model to host.
- Bad, because documentation and questions leave the operator's infrastructure, and it adds an API key
  and per-query cost.

### Hybrid ranking inside `search.query`

- Good, because one tool would serve both keywords and questions.
- Bad, because it changes keyword results for every caller, including people using the search page.
  Deferred; see [ADR-0002](0002-hybrid-keyword-and-semantic-ui-search.md).

### Generate answers inside Backstage

- Good, because a client without its own LLM could get a direct answer.
- Bad, because every MCP client is already an LLM that can answer from the passages.

## More Information

- Code: `src/module.ts`, `src/SemanticDecoratorFactory.ts`, `src/syncType.ts`, `src/chunk.ts`,
  `src/ChunkStore.ts`, `src/action.ts`.
- [Architecture](../architecture.md), [Deployment](../deployment.md).
- [pgvector: iterative index scans](https://github.com/pgvector/pgvector#iterative-index-scans).
