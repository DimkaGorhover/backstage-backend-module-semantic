import { IndexableDocument } from '@backstage/plugin-search-common';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SemanticDecoratorFactory } from './SemanticDecoratorFactory';

const docA = { title: 'A', text: 'a', location: '/a' };
const docB = { title: 'B', text: 'b', location: '/b' };

function sink(out: IndexableDocument[]) {
  return new Writable({
    objectMode: true,
    write(doc: IndexableDocument, _enc, done) {
      out.push(doc);
      done();
    },
  });
}

describe('SemanticDecoratorFactory', () => {
  it('applies to its own type only', () => {
    expect(new SemanticDecoratorFactory('adr', jest.fn()).types).toEqual([
      'adr',
    ]);
  });

  it('passes documents through unchanged and reports one snapshot at the end', async () => {
    const onSnapshot = jest.fn();
    const decorator = await new SemanticDecoratorFactory(
      'techdocs',
      onSnapshot,
    ).getDecorator();
    const out: IndexableDocument[] = [];

    await pipeline(Readable.from([docA, docB]), decorator, sink(out));

    expect(out).toEqual([docA, docB]);
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledWith('techdocs', [docA, docB]);
  });

  it('reports nothing when the collator fails', async () => {
    const onSnapshot = jest.fn();
    const decorator = await new SemanticDecoratorFactory(
      'techdocs',
      onSnapshot,
    ).getDecorator();
    const failing = new Readable({
      objectMode: true,
      read() {
        this.push(docA);
        this.destroy(new Error('collator failed'));
      },
    });

    await expect(pipeline(failing, decorator, sink([]))).rejects.toThrow(
      'collator failed',
    );
    expect(onSnapshot).not.toHaveBeenCalled();
  });
});
