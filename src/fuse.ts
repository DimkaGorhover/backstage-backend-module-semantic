import { IndexableResult } from '@backstage/plugin-search-common';

// Standard reciprocal-rank-fusion constant: damps the advantage of the very top ranks.
const K = 60;

/**
 * Merges two ranked lists by reciprocal rank fusion. Scores of the two engines (ts_rank vs cosine)
 * are not comparable, ranks are. A document in both lists keeps its keyword hit (and highlight).
 */
export function fuse(
  keyword: IndexableResult[],
  semantic: IndexableResult[],
): IndexableResult[] {
  const merged = new Map<string, { result: IndexableResult; score: number }>();
  for (const list of [keyword, semantic]) {
    list.forEach((result, index) => {
      const key = JSON.stringify([result.type, result.document.location]);
      const score = 1 / (K + index + 1);
      const entry = merged.get(key);
      if (entry) {
        entry.score += score;
      } else {
        merged.set(key, { result, score });
      }
    });
  }
  return [...merged.values()]
    .sort((a, b) => b.score - a.score)
    .map(entry => entry.result);
}
