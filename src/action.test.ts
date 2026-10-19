import { mockCredentials } from '@backstage/backend-test-utils';
import {
  AuthorizePermissionRequest,
  AuthorizeResult,
} from '@backstage/plugin-permission-common';
import { z } from 'zod/v3';
import { registerSemanticQueryAction } from './action';

const hit = {
  type: 'techdocs',
  title: 'MCP Server',
  location: '/docs/x/#mcp',
  text: 't',
  score: 0.8,
};

const credentials = mockCredentials.user();

function setup(hits: object[] = [hit]) {
  const register = jest.fn();
  const search = jest.fn().mockResolvedValue(hits);
  const embedQuery = jest.fn().mockResolvedValue([0.1]);
  const authorize = jest.fn(
    async (requests: AuthorizePermissionRequest[], _options: object) =>
      requests.map(r => ({
        result: r.resourceRef?.endsWith('/secret')
          ? AuthorizeResult.DENY
          : AuthorizeResult.ALLOW,
      })),
  );
  registerSemanticQueryAction(
    { register },
    {
      store: { search },
      embedQuery,
      permissions: { authorize },
      types: ['techdocs', 'adr'],
      appBaseUrl: 'https://backstage.example.com',
    },
  );
  const options = register.mock.calls[0][0];
  return { options, search, embedQuery, authorize };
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
    const { options, search, embedQuery, authorize } = setup();
    const result = await options.action({
      input: { question: 'how?', limit: 3 },
      credentials,
    });

    expect(embedQuery).toHaveBeenCalledWith('how?');
    expect(search).toHaveBeenCalledWith([0.1], ['techdocs', 'adr'], 3);
    expect(result.output.results).toEqual([
      { ...hit, url: 'https://backstage.example.com/docs/x/#mcp' },
    ]);
    expect(authorize).not.toHaveBeenCalled();
  });

  it('drops hits whose entity the caller may not read', async () => {
    const { options, authorize } = setup([
      { ...hit, location: '/open', resourceRef: 'component:default/open' },
      { ...hit, location: '/secret', resourceRef: 'component:default/secret' },
      { ...hit, location: '/again', resourceRef: 'component:default/open' },
    ]);
    const result = await options.action({
      input: { question: 'q', limit: 5 },
      credentials,
    });

    expect(
      result.output.results.map((r: { location: string }) => r.location),
    ).toEqual(['/open', '/again']);
    expect(result.output.results[0]).not.toHaveProperty('resourceRef');
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(authorize.mock.calls[0][0]).toHaveLength(2);
    expect(authorize.mock.calls[0][1]).toEqual({ credentials });
  });

  it('drops unknown types instead of failing', async () => {
    const { options, search } = setup();
    await options.action({
      input: { question: 'q', limit: 5, types: ['adr', 'bogus'] },
      credentials,
    });
    expect(search).toHaveBeenCalledWith([0.1], ['adr'], 5);
  });
});
