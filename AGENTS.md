# Agent Guide

Read [README.md](README.md) for what the module does and [CONTRIBUTING.md](CONTRIBUTING.md) for checks
and rules. Behaviour is documented in `docs/` (TechDocs); read it before guessing.

## Traps

- Use `CI=true yarn test`; plain `yarn test` starts Jest watch mode and hangs.
- `ChunkStore` tests are skipped unless `SEMANTIC_TEST_PG_URL` is set. When set, they
  `DROP TABLE semantic_chunks` in that database: never point it at a real Backstage database.
- This module registers the search engine. Never add `@backstage/plugin-search-backend-module-pg` in
  examples or docs next to it: a second engine fails backend startup.
- The vector size (1024) is hardcoded in `EMBEDDING_DIMENSIONS` (`src/ollama.ts`) and in the table
  column. Changing it needs a table drop on every install; treat it as a breaking change.
- The model name is part of every chunk hash (`src/chunk.ts`). Changing the hash input re-embeds every
  install's whole index, which takes hours on CPU.
- `syncType` must never delete on an empty snapshot, and the decorator must hand over a snapshot only
  on a clean stream end. Both guard against wiping the index.
- Both query paths serve only rows with a stored `document` (`whereNotNull('document')` in
  `src/ChunkStore.ts`): it carries `authorization.resourceRef`, which the action's permission check and
  the search plugin's `AuthorizedSearchEngine` rely on. Keep that filter.
- The keyword engine is registered in a `finally` in `src/module.ts`. New early returns go inside that
  `try`, or keyword search disappears.
- `eval/questions.json` is gitignored and site-specific; the committed sample is
  `eval/questions.example.json`. Never quote eval questions in `docs/`.
- `docs/changelog.md` is a snippet include of `CHANGELOG.md` and is excluded from mdformat. Edit
  `CHANGELOG.md`.
