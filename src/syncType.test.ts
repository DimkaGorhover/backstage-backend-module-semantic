import { Chunk, chunkKey } from './chunk';
import { syncType } from './syncType';

const chunk = (location: string, hash = 'h1', metaHash = 'm1'): Chunk => ({
  type: 'techdocs',
  location,
  chunkIndex: 0,
  title: 'T',
  text: `text ${location}`,
  hash,
  document: { title: 'T', location },
  metaHash,
});

function fakes(failOnCall?: number) {
  const rows = new Map<string, Chunk>();
  const embedCalls: string[][] = [];
  const store = {
    async hashes() {
      return new Map(
        [...rows].map(([k, c]) => [k, { hash: c.hash, metaHash: c.metaHash }]),
      );
    },
    async upsert(chunks: Chunk[]) {
      chunks.forEach(c => rows.set(chunkKey(c.location, c.chunkIndex), c));
    },
    async updateDocuments(chunks: Chunk[]) {
      chunks.forEach(c => rows.set(chunkKey(c.location, c.chunkIndex), c));
    },
    async delete(_type: string, keys: Array<[string, number]>) {
      keys.forEach(([l, i]) => rows.delete(chunkKey(l, i)));
    },
  };
  const embed = async (inputs: string[]) => {
    embedCalls.push(inputs);
    if (embedCalls.length === failOnCall) {
      throw new Error('ollama down');
    }
    return inputs.map(() => [0]);
  };
  return { rows, embedCalls, deps: { store, embed, batchSize: 1 } };
}

describe('syncType', () => {
  it('embeds everything on the first run and nothing on an unchanged rerun', async () => {
    const f = fakes();
    await expect(
      syncType('techdocs', [chunk('/a'), chunk('/b')], f.deps),
    ).resolves.toEqual({ embedded: 2, refreshed: 0, deleted: 0 });
    await expect(
      syncType('techdocs', [chunk('/a'), chunk('/b')], f.deps),
    ).resolves.toEqual({ embedded: 0, refreshed: 0, deleted: 0 });
    expect(f.embedCalls).toEqual([['T\ntext /a'], ['T\ntext /b']]);
  });

  it('re-embeds only changed chunks and deletes vanished ones', async () => {
    const f = fakes();
    await syncType('techdocs', [chunk('/a'), chunk('/b')], f.deps);
    await expect(
      syncType('techdocs', [chunk('/a', 'h2')], f.deps),
    ).resolves.toEqual({ embedded: 1, refreshed: 0, deleted: 1 });
    expect([...f.rows.keys()]).toEqual([chunkKey('/a', 0)]);
  });

  it('refreshes metadata-only changes without embedding', async () => {
    const f = fakes();
    await syncType('techdocs', [chunk('/a')], f.deps);
    await expect(
      syncType('techdocs', [chunk('/a', 'h1', 'm2')], f.deps),
    ).resolves.toEqual({ embedded: 0, refreshed: 1, deleted: 0 });
    expect(f.embedCalls).toHaveLength(1);
    expect(f.rows.get(chunkKey('/a', 0))?.metaHash).toBe('m2');
  });

  it('backfills rows stored before metadata existed without embedding', async () => {
    const f = fakes();
    const stored = {
      hashes: async () =>
        new Map([[chunkKey('/a', 0), { hash: 'h1', metaHash: null }]]),
    };
    const deps = { ...f.deps, store: { ...f.deps.store, ...stored } };
    await expect(syncType('techdocs', [chunk('/a')], deps)).resolves.toEqual({
      embedded: 0,
      refreshed: 1,
      deleted: 0,
    });
    expect(f.embedCalls).toEqual([]);
  });

  it('ignores an empty snapshot instead of deleting everything', async () => {
    const f = fakes();
    await syncType('techdocs', [chunk('/a')], f.deps);
    await expect(syncType('techdocs', [], f.deps)).resolves.toEqual({
      embedded: 0,
      refreshed: 0,
      deleted: 0,
    });
    expect(f.rows.size).toBe(1);
  });

  it('keeps finished batches when embedding fails midway, and resumes', async () => {
    const f = fakes(2);
    await expect(
      syncType('techdocs', [chunk('/a'), chunk('/b')], f.deps),
    ).rejects.toThrow('ollama down');
    expect([...f.rows.keys()]).toEqual([chunkKey('/a', 0)]);

    await expect(
      syncType('techdocs', [chunk('/a'), chunk('/b')], f.deps),
    ).resolves.toEqual({ embedded: 1, refreshed: 0, deleted: 0 });
  });

  it('still refreshes stale and deletes vanished chunks when embedding fails midway', async () => {
    const f = fakes();
    await syncType(
      'techdocs',
      [chunk('/a'), chunk('/b'), chunk('/gone')],
      f.deps,
    );
    const failing = fakes(1);
    f.rows.forEach((c, k) => failing.rows.set(k, c));
    await expect(
      syncType(
        'techdocs',
        [chunk('/a', 'h1', 'm2'), chunk('/b', 'h2')],
        failing.deps,
      ),
    ).rejects.toThrow('ollama down');
    expect(failing.rows.get(chunkKey('/a', 0))?.metaHash).toBe('m2');
    expect(failing.rows.has(chunkKey('/gone', 0))).toBe(false);
  });

  it('embeds duplicate keys in one snapshot once', async () => {
    const f = fakes();
    await expect(
      syncType('techdocs', [chunk('/a'), chunk('/a')], f.deps),
    ).resolves.toEqual({ embedded: 1, refreshed: 0, deleted: 0 });
  });
});
