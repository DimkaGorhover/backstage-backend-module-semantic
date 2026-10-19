import { LoggerService } from '@backstage/backend-plugin-api';
import { Chunk, toChunks } from './chunk';
import { OnSnapshot } from './SemanticDecoratorFactory';
import { SyncResult } from './syncType';

// ponytail: in-memory per-type lock; fine for 1 replica + cluster-locked scheduler tasks.
export function createSnapshotHandler(deps: {
  model: string;
  logger: LoggerService;
  sync: (type: string, chunks: Chunk[]) => Promise<SyncResult>;
}): OnSnapshot {
  const running = new Set<string>();
  return (type, docs) => {
    if (running.has(type)) {
      deps.logger.info(
        `Semantic sync for ${type} still running; skipping this snapshot`,
      );
      return;
    }
    running.add(type);
    // Not awaited: the keyword index must not wait for embeddings.
    Promise.resolve()
      .then(() =>
        deps.sync(
          type,
          docs.flatMap(doc => toChunks(type, doc, deps.model)),
        ),
      )
      .then(
        r =>
          deps.logger.info(
            `Semantic sync ${type}: embedded ${r.embedded}, refreshed ${r.refreshed}, deleted ${r.deleted}`,
          ),
        e => deps.logger.error(`Semantic sync for ${type} failed: ${e}`),
      )
      .finally(() => running.delete(type));
  };
}
