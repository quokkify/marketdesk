import { Ok } from '../../../domain/shared/Result';
import { OFFLINE_AI_NOTICE, type IAIProvider } from '../../../domain/ports/IAIProvider';
import type { IProductRepository } from '../../../domain/repositories/interfaces/IProductRepository';
import type { IListingRepository } from '../../../domain/repositories/interfaces/IListingRepository';
import type { IMarketplaceRepository } from '../../../domain/repositories/interfaces/IMarketplaceRepository';
import type { IPriceResearchRepository } from '../../../domain/repositories/interfaces/IPriceResearchRepository';
import { ProductAssistanceGraph } from '../ProductAssistanceGraph';
import type { ProductAIDraftService } from '../ProductAIDraftService';
import type { ListingSeoInput } from '../../../domain/agents/MarketDeskAgentCatalog';

const draft = { mode: 'title' as const, fields: { name: 'Camera' }, confidence: 0.7,
  uncertainFields: [], missingInfoQuestions: [], notes: [] };

const storedEstimate = (reasoning = 'Comparable used offers', hiddenReason: string | null = null) => ({
  lastEstimate: { hiddenReason, estimate: { startPrice: 95, floorPrice: 80, reasoning, confidence: 'medium' } },
});

function setup(options: {
  listing?: object;
  stored?: object | null;
  researchError?: Error;
  analyzeListingSeo?: IAIProvider['analyzeListingSeo'];
  run?: object | null;
  dismissed?: object[];
  logger?: { warn: jest.Mock };
  description?: string;
  failEvidenceReads?: boolean;
} = {}) {
  const generateDraft = jest.fn(async () => Ok(draft));
  const product = {
    id: 'p1', workspaceId: 'w1', name: 'Camera', description: options.description ?? 'Camera with lens and accessories.',
    category: 'Cameras', condition: 'good', tags: [], imageCount: 1,
    costPrice: { amount: 60, currency: 'PLN' }, sellingPrice: { amount: 100, currency: 'PLN' },
    updatedAt: new Date('2026-09-25T10:00:00.000Z'),
  };
  const listing = options.listing ?? {
    id: 'l1', productId: 'p1', marketplaceId: 'm1', status: 'expired', marketplaceListingId: 'olx-1',
    updatedAt: new Date('2026-09-25T10:00:00.000Z'),
    price: { amount: 100, currency: 'PLN' },
  };
  const findProduct = jest.fn(async () => product);
  const findListing = jest.fn(async () => listing);
  const findMarketplace = jest.fn(async () => ({ id: 'm1', key: 'olx' }));
  const findResearch = jest.fn(async () => {
    if (options.researchError) throw options.researchError;
    return options.stored === undefined ? storedEstimate() : options.stored;
  });
  const analyzeListingSeo = jest.fn(options.analyzeListingSeo ?? (async () => ({
    recommendations: [{ field: 'description' as const, proposedValue: 'Camera with lens and bag.', rationale: 'More detail.' }],
    disclaimer: 'Review before applying.',
  })));
  const graph = new ProductAssistanceGraph(
    { generateDraft } as unknown as ProductAIDraftService,
    { findByIdForWorkspace: findProduct } as unknown as IProductRepository,
    { findByIdForWorkspace: findListing } as unknown as IListingRepository,
    { findByIdForWorkspace: findMarketplace } as unknown as IMarketplaceRepository,
    { findByProduct: findResearch } as unknown as IPriceResearchRepository,
    { analyzeListingSeo } as unknown as IAIProvider,
    {
      events: { findDismissedByProduct: jest.fn(async () => {
        if (options.failEvidenceReads) throw new Error('db down');
        return options.dismissed ?? [];
      }) },
      responseRuns: { findLatestCompleted: jest.fn(async () => {
        if (options.failEvidenceReads) throw new Error('db down');
        return options.run ?? null;
      }) },
    },
    undefined,
    { logger: options.logger },
  );
  return { graph, generateDraft, findResearch, analyzeListingSeo };
}

const searchRun = {
  id: 'r1', productId: 'p1', listingId: 'l1', graphVersion: '1', status: 'completed', stage: null, signal: null,
  probes: [{ status: 'ok', query: 'camera lens', position: 12, total: 80, checked: 80, cards: [], firstPageSize: 40 }],
  findings: [], fingerprint: 'f', errorCode: null,
  createdAt: new Date().toISOString(), completedAt: new Date().toISOString(),
};

const seoAnswer = (field: 'title' | 'description', proposedValue: string) => async () => ({
  recommendations: [{ field, proposedValue, rationale: 'Because.' }],
  disclaimer: 'Review before applying.',
});

