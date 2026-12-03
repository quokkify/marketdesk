// Built-in heuristics used when the Hermes Agent API is not configured or not
// reachable. Expected values are hand-checked literals derived from the C1 brief.

import { OfflineHeuristicAIProvider } from '../OfflineHeuristicAIProvider';
import { Product, type CreateProductProps } from '../../../domain/entities/Product';
import {
  listingSeoOutputSchema,
  type ListingSeoInput,
} from '../../../domain/agents/MarketDeskAgentCatalog';
import { money, unwrap } from '../../../domain/testkit/support';

const endsWithOfflineNotice = expect.stringMatching(
  / Heuristic offline suggestion; Hermes was not consulted\.$/,
);

function buildProduct(overrides: Partial<CreateProductProps> = {}): Product {
  return unwrap(
    Product.create({
      id: 'p1',
      workspaceId: 'w1',
      sku: 'SKU-1',
      name: 'Leather sneaker',
      description: 'Classic leather sneakers in size 42, lightly worn, with no scuffs, tears, stain.',
      costPrice: money(80),
      sellingPrice: money(120),
      condition: 'good',
      category: 'clothing',
      images: ['a.jpg', 'b.jpg', 'c.jpg'],
      tags: ['sneakers'],
      ...overrides,
    }),
  );
}

