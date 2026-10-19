import { mockServices } from '@backstage/backend-test-utils';
import {
  IndexableResult,
  IndexableResultSet,
  SearchQuery,
} from '@backstage/plugin-search-common';
import { HybridSearchEngine } from './HybridSearchEngine';

const hit = (location: string, type = 'techdocs'): IndexableResult => ({
  type,
  document: { title: location, text: '', location },
});
const page = (n: number) => Buffer.from(String(n)).toString('base64');
const locations = (set: IndexableResultSet) =>
  set.results.map(r => r.document.location);

function setup(
  semanticHits: IndexableResult[] | Error = [hit('/s1')],
  onSemanticFailure?: () => void,
) {
  const keywordResult: IndexableResultSet = {
    results: [hit('/k1'), hit('/k2')],
    numberOfResults: 2,
  };
  const keyword = {
    query: jest.fn(async (_q: SearchQuery) => keywordResult),
    getIndexer: jest.fn(),
    setTranslator: jest.fn(),
  };
  const semantic = jest.fn(async () => {
    if (semanticHits instanceof Error) {
      throw semanticHits;
    }
    return semanticHits;
  });
  const logger = mockServices.logger.mock();
  const engine = new HybridSearchEngine({
    keyword,
    semantic,
    semanticTypes: ['techdocs', 'adr'],
    minWords: 3,
    logger,
    onSemanticFailure,
  });
  return { engine, keyword, keywordResult, semantic, logger };
}

