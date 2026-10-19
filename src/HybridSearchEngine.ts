import { LoggerService } from '@backstage/backend-plugin-api';
import {
  QueryRequestOptions,
  QueryTranslator,
  SearchEngine,
} from '@backstage/plugin-search-backend-node';
import {
  IndexableResult,
  IndexableResultSet,
  SearchQuery,
} from '@backstage/plugin-search-common';
import { fuse } from './fuse';

export type SemanticSearch = (
  term: string,
  types: string[],
  filters: SearchQuery['filters'],
  limit: number,
) => Promise<IndexableResult[]>;

// ponytail: fused window (100 keyword + 25 semantic hits); pages past it are not served for hybrid
// queries. Carry both offsets in the cursor if users ever page that deep.
const KEYWORD_CANDIDATES = 100;
const SEMANTIC_CANDIDATES = 25;
// Same default as PgSearchEngine.
const DEFAULT_PAGE_SIZE = 25;
// After a semantic failure (Ollama down or busy with a sync), serve keyword-only for this long instead
// of making every query wait for the embedding timeout.
const COOLDOWN_MS = 30_000;

// Same cursor format as PgSearchEngine: base64 of the page index.
const encodePage = (page: number) =>
  Buffer.from(String(page), 'utf-8').toString('base64');
const decodePage = (cursor?: string) => {
  const page = Number(Buffer.from(cursor ?? '', 'base64').toString('utf-8'));
  return Number.isSafeInteger(page) && page > 0 ? page : 0;
};

/**
 * Keyword search (Pg) plus semantic search (pgvector), fused by rank. Indexing, short queries
 * (names, IDs), types without vectors and every semantic failure stay plain keyword search.
 */
export class HybridSearchEngine implements SearchEngine {
  private semanticPausedUntil = 0;

  constructor(
    private readonly deps: {
      keyword: SearchEngine;
      semantic: SemanticSearch;
      semanticTypes: string[];
      minWords: number;
      logger: LoggerService;
      /** Called after each semantic failure (once per cooldown); errors are ignored. */
      onSemanticFailure?: () => void;
    },
  ) {}

  setTranslator(translator: QueryTranslator): void {
    this.deps.keyword.setTranslator(translator);
  }

  getIndexer(type: string) {
    return this.deps.keyword.getIndexer(type);
  }

  async query(
    query: SearchQuery,
    options?: QueryRequestOptions,
  ): Promise<IndexableResultSet> {
    const { keyword, semanticTypes, minWords } = this.deps;
    const page = decodePage(query.pageCursor);
    // A garbage cursor would reach Pg as OFFSET NaN (HTTP 500); hand it only valid pages.
    const keywordQuery = {
      ...query,
      pageCursor: page > 0 ? encodePage(page) : undefined,
    };
    const types = query.types?.length
      ? query.types.filter(t => semanticTypes.includes(t))
      : semanticTypes;
    const words = query.term.trim().split(/\s+/).filter(Boolean).length;
    if (
      types.length === 0 ||
      words < minWords ||
      Date.now() < this.semanticPausedUntil
    ) {
      return keyword.query(keywordQuery, options);
    }

    const [keywordHits, semanticHits] = await Promise.all([
      keyword.query(
        { ...query, pageCursor: undefined, pageLimit: KEYWORD_CANDIDATES },
        options,
      ),
      this.semantic(query, types),
    ]);
    if (semanticHits.length === 0) {
      return keyword.query(keywordQuery, options);
    }

    const fused = fuse(keywordHits.results, semanticHits);
    const pageSize = query.pageLimit || DEFAULT_PAGE_SIZE;
    const start = page * pageSize;
    const semanticOnly = fused.length - keywordHits.results.length;
    return {
      results: fused
        .slice(start, start + pageSize)
        .map((result, i) => ({ ...result, rank: start + i + 1 })),
      numberOfResults:
        (keywordHits.numberOfResults ?? keywordHits.results.length) +
        semanticOnly,
      nextPageCursor:
        start + pageSize < fused.length ? encodePage(page + 1) : undefined,
      previousPageCursor: page > 0 ? encodePage(page - 1) : undefined,
    };
  }

  private async semantic(
    query: SearchQuery,
    types: string[],
  ): Promise<IndexableResult[]> {
    try {
      return await this.deps.semantic(
        query.term,
        types,
        query.filters,
        SEMANTIC_CANDIDATES,
      );
    } catch (error) {
      this.semanticPausedUntil = Date.now() + COOLDOWN_MS;
      this.deps.logger.warn(
        `Semantic half of hybrid search failed, serving keyword results for ${
          COOLDOWN_MS / 1000
        } s: ${error}`,
      );
      try {
        this.deps.onSemanticFailure?.();
      } catch {
        // a failing hook must never break the search path
      }
      return [];
    }
  }
}
