import { mockServices } from '@backstage/backend-test-utils';
import { Chunk } from './chunk';
import { createSnapshotHandler } from './snapshotHandler';
import { SyncResult } from './syncType';

const flush = () => new Promise(resolve => setImmediate(resolve));
const docs = [{ title: 'A', text: 'hello world', location: '/a' }];

describe('createSnapshotHandler', () => {
  it('chunks the snapshot, runs one sync per type at a time, and logs the result', async () => {
    const logger = mockServices.logger.mock();
    const calls: Array<[string, Chunk[]]> = [];
    const releases: Array<() => void> = [];
    const sync = (type: string, chunks: Chunk[]) => {
      calls.push([type, chunks]);
      return new Promise<SyncResult>(resolve => {
        releases.push(() =>
          resolve({ embedded: chunks.length, refreshed: 0, deleted: 0 }),
        );
      });
    };
    const handle = createSnapshotHandler({ model: 'm', logger, sync });

    handle('techdocs', docs);
    handle('techdocs', docs); // still running: skipped
    handle('adr', docs); // other type: runs
    await flush();
    expect(calls.map(([type]) => type)).toEqual(['techdocs', 'adr']);
    expect(calls[0][1][0]).toMatchObject({
      type: 'techdocs',
      location: '/a',
      text: 'hello world',
    });

    releases.forEach(release => release());
    await flush();
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('adr: embedded 1, refreshed 0, deleted 0'),
    );

    handle('techdocs', docs);
    await flush();
    expect(calls).toHaveLength(3);
  });

  it('logs failures and never throws', async () => {
    const logger = mockServices.logger.mock();
    const handle = createSnapshotHandler({
      model: 'm',
      logger,
      sync: () => {
        throw new Error('ollama down');
      },
    });

    expect(() => handle('techdocs', docs)).not.toThrow();
    await flush();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('techdocs failed: Error: ollama down'),
    );

    handle('techdocs', docs); // flag was cleared
    await flush();
    expect(logger.error).toHaveBeenCalledTimes(2);
  });
});
