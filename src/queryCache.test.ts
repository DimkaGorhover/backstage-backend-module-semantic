import { cacheEmbedQuery } from './queryCache';

describe('cacheEmbedQuery', () => {
  it('embeds a question once and shares an in-flight request', async () => {
    const embed = jest.fn(async (q: string) => [q.length]);
    const cached = cacheEmbedQuery(embed, 2);
    await Promise.all([cached('how to deploy'), cached(' how to deploy ')]);
    expect(embed).toHaveBeenCalledTimes(1);
  });

  it('evicts the least recently used question', async () => {
    const embed = jest.fn(async (q: string) => [q.length]);
    const cached = cacheEmbedQuery(embed, 2);
    await cached('a');
    await cached('b');
    await cached('a'); // a is now the most recent
    await cached('c'); // evicts b
    await cached('a');
    await cached('b');
    expect(embed.mock.calls.map(([q]) => q)).toEqual(['a', 'b', 'c', 'b']);
  });

  it('does not cache failures', async () => {
    const embed = jest
      .fn<Promise<number[]>, [string]>()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue([1]);
    const cached = cacheEmbedQuery(embed, 2);
    await expect(cached('q')).rejects.toThrow('down');
    await expect(cached('q')).resolves.toEqual([1]);
  });
});
