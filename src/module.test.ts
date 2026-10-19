import { mockServices, startTestBackend } from '@backstage/backend-test-utils';
import { actionsRegistryServiceMock } from '@backstage/backend-test-utils/alpha';
import { PgSearchEngine } from '@backstage/plugin-search-backend-module-pg';
import {
  searchEngineRegistryExtensionPoint,
  searchIndexRegistryExtensionPoint,
} from '@backstage/plugin-search-backend-node/alpha';
import knexFactory from 'knex';
import { ChunkStore } from './ChunkStore';
import { HybridSearchEngine } from './HybridSearchEngine';
import { searchModuleSemantic } from './module';

type SemanticData = {
  ollama: { baseUrl: string };
  hybrid?: { enabled: boolean };
};

async function start(semanticSearch?: SemanticData, supported = true) {
  const pgEngine: PgSearchEngine = Object.create(PgSearchEngine.prototype);
  jest.spyOn(PgSearchEngine, 'supported').mockResolvedValue(supported);
  jest.spyOn(PgSearchEngine, 'fromConfig').mockResolvedValue(pgEngine);
  const setSearchEngine = jest.fn();
  const addDecorator = jest.fn();
  const actionsRegistry = actionsRegistryServiceMock.mock();
  // Never connects: every query method used at startup is mocked.
  const knex = knexFactory({ client: 'pg' });

  const backend = await startTestBackend({
    extensionPoints: [
      [searchIndexRegistryExtensionPoint, { addDecorator }],
      [searchEngineRegistryExtensionPoint, { setSearchEngine }],
    ],
    features: [
      searchModuleSemantic,
      mockServices.rootConfig.factory({
        data: {
          app: { baseUrl: 'http://localhost:3000' },
          ...(semanticSearch ? { semanticSearch } : {}),
        },
      }),
      mockServices.database.mock({ getClient: async () => knex }).factory,
      actionsRegistry.factory,
    ],
  });
  await backend.stop();
  await knex.destroy();
  return { pgEngine, setSearchEngine, addDecorator, actionsRegistry };
}

const ollama = { baseUrl: 'http://ollama:11434' };
const storeReady = () => {
  jest
    .spyOn(ChunkStore.prototype, 'hasVectorExtension')
    .mockResolvedValue(true);
  jest.spyOn(ChunkStore.prototype, 'ensureSchema').mockResolvedValue(undefined);
};

describe('searchModuleSemantic', () => {
  afterEach(() => jest.restoreAllMocks());

  it('registers the plain Postgres engine when semantic search is not configured', async () => {
    const { pgEngine, setSearchEngine, addDecorator } = await start();
    expect(setSearchEngine).toHaveBeenCalledTimes(1);
    expect(setSearchEngine).toHaveBeenCalledWith(pgEngine);
    expect(addDecorator).not.toHaveBeenCalled();
  });

  it('still registers the Postgres engine when the vector store cannot be prepared', async () => {
    jest
      .spyOn(ChunkStore.prototype, 'hasVectorExtension')
      .mockResolvedValue(true);
    jest
      .spyOn(ChunkStore.prototype, 'ensureSchema')
      .mockRejectedValue(new Error('access method "hnsw" does not exist'));
    const { pgEngine, setSearchEngine, addDecorator, actionsRegistry } =
      await start({ ollama });

    expect(setSearchEngine).toHaveBeenCalledWith(pgEngine);
    expect(addDecorator).not.toHaveBeenCalled();
    expect(actionsRegistry.register).not.toHaveBeenCalled();
  });

  it('keeps UI search on the Postgres engine while hybrid is disabled', async () => {
    storeReady();
    const { pgEngine, setSearchEngine, addDecorator, actionsRegistry } =
      await start({ ollama });

    expect(setSearchEngine).toHaveBeenCalledWith(pgEngine);
    expect(addDecorator).toHaveBeenCalledTimes(1); // default types: techdocs
    expect(actionsRegistry.register).toHaveBeenCalledTimes(1);
  });

  it('registers the hybrid engine when enabled', async () => {
    storeReady();
    const { setSearchEngine } = await start({
      ollama,
      hybrid: { enabled: true },
    });

    expect(setSearchEngine).toHaveBeenCalledTimes(1);
    expect(setSearchEngine.mock.calls[0][0]).toBeInstanceOf(HybridSearchEngine);
  });

  it('registers no engine when Postgres search is unsupported (search falls back to Lunr)', async () => {
    const { setSearchEngine } = await start({ ollama }, false);
    expect(setSearchEngine).not.toHaveBeenCalled();
  });
});
