/**
 * LRU cache of query embeddings. The search bar queries on every debounced keystroke and users repeat
 * questions; a hit skips the Ollama round-trip. Caches the promise, so identical concurrent queries share it.
 */
export function cacheEmbedQuery(
  embed: (question: string) => Promise<number[]>,
  size = 500,
): (question: string) => Promise<number[]> {
  const cache = new Map<string, Promise<number[]>>();
  return question => {
    const key = question.trim();
    const cached = cache.get(key);
    if (cached) {
      cache.delete(key);
      cache.set(key, cached);
      return cached;
    }
    const pending = embed(key);
    cache.set(key, pending);
    pending.catch(() => cache.delete(key));
    if (cache.size > size) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) {
        cache.delete(oldest);
      }
    }
    return pending;
  };
}
