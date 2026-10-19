export const EMBEDDING_DIMENSIONS = 1024;

export type Embed = (inputs: string[]) => Promise<number[][]>;

export function createOllamaEmbed(opts: {
  baseUrl: string;
  model: string;
  numThread: number;
  timeoutMs?: number;
}): Embed {
  const url = `${opts.baseUrl.replace(/\/+$/, '')}/api/embed`;
  return async inputs => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: opts.model,
        input: inputs,
        keep_alive: -1,
        // Without this Ollama spawns a thread per node core and gets CFS-throttled.
        options: { num_thread: opts.numThread },
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
    });
    if (!res.ok) {
      throw new Error(
        `Ollama embed failed: HTTP ${res.status} ${await res.text()}`,
      );
    }
    const { embeddings = [] } = (await res.json()) as {
      embeddings?: number[][];
    };
    if (embeddings.length !== inputs.length) {
      throw new Error(
        `Ollama returned ${embeddings.length} embeddings for ${inputs.length} inputs`,
      );
    }
    for (const embedding of embeddings) {
      if (embedding.length !== EMBEDDING_DIMENSIONS) {
        throw new Error(
          `Model ${opts.model} returned ${embedding.length}-dim vectors; semantic_chunks expects ${EMBEDDING_DIMENSIONS}`,
        );
      }
    }
    return embeddings;
  };
}
