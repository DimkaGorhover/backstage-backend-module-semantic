import {
  DocumentDecoratorFactory,
  IndexableDocument,
} from '@backstage/plugin-search-common';
import { Transform } from 'node:stream';

/** Receives the complete document set of one successful collator run. Must never throw. */
export type OnSnapshot = (type: string, docs: IndexableDocument[]) => void;

/**
 * Pass-through decorator: documents flow to the keyword index untouched. A copy is handed to
 * `onSnapshot` only when the stream ends cleanly, so a failed run never deletes vectors.
 * getDecorator() is not told its type, hence one factory per type.
 */
export class SemanticDecoratorFactory implements DocumentDecoratorFactory {
  readonly types: string[];

  constructor(
    private readonly type: string,
    private readonly onSnapshot: OnSnapshot,
  ) {
    this.types = [type];
  }

  async getDecorator(): Promise<Transform> {
    const { type, onSnapshot } = this;
    const docs: IndexableDocument[] = [];
    return new Transform({
      objectMode: true,
      transform(doc: IndexableDocument, _enc, done) {
        docs.push(doc);
        done(null, doc);
      },
      flush(done) {
        onSnapshot(type, docs);
        done();
      },
    });
  }
}
