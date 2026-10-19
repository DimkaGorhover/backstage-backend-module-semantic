import { IndexableResult, SearchQuery } from '@backstage/plugin-search-common';
import { Knex } from 'knex';
import { Chunk, ChunkDocument, chunkKey } from './chunk';
import { EMBEDDING_DIMENSIONS } from './ollama';

const TABLE = 'semantic_chunks';
// ponytail: fetch 4 chunks per wanted document before de-duplicating; raise if long docs crowd out others.
const CHUNKS_PER_DOCUMENT = 4;

export type StoredHashes = { hash: string; metaHash: string | null };

export type SearchHit = {
  type: string;
  title: string;
  location: string;
  text: string;
  score: number;
  /** document.authorization.resourceRef: the catalog entity whose read permission guards the hit. */
  resourceRef?: string;
};

const toVector = (vector: number[]) => `[${vector.join(',')}]`;

// Same semantics as the Pg keyword engine (DatabaseDocumentStore): every key must match; a list
// means any of; a field may hold the value or an array containing it. An empty list is no filter.
function whereFields(
  query: Knex.QueryBuilder,
  filters: SearchQuery['filters'],
): void {
  for (const [key, value] of Object.entries(filters ?? {})) {
    const values = Array.isArray(value) ? value : [value];
    if (values.length === 0) {
      continue;
    }
    const compare = values.flatMap(v => [
      JSON.stringify({ [key]: v }),
      JSON.stringify({ [key]: [v] }),
    ]);
    query.whereRaw(
      `(${compare.map(() => 'document @> ?').join(' OR ')})`,
      compare,
    );
  }
}

export class ChunkStore {
  constructor(private readonly db: Knex) {}

  async hasVectorExtension(): Promise<boolean> {
    const rows = await this.db('pg_extension')
      .where({ extname: 'vector' })
      .select('extname');
    return rows.length > 0;
  }

  async ensureSchema(): Promise<void> {
    await this.db.raw(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        type        text        NOT NULL,
        location    text        NOT NULL,
        chunk_index integer     NOT NULL,
        title       text        NOT NULL,
        text        text        NOT NULL,
        hash        text        NOT NULL,
        document    jsonb,
        meta_hash   text,
        embedding   vector(${EMBEDDING_DIMENSIONS}) NOT NULL,
        updated_at  timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (type, location, chunk_index)
      )`);
    await this.db.raw(
      `CREATE INDEX IF NOT EXISTS ${TABLE}_embedding_idx ON ${TABLE} USING hnsw (embedding vector_cosine_ops)`,
    );
  }

  async hashes(type: string): Promise<Map<string, StoredHashes>> {
    const rows: Array<{
      location: string;
      chunk_index: number;
      hash: string;
      meta_hash: string | null;
    }> = await this.db(TABLE)
      .where({ type })
      .select('location', 'chunk_index', 'hash', 'meta_hash');
    return new Map(
      rows.map(r => [
        chunkKey(r.location, r.chunk_index),
        { hash: r.hash, metaHash: r.meta_hash },
      ]),
    );
  }

  async upsert(chunks: Chunk[], vectors: number[][]): Promise<void> {
    if (chunks.length === 0) {
      return;
    }
    await this.db(TABLE)
      .insert(
        chunks.map((c, i) => ({
          type: c.type,
          location: c.location,
          chunk_index: c.chunkIndex,
          title: c.title,
          text: c.text,
          hash: c.hash,
          document: JSON.stringify(c.document),
          meta_hash: c.metaHash,
          embedding: toVector(vectors[i]),
          updated_at: this.db.fn.now(),
        })),
      )
      .onConflict(['type', 'location', 'chunk_index'])
      .merge();
  }

  async updateDocuments(chunks: Chunk[]): Promise<void> {
    for (let i = 0; i < chunks.length; i += 500) {
      await this.db.transaction(async trx => {
        for (const c of chunks.slice(i, i + 500)) {
          await trx(TABLE)
            .where({
              type: c.type,
              location: c.location,
              chunk_index: c.chunkIndex,
            })
            .update({
              document: JSON.stringify(c.document),
              meta_hash: c.metaHash,
            });
        }
      });
    }
  }

  async delete(type: string, keys: Array<[string, number]>): Promise<void> {
    for (let i = 0; i < keys.length; i += 500) {
      await this.db(TABLE)
        .where({ type })
        .whereIn(['location', 'chunk_index'], keys.slice(i, i + 500))
        .delete();
    }
  }

  async search(
    vector: number[],
    types: string[],
    limit: number,
  ): Promise<SearchHit[]> {
    if (types.length === 0) {
      return [];
    }
    const v = toVector(vector);
    // The HNSW scan yields only ef_search candidates (default 40) before the
    // type filter runs, so a type-filtered query could come back nearly empty.
    // Iterative scan (pgvector >= 0.8) keeps scanning until `limit` rows pass
    // the filter; strict_order keeps results exactly distance-ordered.
    const rows: Array<
      Omit<SearchHit, 'score' | 'resourceRef'> & {
        score: string | number;
        resource_ref: string | null;
      }
    > = await this.db.transaction(async trx => {
      await trx.raw('SET LOCAL hnsw.iterative_scan = strict_order');
      return (
        trx(TABLE)
          .select(
            'type',
            'title',
            'location',
            'text',
            trx.raw('1 - (embedding <=> ?::vector) AS score', [v]),
            trx.raw(
              "document->'authorization'->>'resourceRef' AS resource_ref",
            ),
          )
          .whereIn('type', types)
          // Rows without the document column have no authorization data: never serve them.
          .whereNotNull('document')
          .orderByRaw('embedding <=> ?::vector', [v])
          .limit(limit)
      );
    });
    return rows.map(({ resource_ref, ...r }) => ({
      ...r,
      score: Number(r.score),
      ...(resource_ref ? { resourceRef: resource_ref } : {}),
    }));
  }

  async searchDocuments(
    vector: number[],
    types: string[],
    filters: SearchQuery['filters'],
    limit: number,
    minScore = -1,
  ): Promise<IndexableResult[]> {
    if (types.length === 0) {
      return [];
    }
    const v = toVector(vector);
    // See search(): iterative scan keeps the type/filter predicates from emptying the HNSW candidates.
    const rows: Array<{
      type: string;
      text: string;
      document: ChunkDocument;
      score: string | number;
    }> = await this.db.transaction(async trx => {
      await trx.raw('SET LOCAL hnsw.iterative_scan = strict_order');
      const query = trx(TABLE)
        .select(
          'type',
          'text',
          'document',
          trx.raw('1 - (embedding <=> ?::vector) AS score', [v]),
        )
        .whereIn('type', types)
        // Rows from before the document column have no authorization data: keep them out of UI search.
        .whereNotNull('document')
        .orderByRaw('embedding <=> ?::vector', [v])
        .limit(limit * CHUNKS_PER_DOCUMENT);
      whereFields(query, filters);
      return query;
    });
    const seen = new Set<string>();
    const results: IndexableResult[] = [];
    for (const row of rows) {
      // Rows come nearest first: once below the floor, everything after is too. The floor is done
      // in JS, not SQL, because a distance predicate would stop the HNSW index from being used.
      if (Number(row.score) < minScore) {
        break;
      }
      const key = JSON.stringify([row.type, row.document.location]);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      results.push({
        type: row.type,
        document: { ...row.document, text: row.text },
      });
      if (results.length === limit) {
        break;
      }
    }
    return results;
  }
}
