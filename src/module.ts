import {
  coreServices,
  createBackendModule,
} from '@backstage/backend-plugin-api';
import { actionsRegistryServiceRef } from '@backstage/backend-plugin-api/alpha';
import { PgSearchEngine } from '@backstage/plugin-search-backend-module-pg';
import { SearchEngine } from '@backstage/plugin-search-backend-node';
import {
  searchEngineRegistryExtensionPoint,
  searchIndexRegistryExtensionPoint,
} from '@backstage/plugin-search-backend-node/alpha';
import { registerSemanticQueryAction } from './action';
import { ChunkStore } from './ChunkStore';
import { readSemanticSearchConfig } from './config';
import { HybridSearchEngine } from './HybridSearchEngine';
import { createOllamaEmbed } from './ollama';
import { cacheEmbedQuery } from './queryCache';
import { SemanticDecoratorFactory } from './SemanticDecoratorFactory';
import { createSnapshotHandler } from './snapshotHandler';
import { syncType } from './syncType';

export const searchModuleSemantic = createBackendModule({
  pluginId: 'search',
  moduleId: 'semantic',
  register(reg) {
    reg.registerInit({
      deps: {
        config: coreServices.rootConfig,
        logger: coreServices.logger,
        database: coreServices.database,
        permissions: coreServices.permissions,
        indexRegistry: searchIndexRegistryExtensionPoint,
        engineRegistry: searchEngineRegistryExtensionPoint,
        actionsRegistry: actionsRegistryServiceRef,
      },
      async init({
        config,
        logger,
        database,
        permissions,
        indexRegistry,
        engineRegistry,
        actionsRegistry,
      }) {
        // Replaces @backstage/plugin-search-backend-module-pg: the search plugin accepts one engine only.
        if (!(await PgSearchEngine.supported(database))) {
          logger.warn(
            'Postgres search engine is not supported; search falls back to the in-memory Lunr engine',
          );
          return;
        }
        const keyword = await PgSearchEngine.fromConfig(config, {
          database,
          logger,
        });
        // The finally below registers the keyword engine on every early return; a configuration
        // error (e.g. an invalid SEMANTIC_SEARCH_HYBRID) still propagates and fails startup.
        let engine: SearchEngine = keyword;
        try {
          const settings = readSemanticSearchConfig(config);
          if (!settings) {
            logger.info(
              'Semantic search disabled: semanticSearch.ollama.baseUrl is not set',
            );
            return;
          }
          let store: ChunkStore;
          try {
            store = new ChunkStore(await database.getClient());
            if (!(await store.hasVectorExtension())) {
              logger.warn(
                'Semantic search disabled: pgvector extension "vector" is not installed in this database',
              );
              return;
            }
            await store.ensureSchema();
          } catch (error) {
            logger.warn(
              'Semantic search disabled: could not prepare the vector store',
              error instanceof Error ? error : new Error(String(error)),
            );
            return;
          }

          const embed = createOllamaEmbed(settings);
          const onSnapshot = createSnapshotHandler({
            model: settings.model,
            logger,
            sync: (type, chunks) => syncType(type, chunks, { store, embed }),
          });
          for (const type of settings.types) {
            indexRegistry.addDecorator({
              factory: new SemanticDecoratorFactory(type, onSnapshot),
            });
          }
          registerSemanticQueryAction(actionsRegistry, {
            store,
            embedQuery: async question => (await embed([question]))[0],
            permissions,
            types: settings.types,
            appBaseUrl: config.getString('app.baseUrl'),
          });
          logger.info(
            `Semantic search enabled for ${settings.types.join(', ')} using ${
              settings.model
            }`,
          );

          if (settings.hybrid.enabled) {
            // Short timeout: a UI search falls back to keyword results rather than wait for Ollama.
            const embedForSearch = createOllamaEmbed({
              ...settings,
              timeoutMs: settings.hybrid.timeoutMs,
            });
            const embedQuery = cacheEmbedQuery(
              async question => (await embedForSearch([question]))[0],
            );
            engine = new HybridSearchEngine({
              keyword,
              semantic: async (term, types, filters, limit) =>
                store.searchDocuments(
                  await embedQuery(term),
                  types,
                  filters,
                  limit,
                  settings.hybrid.minScore,
                ),
              semanticTypes: settings.types,
              minWords: settings.hybrid.minWords,
              logger,
              // An aborted request also aborts Ollama's model load, so warm the model with the
              // long-timeout client; the engine's 30 s cooldown bounds this to once per 30 s.
              onSemanticFailure: () => {
                embed(['warm-up']).catch(() => {});
              },
            });
            logger.info(
              `Hybrid search enabled: queries of ${settings.hybrid.minWords}+ words fuse semantic hits (timeout ${settings.hybrid.timeoutMs} ms, min score ${settings.hybrid.minScore})`,
            );
          }
        } finally {
          engineRegistry.setSearchEngine(engine);
        }
      },
    });
  },
});
