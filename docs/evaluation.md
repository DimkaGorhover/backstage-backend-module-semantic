# Evaluation

`eval/` scores the live `search:semantic-query` action against a fixed set of questions with known
answer pages. Use it before and after a change to chunking, ranking or the model.

## Run

```sh
cp eval/questions.example.json eval/questions.json   # then replace with your own questions
BACKSTAGE_URL=https://backstage.example.com \
BACKSTAGE_TOKEN=<token> \
node eval/run.mjs --verbose
```

- `BACKSTAGE_URL` (required): the Backstage base URL.
- `BACKSTAGE_TOKEN` (required): a token allowed to call the `search` plugin actions, for example a
  static external-access token. The action filters results by this caller's permissions.
- `EVAL_QUESTIONS` (optional): path to the questions file. Default `eval/questions.json`, which is
  gitignored because questions and answer locations are specific to each Backstage.
- `--verbose`: for every `tune` question not answered at rank 1, print the top 5 result locations.

`yarn eval` runs the same script. Questions run one at a time, because Ollama often serves one request
at a time and shares it with indexing. Each HTTP call times out after 30 s.

The scoring code has its own tests, which need no Backstage:

```sh
yarn test:eval
```

## Questions file

A JSON array; see `eval/questions.example.json`:

```json
{
  "id": "q01",
  "question": "How do I configure the Ollama base URL for semantic search?",
  "lang": "en",
  "kind": "question",
  "split": "tune",
  "expect": [
    "/docs/default/component/my-service/configuration/#ollama"
  ]
}
```

| Field      | Rule                                                                    |
| ---------- | ----------------------------------------------------------------------- |
| `id`       | `q` and two digits, unique.                                             |
| `question` | Non-empty.                                                              |
| `lang`     | Non-empty language code, e.g. `en`. Results are also grouped by it.     |
| `kind`     | `question` (natural language) or `exact` (names, IDs, error strings).   |
| `split`    | `holdout` when the id number is divisible by 3, otherwise `tune`.       |
| `expect`   | Non-empty list of locations starting with `/` that answer the question. |

The script validates the whole file first and lists every problem.

A result matches an `expect` location when they are equal. A page-level `expect` (no `#`) ignores the
result's `#anchor`, so any section of that page counts; add an anchor only when one section is the
answer.

## Output

Before scoring, the script checks every `expect` location against the keyword index
(`/api/search/query` with a `location` filter). It warns for each location that is not indexed and
stops when a question has none, because a location missing from the index is a permanent miss that
looks like a ranking failure. This check uses the keyword index: right after a re-embed starts, a
location can pass it and still be missing from `semantic_chunks`. Wait for `Semantic sync <type>: ...`
in the log first.

Each question asks the action for 20 passages. The script prints one line per `tune` question with the
rank of the first matching passage (`#1`, `#4`, `MISS`), then a summary per group. With the example
questions and made-up ranks 1, 4 and 2:

```
q01 #1    How do I configure the Ollama base URL for semantic search?
q02 #4    Why did we choose PostgreSQL over MongoDB for the order service?

group            n  hit@3  hit@5   MRR
all              3    67%   100%  0.58
tune             2    50%   100%  0.63
holdout          1   100%   100%  0.50
tune/en          2    50%   100%  0.63
tune/question    2    50%   100%  0.63
```

- **hit@3 / hit@5**: share of questions whose answer is among the top 3 / top 5 passages. Passages, not
  documents: one long page can fill several slots, which is what an agent receives.
- **MRR**: mean of `1/rank`, with a miss counting 0. 1.00 means always first.
- A miss is anything outside the top 20 passages.

## Using the results

- **Holdout.** Every third question is `holdout` and is shown only as a summary row. Treat it as a
  regression gate: a change must not lower hit@5 on either split. Claim improvements on MRR or on named
  `tune` questions.
- **Before and after.** Run the eval, deploy the change, wait for the re-embed when the change affects
  indexing (chunking, model), and run it again. The numbers move when the documentation changes, so
  compare runs made close together.
- **Adding questions.** Take the answer location from the documentation source, never from the current
  results.
- **Do not quote eval questions in your documentation.** The page that quotes a question will outrank
  the page that answers it.
