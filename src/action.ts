import { ActionsRegistryService } from '@backstage/backend-plugin-api/alpha';
import { ChunkStore } from './ChunkStore';

export function registerSemanticQueryAction(
  actionsRegistry: ActionsRegistryService,
  deps: {
    store: Pick<ChunkStore, 'search'>;
    embedQuery: (question: string) => Promise<number[]>;
    types: string[];
    appBaseUrl: string;
  },
): void {
  actionsRegistry.register({
    name: 'semantic-query',
    title: 'Semantic Documentation Search',
    description: `
Finds documentation passages by meaning, across: ${deps.types.join(', ')}.
Pass the user's whole question, in its original language (a multilingual embedding model matches across languages). Returns the most relevant passages, best first,
each with a url — answer from the passages and cite the urls.
Use search.query instead for exact names, IDs or error strings.
    `,
    attributes: { readOnly: true },
    schema: {
      input: z =>
        z.object({
          question: z
            .string()
            .min(1)
            .describe('The question, in its original language'),
          types: z
            .array(z.string())
            .optional()
            .describe(`Restrict to these types: ${deps.types.join(', ')}`),
          limit: z
            .number()
            .int()
            .min(1)
            .max(20)
            .default(5)
            .describe('Number of passages, 1-20. Defaults to 5.'),
        }),
      output: z =>
        z.object({
          results: z.array(
            z.object({
              type: z.string(),
              title: z.string(),
              location: z.string(),
              url: z.string().describe('Absolute link to cite'),
              text: z.string().describe('Passage text'),
              score: z.number().describe('Cosine similarity, 1 = identical'),
            }),
          ),
        }),
    },
    action: async ({ input }) => {
      const types = (input.types ?? deps.types).filter(t =>
        deps.types.includes(t),
      );
      const vector = await deps.embedQuery(input.question);
      const hits = await deps.store.search(vector, types, input.limit);
      return {
        output: {
          results: hits.map(h => ({
            ...h,
            url: new URL(h.location, deps.appBaseUrl).toString(),
          })),
        },
      };
    },
  });
}
