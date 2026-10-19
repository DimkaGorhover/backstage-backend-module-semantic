// Pure scoring for the semantic search eval: no I/O, so node --test can check it.

/** True when a result location answers an expected one. A page-level expect ignores the result's #anchor. */
export function matches(location, expected) {
  const loc = expected.includes('#') ? location : location.split('#')[0];
  return loc === expected;
}

/** 1-based rank of the first result that answers any expected location, 0 when none does. */
export function firstHit(locations, expect) {
  return locations.findIndex(l => expect.some(e => matches(l, e))) + 1;
}

/** Share of questions answered in the top 3 and top 5, and mean reciprocal rank. Misses (0) count. */
export function summarize(ranks) {
  const n = ranks.length;
  if (n === 0) return { n, hit3: 0, hit5: 0, mrr: 0 };
  const share = k => ranks.filter(r => r > 0 && r <= k).length / n;
  const mrr = ranks.reduce((sum, r) => sum + (r ? 1 / r : 0), 0) / n;
  return { n, hit3: share(3), hit5: share(5), mrr };
}

/** Throws listing every problem in questions.json, so a bad edit cannot silently skew a score. */
export function validate(questions) {
  if (!Array.isArray(questions) || questions.length === 0)
    throw new Error('questions.json: no questions');
  const problems = [];
  const ids = new Set();
  for (const q of questions) {
    const id = q.id;
    if (!/^q\d{2}$/.test(id)) problems.push(`bad id ${id}`);
    else if (ids.has(id)) problems.push(`duplicate id ${id}`);
    ids.add(id);
    if (typeof q.question !== 'string' || !q.question.trim())
      problems.push(`${id}: empty question`);
    if (typeof q.lang !== 'string' || !q.lang.trim())
      problems.push(`${id}: lang must be a language code`);
    if (!['question', 'exact'].includes(q.kind))
      problems.push(`${id}: kind must be question or exact`);
    const split = Number(String(id).slice(1)) % 3 === 0 ? 'holdout' : 'tune';
    if (q.split !== split) problems.push(`${id}: split must be ${split}`);
    const paths =
      Array.isArray(q.expect) &&
      q.expect.length > 0 &&
      q.expect.every(e => /^\/\S*$/.test(e));
    if (!paths)
      problems.push(
        `${id}: expect must be a non-empty list of paths starting with /`,
      );
  }
  if (problems.length > 0)
    throw new Error(`questions.json:\n  ${problems.join('\n  ')}`);
}
