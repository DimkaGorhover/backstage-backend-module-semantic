import { chunkKey, embedText, toChunks, toPlainText } from './chunk';

const words = (n: number) =>
  Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
const doc = (text: string) => ({ title: 'Title', text, location: '/docs/a' });

describe('toPlainText', () => {
  it('strips tags, decodes entities once and collapses whitespace', () => {
    expect(toPlainText('<p>a &amp; <code>b</code>\n\n c</p>')).toBe('a & b c');
    expect(toPlainText('&amp;lt;')).toBe('&lt;');
  });

  it('treats missing text as empty', () => {
    expect(toPlainText(undefined)).toBe('');
  });
});

describe('toChunks', () => {
  it('returns no chunks for empty or tag-only text', () => {
    expect(toChunks('techdocs', doc(''), 'm')).toEqual([]);
    expect(toChunks('techdocs', doc('<p> </p>'), 'm')).toEqual([]);
  });

  it('keeps a 200-word doc in one chunk', () => {
    const chunks = toChunks('techdocs', doc(words(200)), 'm');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      type: 'techdocs',
      location: '/docs/a',
      chunkIndex: 0,
      title: 'Title',
    });
  });

  it('splits into 200-word windows with 40-word overlap', () => {
    const chunks = toChunks('adr', doc(words(450)), 'm');
    expect(chunks.map(c => c.chunkIndex)).toEqual([0, 1, 2]);
    expect(chunks[1].text.startsWith('w160 ')).toBe(true);
    expect(chunks[2].text.startsWith('w320 ')).toBe(true);
    expect(chunks[2].text.endsWith('w449')).toBe(true);
  });

  it('hashes model + embedded text', () => {
    const [a] = toChunks('techdocs', doc('hello'), 'm1');
    const [b] = toChunks('techdocs', doc('hello'), 'm1');
    const [c] = toChunks('techdocs', doc('hello'), 'm2');
    expect(a.hash).toBe(b.hash);
    expect(a.hash).not.toBe(c.hash);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('carries the document fields except text, hashed separately from the embedding', () => {
    const source = {
      ...doc('hello'),
      kind: 'component',
      authorization: { resourceRef: 'component:default/a' },
    };
    const [a] = toChunks('techdocs', source, 'm');
    expect(a.document).toEqual({
      title: 'Title',
      location: '/docs/a',
      kind: 'component',
      authorization: { resourceRef: 'component:default/a' },
    });
    expect(a.metaHash).toMatch(/^[0-9a-f]{64}$/);

    const changed = { ...source, kind: 'api' };
    const [b] = toChunks('techdocs', changed, 'm');
    expect(b.hash).toBe(a.hash); // metadata alone never forces a re-embed
    expect(b.metaHash).not.toBe(a.metaHash);
  });
});

describe('embedText / chunkKey', () => {
  it('embeds the title with the chunk, without a task prefix', () => {
    expect(embedText('T', 'x')).toBe('T\nx');
  });

  it('round-trips the key', () => {
    expect(JSON.parse(chunkKey('/docs/a#b', 3))).toEqual(['/docs/a#b', 3]);
  });
});
