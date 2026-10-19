import knexFactory, { Knex } from 'knex';
import { Chunk } from './chunk';
import { ChunkStore } from './ChunkStore';
import { EMBEDDING_DIMENSIONS } from './ollama';

const url = process.env.SEMANTIC_TEST_PG_URL;
const describeDb = url ? describe : describe.skip;

const unit = (i: number) =>
  Array.from({ length: EMBEDDING_DIMENSIONS }, (_, j) => (j === i ? 1 : 0));
const chunk = (type: string, location: string, hash = 'h1'): Chunk => ({
  type,
  location,
  chunkIndex: 0,
  title: `T ${location}`,
  text: `text ${location}`,
  hash,
  document: { title: `T ${location}`, location },
  metaHash: 'm1',
});

describeDb('ChunkStore', () => {
  let db: Knex;
  let store: ChunkStore;

  beforeAll(async () => {
    db = knexFactory({ client: 'pg', connection: url });
    await db.raw('DROP TABLE IF EXISTS semantic_chunks');
    store = new ChunkStore(db);
    await store.ensureSchema();
    await store.ensureSchema(); // idempotent
  });
  afterAll(() => db.destroy());
  beforeEach(() => db('semantic_chunks').delete());

  it('detects the vector extension', async () => {
    await expect(store.hasVectorExtension()).resolves.toBe(true);
  });

  it('upserts and reports hashes per type', async () => {
    await store.upsert(
      [chunk('techdocs', '/a'), chunk('adr', '/b')],
      [unit(0), unit(1)],
    );
    await store.upsert([chunk('techdocs', '/a', 'h2')], [unit(0)]);

    const hashes = await store.hashes('techdocs');
    expect([...hashes.entries()]).toEqual([
      [JSON.stringify(['/a', 0]), { hash: 'h2', metaHash: 'm1' }],
    ]);
  });

  it('deletes only the given keys of the given type', async () => {
    await store.upsert(
      [chunk('techdocs', '/a'), chunk('techdocs', '/b'), chunk('adr', '/a')],
      [unit(0), unit(1), unit(2)],
    );
    await store.delete('techdocs', [['/a', 0]]);

    expect([...(await store.hashes('techdocs')).keys()]).toEqual([
      JSON.stringify(['/b', 0]),
    ]);
    expect((await store.hashes('adr')).size).toBe(1);
  });

  it('returns nearest chunks first, filtered by type', async () => {
    await store.upsert(
      [chunk('techdocs', '/a'), chunk('techdocs', '/b'), chunk('adr', '/c')],
      [unit(0), unit(1), unit(0)],
    );

    const hits = await store.search(unit(0), ['techdocs'], 2);
    expect(hits.map(h => h.location)).toEqual(['/a', '/b']);
    expect(hits[0]).toEqual({
      type: 'techdocs',
      title: 'T /a',
      location: '/a',
      text: 'text /a',
      score: 1,
    });
  });

  it('finds a small type behind many closer chunks of another type via the HNSW index', async () => {
    // One connection with seq and bitmap scans off, so the planner picks the HNSW index.
    const indexDb = knexFactory({
      client: 'pg',
      connection: url,
      pool: {
        min: 1,
        max: 1,
        afterCreate: (
          conn: {
            query: (sql: string, cb: (err: Error | null) => void) => void;
          },
          done: (err: Error | null, conn: unknown) => void,
        ) =>
          conn.query(
            'SET enable_seqscan = off; SET enable_bitmapscan = off',
            err => done(err, conn),
          ),
      },
    });
    try {
      const indexStore = new ChunkStore(indexDb);
      // Distinct vectors spread over separate dimensions keep the HNSW graph sane.
      const spread = (base: number, i: number) => {
        const v: number[] = unit(base);
        v[base + 1 + (i % 700)] = 0.01 * (1 + Math.floor(i / 700));
        return v;
      };
      const near = Array.from({ length: 1000 }, (_, i) =>
        chunk('techdocs', `/near${i}`),
      );
      await indexStore.upsert(
        near,
        near.map((_, i) => spread(0, i)),
      );
      const far = Array.from({ length: 300 }, (_, i) =>
        chunk('adr', `/far${i}`),
      );
      await indexStore.upsert(
        far,
        far.map((_, i) => spread(5, i)),
      );

      await indexDb.raw('ANALYZE semantic_chunks');

      const hits = await indexStore.search(unit(0), ['adr'], 5);
      expect(hits).toHaveLength(5);
      expect(hits.every(h => h.type === 'adr')).toBe(true);
    } finally {
      await indexDb.destroy();
    }
  });

  it('returns nothing for an empty type list', async () => {
    await store.upsert([chunk('techdocs', '/a')], [unit(0)]);
    await expect(store.search(unit(0), [], 5)).resolves.toEqual([]);
  });

  it('refreshes document metadata without touching the embedding', async () => {
    await store.upsert([chunk('techdocs', '/a')], [unit(0)]);
    await store.updateDocuments([
      {
        ...chunk('techdocs', '/a'),
        document: { title: 'New', location: '/a', kind: 'api' },
        metaHash: 'm2',
      },
    ]);

    const [hit] = await store.searchDocuments(
      unit(0),
      ['techdocs'],
      undefined,
      1,
    );
    expect(hit.document).toEqual({
      title: 'New',
      location: '/a',
      kind: 'api',
      text: 'text /a',
    });
    expect(
      (await store.hashes('techdocs')).get(JSON.stringify(['/a', 0])),
    ).toEqual({ hash: 'h1', metaHash: 'm2' });
  });

  it('returns one result per document, nearest first, with a passage as text', async () => {
    const second = {
      ...chunk('techdocs', '/a'),
      chunkIndex: 1,
      text: 'more /a',
    };
    await store.upsert(
      [chunk('techdocs', '/a'), second, chunk('techdocs', '/b')],
      [unit(0), unit(0), unit(1)],
    );

    const hits = await store.searchDocuments(
      unit(0),
      ['techdocs'],
      undefined,
      5,
    );
    expect(hits.map(h => h.document.location)).toEqual(['/a', '/b']);
    expect(hits[0]).toEqual({
      type: 'techdocs',
      document: {
        title: 'T /a',
        location: '/a',
        text: expect.stringMatching(/\/a$/),
      },
    });
  });

  it('applies filters like the keyword engine: scalar, any-of, array fields, empty list', async () => {
    const withDoc = (location: string, extra: Record<string, unknown>) => ({
      ...chunk('techdocs', location),
      document: { title: 'T', location, ...extra },
    });
    await store.upsert(
      [
        withDoc('/a', { kind: 'component' }),
        withDoc('/b', { kind: 'api' }),
        withDoc('/c', { kind: ['component', 'api'] }),
        withDoc('/d', {}),
      ],
      [unit(0), unit(0), unit(0), unit(0)],
    );
    const locations = async (filters: { kind: string | string[] }) =>
      (await store.searchDocuments(unit(0), ['techdocs'], filters, 10))
        .map(h => h.document.location)
        .sort();

    expect(await locations({ kind: 'component' })).toEqual(['/a', '/c']);
    expect(await locations({ kind: ['component', 'api'] })).toEqual([
      '/a',
      '/b',
      '/c',
    ]);
    // A cleared multi-select sends an empty list: no filter, not an SQL error.
    expect(await locations({ kind: [] })).toEqual(['/a', '/b', '/c', '/d']);
  });

  it('never serves rows without metadata: they carry no authorization data', async () => {
    await store.upsert([chunk('techdocs', '/a')], [unit(0)]);
    await db('semantic_chunks').update({ document: null });

    await expect(
      store.searchDocuments(unit(0), ['techdocs'], undefined, 5),
    ).resolves.toEqual([]);
    await expect(store.search(unit(0), ['techdocs'], 5)).resolves.toEqual([]);
  });

  it('returns the permission resourceRef with a hit', async () => {
    await store.upsert(
      [
        {
          ...chunk('techdocs', '/a'),
          document: {
            title: 'T',
            location: '/a',
            authorization: { resourceRef: 'component:default/a' },
          },
        },
      ],
      [unit(0)],
    );
    const [hit] = await store.search(unit(0), ['techdocs'], 5);
    expect(hit.resourceRef).toBe('component:default/a');
  });

  it('returns no documents for an empty type list', async () => {
    await store.upsert([chunk('techdocs', '/a')], [unit(0)]);
    await expect(
      store.searchDocuments(unit(0), [], undefined, 5),
    ).resolves.toEqual([]);
  });

  it('drops documents below the score floor instead of padding with distant ones', async () => {
    await store.upsert(
      [chunk('techdocs', '/near'), chunk('techdocs', '/far')],
      [unit(0), unit(1)], // cosine score 1 and 0 against unit(0)
    );
    const hits = await store.searchDocuments(
      unit(0),
      ['techdocs'],
      undefined,
      5,
      0.5,
    );
    expect(hits.map(h => h.document.location)).toEqual(['/near']);
    await expect(
      store.searchDocuments(
        unit(1).map(x => -x),
        ['techdocs'],
        undefined,
        5,
        0.5,
      ),
    ).resolves.toEqual([]);
  });
});
