import { createHash } from 'node:crypto';
import { IndexableDocument } from '@backstage/plugin-search-common';

/** The indexed document without its full text; stored per chunk for UI result rendering, filters and permissions. */
// Collators add their own fields (kind, entityTitle, createdAt, ...); IndexableDocument does not declare them.
export type ChunkDocument = Omit<IndexableDocument, 'text'> &
  Record<string, unknown>;

export type Chunk = {
  type: string;
  location: string;
  chunkIndex: number;
  title: string;
  text: string;
  hash: string;
  document: ChunkDocument;
  metaHash: string;
};

const CHUNK_WORDS = 200;
const CHUNK_OVERLAP = 40;

const ENTITIES: Record<string, string> = {
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
  '&amp;': '&',
};

export function toPlainText(html: string | undefined): string {
  return (html ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(lt|gt|quot|#39|nbsp|amp);/g, entity => ENTITIES[entity])
    .replace(/\s+/g, ' ')
    .trim();
}

export function embedText(title: string, text: string): string {
  return `${title}\n${text}`;
}

export function chunkKey(location: string, chunkIndex: number): string {
  return JSON.stringify([location, chunkIndex]);
}

export function toChunks(
  type: string,
  doc: IndexableDocument,
  model: string,
): Chunk[] {
  const { text: _text, ...document } = doc;
  const metaHash = createHash('sha256')
    .update(JSON.stringify(document))
    .digest('hex');
  const words = toPlainText(doc.text).split(' ').filter(Boolean);
  const chunks: Chunk[] = [];
  for (
    let start = 0;
    start < words.length;
    start += CHUNK_WORDS - CHUNK_OVERLAP
  ) {
    const text = words.slice(start, start + CHUNK_WORDS).join(' ');
    chunks.push({
      type,
      location: doc.location,
      chunkIndex: chunks.length,
      title: doc.title,
      text,
      hash: createHash('sha256')
        .update(`${model}\n${embedText(doc.title, text)}`)
        .digest('hex'),
      document,
      metaHash,
    });
    if (start + CHUNK_WORDS >= words.length) {
      break;
    }
  }
  return chunks;
}
