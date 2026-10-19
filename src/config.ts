import { Config } from '@backstage/config';

export type SemanticSearchConfig = {
  baseUrl: string;
  model: string;
  numThread: number;
  types: string[];
  hybrid: {
    enabled: boolean;
    minWords: number;
    timeoutMs: number;
    minScore: number;
  };
};

export function readSemanticSearchConfig(
  config: Config,
): SemanticSearchConfig | undefined {
  const baseUrl = config.getOptionalString('semanticSearch.ollama.baseUrl');
  if (!baseUrl) {
    return undefined;
  }
  return {
    baseUrl,
    model: config.getOptionalString('semanticSearch.ollama.model') ?? 'bge-m3',
    numThread: config.getOptionalNumber('semanticSearch.ollama.numThread') ?? 2,
    types: config.getOptionalStringArray('semanticSearch.types') ?? [
      'techdocs',
      'adr',
      'announcements',
    ],
    hybrid: {
      enabled:
        config.getOptionalBoolean('semanticSearch.hybrid.enabled') ?? false,
      minWords: config.getOptionalNumber('semanticSearch.hybrid.minWords') ?? 3,
      timeoutMs:
        config.getOptionalNumber('semanticSearch.hybrid.timeoutMs') ?? 1000,
      minScore:
        config.getOptionalNumber('semanticSearch.hybrid.minScore') ?? 0.5,
    },
  };
}
