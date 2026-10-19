# Semantic Search Module

`@dhorkhover/backstage-plugin-search-backend-module-semantic` is a backend module for the Backstage
`search` plugin. It embeds the documents your search collators already produce, stores the vectors in
Postgres with pgvector, and uses them in two places:

- **The `search:semantic-query` action.** AI agents connected to the Backstage MCP server pass a
  natural-language question and get back the closest passages, each with a URL to cite.
- **Hybrid search (optional).** Regular search queries of 3 or more words get semantic hits fused into
  the keyword results by reciprocal rank fusion.

Keyword search is unchanged and stays the floor: the module registers the Postgres keyword engine
itself, and every semantic failure falls back to it.

Embeddings are computed by a self-hosted Ollama. No document text or question is sent to an external
service.

## Pages

- [Getting started](getting-started.md): install and wire the module.
- [Configuration](configuration.md): every `semanticSearch` key.
- [Architecture](architecture.md): indexing, query and hybrid fusion.
- [Deployment](deployment.md): Ollama, pgvector, model changes, troubleshooting.
- [Evaluation](evaluation.md): measuring search quality against a live Backstage.
- Decisions: [ADR-0001](decisions/0001-semantic-doc-search-for-mcp-agents.md),
  [ADR-0002](decisions/0002-hybrid-keyword-and-semantic-ui-search.md).
- [Changelog](changelog.md).
