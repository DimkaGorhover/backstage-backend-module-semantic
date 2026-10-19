import { z } from 'zod/v3';
import { registerSemanticQueryAction } from './action';

const hit = {
  type: 'techdocs',
  title: 'MCP Server',
  location: '/docs/x/#mcp',
  text: 't',
  score: 0.8,
};

function setup() {
  const register = jest.fn();
  const search = jest.fn().mockResolvedValue([hit]);
  const embedQuery = jest.fn().mockResolvedValue([0.1]);
  registerSemanticQueryAction(
    { register },
    {
      store: { search },
      embedQuery,
      types: ['techdocs', 'adr'],
      appBaseUrl: 'https://backstage.example.com',
    },
  );
  const options = register.mock.calls[0][0];
  return { options, search, embedQuery };
}

describe('semantic-query action', () => {
  it('registers a read-only action', () => {
    const { options } = setup();
    expect(options.name).toBe('semantic-query');
    expect(options.attributes).toEqual({ readOnly: true });
  });

  it('validates input', () => {
    const input = setup().options.schema.input(z);
    expect(input.parse({ question: 'q' })).toEqual({ question: 'q', limit: 5 });
    expect(() => input.parse({ question: '' })).toThrow();
    expect(() => input.parse({ question: 'q', limit: 0 })).toThrow();
    expect(() => input.parse({ question: 'q', limit: 21 })).toThrow();
  });

  it('embeds the question and returns hits with absolute urls', async () => {
    const { options, search, embedQuery } = setup();
    const result = await options.action({
      input: { question: 'how?', limit: 3 },
    });

    expect(embedQuery).toHaveBeenCalledWith('how?');
    expect(search).toHaveBeenCalledWith([0.1], ['techdocs', 'adr'], 3);
    expect(result.output.results).toEqual([
      { ...hit, url: 'https://backstage.example.com/docs/x/#mcp' },
    ]);
  });

  it('drops unknown types instead of failing', async () => {
    const { options, search } = setup();
    await options.action({
      input: { question: 'q', limit: 5, types: ['adr', 'bogus'] },
    });
    expect(search).toHaveBeenCalledWith([0.1], ['adr'], 5);
  });
});