describe('ProductAssistanceGraph', () => {
  it('routes pre-creation drafting through the injected Hermes provider service', async () => {
    const s = setup();
    expect(await s.graph.generateDraft('w1', { mode: 'title', title: 'Camera' })).toEqual(draft);
    expect(s.generateDraft).toHaveBeenCalledWith({ mode: 'title', title: 'Camera', workspaceId: 'w1' });
  });

  it('revives with the stored research estimate as the price and asks no price model', async () => {
    const s = setup();
    const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
    expect(s.findResearch).toHaveBeenCalledWith('w1', 'p1');
    expect(s.analyzeListingSeo).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      aiIssues: [],
      price: { current: 100, proposed: 95, currency: 'PLN', rationale: 'Comparable used offers' },
      description: { proposed: 'Camera with lens and bag.' },
    });
  });

  it('names the price as an issue and proposes none when no estimate is stored', async () => {
    const s = setup({ stored: null });
    const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
    expect(result.aiIssues).toEqual(['price']);
    expect(result.price).toBeUndefined();
  });

  it('names the price as an issue when the research holds no estimate yet', async () => {
    const s = setup({ stored: { lastEstimate: null } });
    const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
    expect(result.aiIssues).toEqual(['price']);
  });

  it('offers no price from an estimate the price check hides', async () => {
    const s = setup({ stored: storedEstimate('Comparable used offers', 'low_confidence') });
    const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
    expect(result.aiIssues).toEqual(['price']);
    expect(result.price).toBeUndefined();
  });

  it('names the price as an issue when the research cannot be read, and still proposes', async () => {
    const s = setup({ researchError: new Error('db down') });
    const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
    expect(result.aiIssues).toEqual(['price']);
    expect(result.price).toBeUndefined();
    expect(result.description).toMatchObject({ proposed: 'Camera with lens and bag.' });
  });

  it('offers no price built from offline heuristics', async () => {
    const s = setup({ stored: storedEstimate(`${OFFLINE_AI_NOTICE} The current price is kept.`) });
    const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
    expect(result.price).toBeUndefined();
  });

  it('survives a failed copy step and names it', async () => {
    const s = setup({ analyzeListingSeo: async () => { throw new Error('Hermes down'); } });
    const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
    expect(result.aiIssues).toEqual(['copy']);
    expect(result.price).toMatchObject({ proposed: 95 });
  });

  describe('revive copy evidence and rules', () => {
    it('sends search measurements and rejected values to the agent', async () => {
      const s = setup({
        run: searchRun,
        dismissed: [{ type: 'suggested_better_title', proposedChange: { to: 'Old rejected title' } }],
      });
      await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
      const input = s.analyzeListingSeo.mock.calls[0][0] as ListingSeoInput;
      expect(input.search?.queries[0]).toMatchObject({ query: 'camera lens', position: 12 });
      expect(input.limits.titleMaxLength).toBe(70);
      expect(input.rejected.title).toEqual(['Old rejected title']);
      expect(input.listing.marketplace).toBe('olx');
    });

    it('does not offer a description with a seller note', async () => {
      const logger = { warn: jest.fn() };
      const s = setup({ logger, analyzeListingSeo: seoAnswer('description', 'Camera with lens. Please confirm the battery before publishing.') });
      const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
      expect(result.description).toBeUndefined();
      expect(result.aiIssues).not.toContain('copy');
      expect(logger.warn).toHaveBeenCalledWith(
        { listingId: 'l1', field: 'description', reasons: expect.arrayContaining(['seller_note']) },
        expect.any(String),
      );
    });

    it('does not offer a title equal to a dismissed one', async () => {
      const s = setup({
        dismissed: [{ type: 'suggested_better_title', proposedChange: { to: 'Camera Pro Kit' } }],
        analyzeListingSeo: seoAnswer('title', 'camera pro kit'),
      });
      const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
      expect(result.title).toBeUndefined();
      expect(result.aiIssues).not.toContain('copy');
    });

    it('still drops a title over 70 characters without an aiIssue', async () => {
      const s = setup({ analyzeListingSeo: seoAnswer('title', 'C'.repeat(71)) });
      const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
      expect(result.title).toBeUndefined();
      expect(result.aiIssues).not.toContain('copy');
    });

    it('leaves out a blank proposed value', async () => {
      const s = setup({ analyzeListingSeo: seoAnswer('description', '   ') });
      const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
      expect(result.description).toBeUndefined();
      expect(result.aiIssues).not.toContain('copy');
    });

    it('does not name copy as an issue when the evidence reads fail', async () => {
      const logger = { warn: jest.fn() };
      const s = setup({ failEvidenceReads: true, logger });
      const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
      expect(result.aiIssues).toEqual([]);
      expect(result.description).toMatchObject({ proposed: 'Camera with lens and bag.' });
      const input = s.analyzeListingSeo.mock.calls[0][0] as ListingSeoInput;
      expect(input.search).toBeNull();
      expect(input.rejected).toEqual({ title: [], description: [] });
    });

    it('names copy as an issue, keeps the rest and logs no text when the input exceeds the schema', async () => {
      const description = `SECRET-DESCRIPTION ${'x'.repeat(2100)}`;
      const logger = { warn: jest.fn() };
      const s = setup({ description, logger });
      const result = await s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' });
      expect(s.analyzeListingSeo).not.toHaveBeenCalled();
      expect(result.aiIssues).toContain('copy');
      expect(result.title).toBeUndefined();
      expect(result.description).toBeUndefined();
      expect(result.price).toMatchObject({ proposed: 95 });
      expect(result.priceGuard).toBeDefined();
      expect(result.missingFacts).toBeDefined();
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('SECRET-DESCRIPTION');
    });
  });

  it('refuses a listing that is not expired before calling Hermes', async () => {
    const s = setup({ listing: { id: 'l1', productId: 'p1', marketplaceId: 'm1', status: 'live',
      marketplaceListingId: 'olx-1', updatedAt: new Date(), price: { amount: 100, currency: 'PLN' } } });
    await expect(s.graph.proposeRevival({ workspaceId: 'w1', listingId: 'l1' })).rejects.toThrow();
    expect(s.analyzeListingSeo).not.toHaveBeenCalled();
    expect(s.findResearch).not.toHaveBeenCalled();
  });
});
