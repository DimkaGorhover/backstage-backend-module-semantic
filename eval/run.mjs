// Scores search:semantic-query on a live Backstage against questions.json (schema: questions.example.json).
// Usage: BACKSTAGE_URL=<url> BACKSTAGE_TOKEN=<token> [EVAL_QUESTIONS=<file>] node eval/run.mjs [--verbose]
// Holdout questions are scored but never shown one by one: only their summary row is printed.
import { readFile } from 'node:fs/promises';
import { firstHit, summarize, validate } from './score.mjs';

// Passage ranks, the action's max. Changing it invalidates earlier baselines.
const LIMIT = 20;
const baseUrl = process.env.BACKSTAGE_URL;
if (!baseUrl) {
  console.error('Set BACKSTAGE_URL to the Backstage base URL.');
  process.exit(2);
}
const token = process.env.BACKSTAGE_TOKEN;
if (!token) {
  console.error(
    'Set BACKSTAGE_TOKEN to a token allowed to call the search plugin actions.',
  );
  process.exit(2);
}
const verbose = process.argv.includes('--verbose');
const questions = JSON.parse(
  await readFile(
    process.env.EVAL_QUESTIONS ?? new URL('./questions.json', import.meta.url),
    'utf8',
  ),
);
validate(questions);
const headers = {
  Authorization: `Bearer ${token}`,
  'Content-Type': 'application/json',
};

async function getJson(path, init) {
  // A stuck Ollama would otherwise hang each call for undici's 300 s default.
  let res;
  try {
    res = await fetch(new URL(path, baseUrl), {
      headers,
      signal: AbortSignal.timeout(30_000),
      ...init,
    });
  } catch (e) {
    throw new Error(`${path}: ${e.message}`);
  }
  if (!res.ok)
    throw new Error(`${path}: HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

async function search(question) {
  const body = JSON.stringify({ question, limit: LIMIT });
  const json = await getJson(
    '/api/search/.backstage/actions/v1/actions/search:semantic-query/invoke',
    {
      method: 'POST',
      body,
    },
  );
  return json.output.results.map(r => r.location);
}

// This check uses the keyword index (/api/search/query), so right after a re-embed starts a location
// can pass here and still be missing from semantic_chunks: wait for `Semantic sync ...` in the log.
// An expect location missing from the index is a permanent miss that looks like a search failure.
for (const q of questions) {
  let present = 0;
  for (const location of q.expect) {
    const query = new URLSearchParams({
      term: '',
      'filters[location]': location,
    });
    if ((await getJson(`/api/search/query?${query}`)).results.length > 0)
      present++;
    else console.warn(`${q.id}: not in the index: ${location}`);
  }
  if (present === 0)
    throw new Error(`${q.id}: none of its expect locations is in the index`);
}

const rows = [];
// Sequential on purpose: Ollama serves one request at a time, shared with indexing.
for (const q of questions) {
  const locations = await search(q.question);
  const rank = firstHit(locations, q.expect);
  rows.push({ ...q, rank });
  if (q.split === 'holdout') continue;
  console.log(
    `${q.id} ${(rank ? `#${rank}` : 'MISS').padEnd(5)} ${q.question}`,
  );
  if (verbose && rank !== 1) {
    for (const l of locations.slice(0, 5)) console.log(`      ${l}`);
  }
}

const tune = rows.filter(r => r.split === 'tune');
const by = key => Object.groupBy(tune, r => `tune/${r[key]}`);
const groups = {
  all: rows,
  tune,
  holdout: rows.filter(r => r.split === 'holdout'),
  ...by('lang'),
  ...by('kind'),
};
const pct = x => `${Math.round(x * 100)}%`.padStart(6);
console.log(`\n${'group'.padEnd(14)}   n  hit@3  hit@5   MRR`);
for (const [name, group] of Object.entries(groups)) {
  const s = summarize(group.map(r => r.rank));
  console.log(
    `${name.padEnd(14)} ${String(s.n).padStart(3)} ${pct(s.hit3)} ${pct(
      s.hit5,
    )} ${s.mrr.toFixed(2).padStart(5)}`,
  );
}
