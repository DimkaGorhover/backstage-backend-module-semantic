import { Chunk, chunkKey, embedText } from './chunk';
import { ChunkStore } from './ChunkStore';
import { Embed } from './ollama';

export type SyncResult = {
  embedded: number;
  refreshed: number;
  deleted: number;
};

export async function syncType(
  type: string,
  chunks: Chunk[],
  deps: {
    store: Pick<ChunkStore, 'hashes' | 'upsert' | 'updateDocuments' | 'delete'>;
    embed: Embed;
    batchSize?: number;
  },
): Promise<SyncResult> {
  // A collator that yields nothing (e.g. catalog not ready at startup) must not wipe the index.
  if (chunks.length === 0) {
    return { embedded: 0, refreshed: 0, deleted: 0 };
  }
  const existing = await deps.store.hashes(type);
  const current = new Map(
    chunks.map(c => [chunkKey(c.location, c.chunkIndex), c]),
  );
  const changed = [...current]
    .filter(([key, c]) => existing.get(key)?.hash !== c.hash)
    .map(([, c]) => c);
  // Same text, new metadata (owner, lifecycle, ...) or a row from before the document column:
  // update the stored document only, never re-embed.
  const stale = [...current]
    .filter(([key, c]) => {
      const stored = existing.get(key);
      return stored?.hash === c.hash && stored.metaHash !== c.metaHash;
    })
    .map(([, c]) => c);

  // Neither needs Ollama, so a slow or failing embedder must not block them. The snapshot is
  // non-empty (guarded above), so deleting what it lacks is safe.
  await deps.store.updateDocuments(stale);
  const vanished = [...existing.keys()]
    .filter(key => !current.has(key))
    .map(key => JSON.parse(key) as [string, number]);
  await deps.store.delete(type, vanished);

  // Commit per batch so a restart mid-sync resumes instead of starting over.
  const batchSize = deps.batchSize ?? 16;
  for (let i = 0; i < changed.length; i += batchSize) {
    const batch = changed.slice(i, i + batchSize);
    const vectors = await deps.embed(
      batch.map(c => embedText(c.title, c.text)),
    );
    await deps.store.upsert(batch, vectors);
  }
  return {
    embedded: changed.length,
    refreshed: stale.length,
    deleted: vanished.length,
  };
}
