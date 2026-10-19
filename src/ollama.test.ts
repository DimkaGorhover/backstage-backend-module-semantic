import { createOllamaEmbed, EMBEDDING_DIMENSIONS } from './ollama';

const vector = () => Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0.1);
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe('createOllamaEmbed', () => {
  const embed = createOllamaEmbed({
    baseUrl: 'http://ollama:11434/',
    model: 'bge-m3',
    numThread: 2,
  });
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchSpy.mockRestore());

  it('posts inputs with pinned threads and keep_alive', async () => {
    fetchSpy.mockResolvedValue(reply({ embeddings: [vector(), vector()] }));

    await expect(embed(['a', 'b'])).resolves.toHaveLength(2);

    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('http://ollama:11434/api/embed');
    expect(JSON.parse(init!.body as string)).toEqual({
      model: 'bge-m3',
      input: ['a', 'b'],
      keep_alive: -1,
      options: { num_thread: 2 },
    });
  });

  it('throws on HTTP errors with the response text', async () => {
    fetchSpy.mockResolvedValue(
      new Response('model not found', { status: 404 }),
    );
    await expect(embed(['a'])).rejects.toThrow(/HTTP 404 model not found/);
  });

  it('throws when the vector size does not match the table', async () => {
    fetchSpy.mockResolvedValue(reply({ embeddings: [[1, 2, 3]] }));
    await expect(embed(['a'])).rejects.toThrow(/3-dim vectors.*expects 1024/);
  });

  it('throws when the count does not match the inputs', async () => {
    fetchSpy.mockResolvedValue(reply({ embeddings: [vector()] }));
    await expect(embed(['a', 'b'])).rejects.toThrow(
      /1 embeddings for 2 inputs/,
    );
  });
});