describe('HybridSearchEngine', () => {
  afterEach(() => jest.restoreAllMocks());

  it('passes short queries straight to the keyword engine', async () => {
    const { engine, keyword, keywordResult, semantic } = setup();
    const query = { term: 'deploy guide', types: ['techdocs'] };
    await expect(engine.query(query)).resolves.toBe(keywordResult);
    expect(keyword.query).toHaveBeenCalledWith(query, undefined);
    expect(semantic).not.toHaveBeenCalled();
  });

  it('passes queries for types without vectors straight through', async () => {
    const { engine, semantic } = setup();
    await engine.query({
      term: 'how do I deploy',
      types: ['software-catalog'],
    });
    expect(semantic).not.toHaveBeenCalled();
  });

  it('fuses keyword and semantic hits for natural-language queries', async () => {
    const { engine, keyword, semantic } = setup();
    const filters = { kind: 'component' };
    const result = await engine.query(
      {
        term: 'how do I deploy',
        types: ['techdocs', 'software-catalog'],
        filters,
      },
      { token: 't' },
    );

    expect(semantic).toHaveBeenCalledWith(
      'how do I deploy',
      ['techdocs'],
      filters,
      25,
    );
    expect(keyword.query).toHaveBeenCalledWith(
      {
        term: 'how do I deploy',
        types: ['techdocs', 'software-catalog'],
        filters,
        pageCursor: undefined,
        pageLimit: 100,
      },
      { token: 't' },
    );
    expect(locations(result)).toEqual(['/k1', '/s1', '/k2']);
    expect(result.results.map(r => r.rank)).toEqual([1, 2, 3]);
    expect(result.numberOfResults).toBe(3);
    expect(result.nextPageCursor).toBeUndefined();
    expect(result.previousPageCursor).toBeUndefined();
  });

  it('uses every vector type when the query names none', async () => {
    const { engine, semantic } = setup();
    await engine.query({ term: 'how do I deploy' });
    expect(semantic).toHaveBeenCalledWith(
      'how do I deploy',
      ['techdocs', 'adr'],
      undefined,
      25,
    );
  });

  it('pages through the fused list with Pg-compatible cursors', async () => {
    const { engine } = setup([hit('/s1'), hit('/s2'), hit('/s3')]);
    const first = await engine.query({ term: 'how do I deploy', pageLimit: 2 });
    expect(first.results).toHaveLength(2);
    expect(first.nextPageCursor).toBe(page(1));

    const second = await engine.query({
      term: 'how do I deploy',
      pageLimit: 2,
      pageCursor: page(1),
    });
    expect(second.results.map(r => r.rank)).toEqual([3, 4]);
    expect(second.previousPageCursor).toBe(page(0));
    expect(second.nextPageCursor).toBe(page(2));
  });

  it('treats an invalid or negative page cursor as the first page', async () => {
    const { engine } = setup();
    for (const pageCursor of [
      'garbage!!',
      page(-3),
      // Number.isInteger(1e21) is true; encodePage would emit "1e+21" and Pg an astronomical OFFSET.
      Buffer.from(String(1e21)).toString('base64'),
    ]) {
      const result = await engine.query({
        term: 'how do I deploy',
        pageCursor,
      });
      expect(result.results[0].rank).toBe(1);
    }
  });

  it('never hands an invalid page cursor to the keyword engine (Pg would run OFFSET NaN)', async () => {
    const { engine, keyword } = setup();
    await engine.query({ term: 'mcp', pageCursor: 'garbage!!' });
    expect(keyword.query).toHaveBeenLastCalledWith(
      { term: 'mcp', pageCursor: undefined },
      undefined,
    );
  });

  it('serves the plain keyword result when the semantic half fails', async () => {
    const { engine, keyword, keywordResult, logger } = setup(
      new Error('The operation was aborted due to timeout'),
    );
    const query = { term: 'how do I deploy', pageCursor: page(1) };
    await expect(engine.query(query)).resolves.toBe(keywordResult);
    expect(keyword.query).toHaveBeenLastCalledWith(query, undefined);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('aborted due to timeout'),
    );
  });

  it('calls onSemanticFailure once when the semantic half fails', async () => {
    const onSemanticFailure = jest.fn();
    const { engine } = setup(new Error('down'), onSemanticFailure);
    await engine.query({ term: 'how do I deploy' });
    expect(onSemanticFailure).toHaveBeenCalledTimes(1);
  });

  it('does not call onSemanticFailure on success', async () => {
    const onSemanticFailure = jest.fn();
    const { engine } = setup([hit('/s1')], onSemanticFailure);
    await engine.query({ term: 'how do I deploy' });
    expect(onSemanticFailure).not.toHaveBeenCalled();
  });

  it('still serves keyword results when onSemanticFailure throws', async () => {
    const { engine, keywordResult } = setup(new Error('down'), () => {
      throw new Error('boom');
    });
    await expect(engine.query({ term: 'how do I deploy' })).resolves.toBe(
      keywordResult,
    );
  });

  it('skips the semantic half for 30 s after a failure', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000);
    const { engine, semantic, keyword, keywordResult } = setup(
      new Error('down'),
    );
    const query = { term: 'how do I deploy' };

    await engine.query(query);
    expect(semantic).toHaveBeenCalledTimes(1);

    keyword.query.mockClear();
    await expect(engine.query(query)).resolves.toBe(keywordResult);
    expect(semantic).toHaveBeenCalledTimes(1); // paused: no wait on Ollama
    expect(keyword.query).toHaveBeenCalledTimes(1); // and no second keyword query

    now.mockReturnValue(1_000 + 30_001);
    await engine.query(query);
    expect(semantic).toHaveBeenCalledTimes(2);
  });

  it('serves the plain keyword result when nothing is semantically close', async () => {
    const { engine, keyword, keywordResult } = setup([]);
    const query = { term: 'how do I deploy' };
    await expect(engine.query(query)).resolves.toBe(keywordResult);
    expect(keyword.query).toHaveBeenLastCalledWith(query, undefined);
  });

  it('delegates indexing and translation to the keyword engine', async () => {
    const { engine, keyword } = setup();
    await engine.getIndexer('techdocs');
    engine.setTranslator(q => q);
    expect(keyword.getIndexer).toHaveBeenCalledWith('techdocs');
    expect(keyword.setTranslator).toHaveBeenCalled();
  });
});
