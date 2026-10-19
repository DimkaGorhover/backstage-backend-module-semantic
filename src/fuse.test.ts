import { IndexableResult } from '@backstage/plugin-search-common';
import { fuse } from './fuse';

const r = (
  location: string,
  type = 'techdocs',
  extra: Partial<IndexableResult> = {},
): IndexableResult => ({
  type,
  document: { title: location, text: '', location },
  ...extra,
});
const locations = (results: IndexableResult[]) =>
  results.map(x => x.document.location);

describe('fuse', () => {
  it('ranks documents found by both searches first', () => {
    expect(
      locations(fuse([r('/k1'), r('/both')], [r('/s1'), r('/both')])),
    ).toEqual(['/both', '/k1', '/s1']);
  });

  it('keeps the keyword hit, with its highlight, for a document found by both', () => {
    const highlight = { preTag: '<b>', postTag: '</b>', fields: { text: 'x' } };
    const [first] = fuse([r('/a', 'techdocs', { highlight })], [r('/a')]);
    expect(first.highlight).toBe(highlight);
    expect(fuse([r('/a', 'techdocs', { highlight })], [r('/a')])).toHaveLength(
      1,
    );
  });

  it('treats the same location of different types as different documents', () => {
    expect(fuse([r('/a', 'adr')], [r('/a', 'techdocs')])).toHaveLength(2);
  });

  it('keeps keyword order when there are no semantic hits', () => {
    expect(locations(fuse([r('/a'), r('/b')], []))).toEqual(['/a', '/b']);
  });
});
