import { ConfigReader } from '@backstage/config';
import { readSemanticSearchConfig } from './config';

describe('readSemanticSearchConfig', () => {
  it('is disabled when baseUrl is not set', () => {
    expect(readSemanticSearchConfig(new ConfigReader({}))).toBeUndefined();
  });

  it('applies defaults', () => {
    const config = new ConfigReader({
      semanticSearch: { ollama: { baseUrl: 'http://ollama:11434' } },
    });
    expect(readSemanticSearchConfig(config)).toEqual({
      baseUrl: 'http://ollama:11434',
      model: 'bge-m3',
      numThread: 2,
      types: ['techdocs', 'adr', 'announcements'],
      hybrid: { enabled: false, minWords: 3, timeoutMs: 1000, minScore: 0.5 },
    });
  });

  it('reads explicit values', () => {
    const config = new ConfigReader({
      semanticSearch: {
        ollama: { baseUrl: 'http://o:1', model: 'm', numThread: 4 },
        types: ['techdocs'],
        hybrid: { enabled: true, minWords: 2, timeoutMs: 500, minScore: 0.6 },
      },
    });
    expect(readSemanticSearchConfig(config)).toEqual({
      baseUrl: 'http://o:1',
      model: 'm',
      numThread: 4,
      types: ['techdocs'],
      hybrid: { enabled: true, minWords: 2, timeoutMs: 500, minScore: 0.6 },
    });
  });

  it('reads hybrid.enabled from an env-substituted string', () => {
    const config = new ConfigReader({
      semanticSearch: {
        ollama: { baseUrl: 'http://o:1' },
        hybrid: { enabled: 'true' },
      },
    });
    expect(readSemanticSearchConfig(config)?.hybrid.enabled).toBe(true);
  });
});