describe('OfflineHeuristicAIProvider', () => {
  const provider = new OfflineHeuristicAIProvider();

  it('reports itself as the offline source, so its results are never labelled Hermes', async () => {
    await expect(provider.activeProvider()).resolves.toBe('offline');
  });

  describe('generateTitle', () => {
    it('tidies spacing, capitalizes the first letter and appends the missing condition', async () => {
      const title = await provider.generateTitle(
        buildProduct({ name: 'retro   sneakers  size 42' }),
        null,
      );

      expect(title).toBe('Retro sneakers size 42 - Good condition');
    });

    it('does not repeat a condition the title already names', async () => {
      const title = await provider.generateTitle(
        buildProduct({ name: 'Desk lamp, like new', condition: 'like_new' }),
        null,
      );

      expect(title).toBe('Desk lamp, like new');
    });

    it('leaves a first word that carries its own capitals untouched', async () => {
      const title = await provider.generateTitle(
        buildProduct({ name: 'iPhone 13 128 GB', condition: 'new' }),
        null,
      );

      expect(title).toBe('iPhone 13 128 GB - New');
    });

    it('shortens a long title at a word boundary to fit 70 characters with the condition', async () => {
      const title = await provider.generateTitle(
        buildProduct({
          name: 'Vintage leather messenger bag with brass buckles, adjustable shoulder strap and laptop sleeve',
          condition: 'fair',
        }),
        null,
      );

      expect(title).toBe('Vintage leather messenger bag with brass buckles - Fair condition');
    });

    it('offline title never stacks condition suffixes', async () => {
      const product = buildProduct({ name: 'Camera', condition: 'good' });

      const first = await provider.generateTitle(product, null);
      unwrap(product.rename(first));
      unwrap(product.updateCondition('fair'));
      const second = await provider.generateTitle(product, null);

      expect(first).toBe('Camera - Good condition');
      expect(second).toBe('Camera - Fair condition');
    });

    it('collapses condition suffixes that already stacked into the current one', async () => {
      const title = await provider.generateTitle(
        buildProduct({ name: 'Camera - Good condition - Fair condition', condition: 'fair' }),
        null,
      );

      expect(title).toBe('Camera - Fair condition');
    });

    it('appends nothing when the title already names another condition', async () => {
      const title = await provider.generateTitle(
        buildProduct({ name: 'Like new desk lamp', condition: 'good' }),
        null,
      );

      expect(title).toBe('Like new desk lamp');
    });

    it.each([
      { name: 'New Balance 574 sneakers', condition: 'good', expected: 'New Balance 574 sneakers - Good condition' },
      { name: 'New Era cap', condition: 'like_new', expected: 'New Era cap - Like new' },
      { name: 'New Balance 574', condition: 'new', expected: 'New Balance 574 - New' },
    ] as const)(
      'regression: the bare word "new" does not count as a named condition ($name)',
      async ({ name, condition, expected }) => {
        // Only full condition phrases ("Like new", "Good condition") count: "New" starts brands.
        const title = await provider.generateTitle(buildProduct({ name, condition }));

        expect(title).toBe(expected);
      },
    );

    it('appends nothing when the condition is unknown', async () => {
      const title = await provider.generateTitle(
        buildProduct({ name: 'Desk lamp', condition: 'unknown' }),
        null,
      );

      expect(title).toBe('Desk lamp');
    });
  });

  describe('analyzeListing', () => {
    it('scores a listing that meets every threshold 100 with no suggestions', async () => {
      const analysis = await provider.analyzeListing(buildProduct());

      expect(analysis).toEqual({ score: 100, suggestions: [] });
    });

    it('deducts 20 points for each element just below its threshold', async () => {
      const analysis = await provider.analyzeListing(
        buildProduct({
          name: 'Leather boots!',
          description: 'Classic leather sneakers in size 42, lightly worn, with no scuffs, tear, stain.',
          images: ['a.jpg', 'b.jpg'],
          tags: [],
        }),
      );

      expect(analysis.score).toBe(20);
      expect(analysis.suggestions).toEqual([
        expect.stringMatching(/at least 3 photos/i),
        expect.stringMatching(/description/i),
        expect.stringMatching(/tags/i),
        expect.stringMatching(/title/i),
      ]);
    });

    it('counts a listing without photos as both missing photos and too few photos', async () => {
      const analysis = await provider.analyzeListing(buildProduct({ images: [] }));

      expect(analysis.score).toBe(60);
      expect(analysis.suggestions).toEqual([
        expect.stringMatching(/has no photos/i),
        expect.stringMatching(/at least 3 photos/i),
      ]);
    });
  });

  describe('analyzeListingSeo', () => {
    it('recommends the tidied title and description, each labelled as offline', async () => {
      const messyDescription = '  classic retro sneakers.   Lightly worn.\n\n\n\nNo box.  ';
      const input: ListingSeoInput = {
        product: {
          id: 'p1',
          name: 'retro   sneakers',
          description: messyDescription,
          category: 'clothing',
          condition: 'good',
          tags: ['retro'],
          imageCount: 2,
        },
        listing: {
          id: 'l1',
          title: 'retro   sneakers',
          description: messyDescription,
          marketplace: 'olx',
        },
        marketplaceCategoryPath: null,
        limits: { titleMaxLength: 70 },
        search: null,
        rejected: { title: [], description: [] },
      };

      const output = await provider.analyzeListingSeo(input, 'balanced');

      expect(output).toEqual({
        recommendations: [
          {
            field: 'title',
            proposedValue: 'Retro sneakers - Good condition',
            rationale: endsWithOfflineNotice,
          },
          {
            field: 'description',
            proposedValue: 'Classic retro sneakers. Lightly worn.\n\nNo box.',
            rationale: endsWithOfflineNotice,
          },
        ],
        disclaimer: 'Heuristic offline suggestion; Hermes was not consulted.',
      });
      expect(listingSeoOutputSchema.safeParse(output).success).toBe(true);
    });

    it('returns the same recommendations with full 1.1.0 evidence as without it', async () => {
      const base: ListingSeoInput = {
        product: {
          id: 'p1', name: 'retro   sneakers', description: '  classic retro sneakers.  ',
          category: 'clothing', condition: 'good', tags: ['retro'], imageCount: 2,
        },
        listing: { id: 'l1', title: 'retro   sneakers', description: '  classic retro sneakers.  ', marketplace: 'olx' },
        marketplaceCategoryPath: null,
        limits: { titleMaxLength: 70 },
        search: null,
        rejected: { title: [], description: [] },
      };
      const full: ListingSeoInput = {
        ...base,
        marketplaceCategoryPath: ['Moda', 'Obuwie'],
        search: {
          checkedAt: '2026-12-03T10:00:00.000Z',
          queries: [{ query: 'retro sneakers', position: null, checked: 50, total: 120 }],
          missingWords: ['vintage'],
        },
        rejected: { title: ['Sneakers'], description: ['Nice shoes.'] },
      };

      expect(await provider.analyzeListingSeo(full, 'balanced')).toEqual(await provider.analyzeListingSeo(base, 'balanced'));
    });

    it('returns no recommendations when the heuristic changes nothing', async () => {
      const input: ListingSeoInput = {
        product: {
          id: 'p1',
          name: 'Retro sneakers - Good condition',
          description: 'Classic retro sneakers. Lightly worn.',
          category: 'clothing',
          condition: 'good',
          tags: ['retro'],
          imageCount: 3,
        },
        listing: null,
        marketplaceCategoryPath: null,
        limits: { titleMaxLength: 70 },
        search: null,
        rejected: { title: [], description: [] },
      };

      const output = await provider.analyzeListingSeo(input, 'precise');

      expect(output).toEqual({
        recommendations: [],
        disclaimer: 'Heuristic offline suggestion; Hermes was not consulted.',
      });
    });
  });
});
