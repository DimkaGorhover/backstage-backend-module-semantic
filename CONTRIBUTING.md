# Contributing

Fork the repository or work on a branch, and open a pull request into `main` on
[GitHub](https://github.com/DimkaGorhover/backstage-backend-module-semantic).

## Setup

```sh
mise trust     # allow this repo's mise.toml
mise install   # node, prek and other tools from mise.toml
prek install   # git pre-commit hooks from .pre-commit-config.yaml
yarn install
```

## Before opening a pull request

```sh
yarn tsc
yarn lint
CI=true yarn test
yarn build
yarn test:eval
prek run --all-files
```

Plain `yarn test` starts Jest in watch mode.

The `ChunkStore` tests run only when `SEMANTIC_TEST_PG_URL` points at a Postgres database with the
`vector` extension; otherwise they are skipped. They drop and recreate `semantic_chunks`, so use a
throwaway database:

```sh
SEMANTIC_TEST_PG_URL=postgres://postgres:postgres@localhost:5432/semantic_test CI=true yarn test
```

For changes to chunking, ranking or the model, include eval results from before and after the change
in the pull request (see [Evaluation](docs/evaluation.md)).

## Rules

- Do not suppress TypeScript errors (`as any`, `@ts-ignore`, `@ts-expect-error`).
- New config keys go in `config.d.ts` with their default, and in
  [docs/configuration.md](docs/configuration.md).
- Semantic search must fail safe: a missing Ollama, pgvector or table disables it with a log line and
  leaves keyword search working.
- Markdown is formatted by mdformat through the pre-commit hooks.

## Commits

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):
`<type>(<scope>): <subject>`, imperative and lowercase, no trailing period. Types: `feat`, `fix`,
`docs`, `refactor`, `test`, `chore`, `ci`. Mark breaking changes with `!` and a `BREAKING CHANGE:`
footer. One logical change per commit.

## Versioning

The version lives in `package.json` (semver). A change that users will notice bumps it and prepends an
entry to [CHANGELOG.md](CHANGELOG.md): `## X.Y.Z — YYYY-MM-DD` with the emoji-prefixed section headers
used by existing entries (`### ✨ Features`, `### 🐛 Bug Fixes`, ...).
