// AIProviderSelector routes every AI call to Hermes or to the offline heuristics
// according to HERMES_PROVIDER_MODE and the Hermes health probe.

import { ServiceUnavailableError } from '../../../domain/shared/DomainError';
import { AIProviderSelector } from '../AIProviderSelector';
import { HermesHealthProbe } from '../HermesHealthProbe';
import type { IAIProvider } from '../../../domain/ports/IAIProvider';
import type { ListingSeoInput } from '../../../domain/agents/MarketDeskAgentCatalog';
import { Product } from '../../../domain/entities/Product';
import { Listing } from '../../../domain/entities/Listing';
import { StubAIProvider, money, unwrap } from '../../../domain/testkit/support';

const originalFetch = globalThis.fetch;

const product = unwrap(
  Product.create({
    id: 'p1',
    workspaceId: 'w1',
    sku: 'SKU-1',
    name: 'Leather sneaker',
    description: 'Classic leather sneakers in size 42, lightly worn.',
    costPrice: money(80),
    sellingPrice: money(120),
    condition: 'good',
    category: 'clothing',
  }),
);

const listing = unwrap(
  Listing.create({ id: 'l1', productId: 'p1', marketplaceId: 'm1', price: money(120) }),
);

const seoInput: ListingSeoInput = {
  product: {
    id: 'p1',
    name: 'Leather sneaker',
    description: 'Classic leather sneakers in size 42, lightly worn.',
    category: 'clothing',
    condition: 'good',
    tags: [],
    imageCount: 0,
  },
  listing: null,
  marketplaceCategoryPath: null,
  limits: { titleMaxLength: 70 },
  search: null,
  rejected: { title: [], description: [] },
};

const hermes = new StubAIProvider(undefined, 'Title from Hermes');
const offline = new StubAIProvider(undefined, 'Title from offline heuristics');

const hermesTimeout = async (): Promise<never> => {
  throw new Error('Hermes API request timed out after 120000ms');
};
const timingOutHermes: IAIProvider = {
  estimatePrice: hermesTimeout,
  generateTitle: hermesTimeout,
  analyzeListing: hermesTimeout,
  analyzeListingSeo: hermesTimeout,
};

const PROBE_CHECKED_AT = new Date('2026-10-24T08:00:00.000Z');

function probe(
  configured: boolean,
  reachable: boolean,
  toolsSafe = true,
  enabledToolsets: string[] = [],
) {
  return {
    isConfigured: () => configured,
    reachability: async () => ({ reachable, toolsSafe, enabledToolsets, checkedAt: PROBE_CHECKED_AT }),
  };
}

const isoTimestamp = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

describe('AIProviderSelector', () => {
  let offlineSpy: jest.SpyInstance;

  beforeEach(() => {
    offlineSpy = jest.spyOn(offline, 'generateTitle');
  });

  afterEach(() => {
    offlineSpy.mockRestore();
    globalThis.fetch = originalFetch;
  });

  it('selector in auto mode uses offline when Hermes is not configured', async () => {
    const fetchMock = jest.fn<Promise<Response>, [string | URL, RequestInit?]>();
    globalThis.fetch = fetchMock as typeof fetch;
    const selector = new AIProviderSelector({
      hermes,
      offline,
      mode: 'auto',
      probe: new HermesHealthProbe({ apiUrl: 'http://127.0.0.1:8642/v1', apiKey: '' }),
    });

    const title = await selector.generateTitle(product, null);

    expect(title).toBe('Title from offline heuristics');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('selector in auto mode uses Hermes when it is configured and reachable', async () => {
    const selector = new AIProviderSelector({ hermes, offline, mode: 'auto', probe: probe(true, true) });

    await expect(selector.generateTitle(product, null)).resolves.toBe('Title from Hermes');
  });

  it('selector in auto mode uses offline when configured Hermes is unreachable', async () => {
    const selector = new AIProviderSelector({ hermes, offline, mode: 'auto', probe: probe(true, false) });

    await expect(selector.generateTitle(product, null)).resolves.toBe('Title from offline heuristics');
  });

  it('selector in auto mode re-checks Hermes on every call', async () => {
    let reachable = false;
    const selector = new AIProviderSelector({
      hermes,
      offline,
      mode: 'auto',
      probe: {
        isConfigured: () => true,
        reachability: async () => ({
          reachable,
          toolsSafe: reachable,
          enabledToolsets: [],
          checkedAt: new Date(),
        }),
      },
    });

    const whileDown = await selector.generateTitle(product, null);
    reachable = true;
    const afterRecovery = await selector.generateTitle(product, null);

    expect(whileDown).toBe('Title from offline heuristics');
    expect(afterRecovery).toBe('Title from Hermes');
  });

  it('selector in auto mode uses offline when reachable Hermes has tools enabled', async () => {
    const selector = new AIProviderSelector({
      hermes,
      offline,
      mode: 'auto',
      probe: probe(true, true, false, ['terminal']),
    });

    await expect(selector.generateTitle(product, null)).resolves.toBe('Title from offline heuristics');
    await expect(selector.activeProvider()).resolves.toBe('offline');
  });

  it('selector in hermes mode passes Hermes errors through when Hermes is tools-safe', async () => {
    const selector = new AIProviderSelector({
      hermes: timingOutHermes,
      offline,
      mode: 'hermes',
      probe: probe(true, true),
    });
    const estimateContext = { product, listing, daysLive: null, research: null };

    await expect(selector.estimatePrice(estimateContext)).rejects.toThrow('Hermes API request timed out');
    await expect(selector.generateTitle(product, null)).rejects.toThrow('Hermes API request timed out');
    await expect(selector.analyzeListing(product)).rejects.toThrow('Hermes API request timed out');
    await expect(selector.analyzeListingSeo(seoInput, 'balanced')).rejects.toThrow(
      'Hermes API request timed out',
    );
  });

  it('selector in hermes mode refuses every call when Hermes has tools enabled', async () => {
    const guardedHermes: IAIProvider = {
      estimatePrice: jest.fn(),
      generateTitle: jest.fn(),
      analyzeListing: jest.fn(),
      analyzeListingSeo: jest.fn(),
    };
    const selector = new AIProviderSelector({
      hermes: guardedHermes,
      offline,
      mode: 'hermes',
      probe: probe(true, true, false, ['terminal', 'memory']),
    });
    const estimateContext = { product, listing, daysLive: null, research: null };
    const calls = [
      () => selector.estimatePrice(estimateContext),
      () => selector.generateTitle(product, null),
      () => selector.analyzeListing(product),
      () => selector.analyzeListingSeo(seoInput, 'balanced'),
    ];

    for (const call of calls) {
      const error = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ServiceUnavailableError);
      expect((error as ServiceUnavailableError).message).toBe(
        'Hermes AI is refused because its API server has tools enabled',
      );
      expect(((error as ServiceUnavailableError).cause as Error).message).toContain('terminal, memory');
    }
    for (const method of Object.values(guardedHermes)) expect(method).not.toHaveBeenCalled();
  });

  it('selector in hermes mode refuses every call when Hermes is unreachable', async () => {
    const selector = new AIProviderSelector({
      hermes,
      offline,
      mode: 'hermes',
      probe: probe(true, false, false),
    });

    const error = await selector.generateTitle(product, null).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableError);
    expect((error as ServiceUnavailableError).message).toBe('Hermes AI is not reachable in this environment');
    expect(offlineSpy).not.toHaveBeenCalled();
  });

  it('selector in hermes mode refuses without asking the probe when Hermes is not configured', async () => {
    const reachability = jest.fn();
    const selector = new AIProviderSelector({
      hermes,
      offline,
      mode: 'hermes',
      probe: { isConfigured: () => false, reachability },
    });

    const error = await selector.generateTitle(product, null).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableError);
    expect((error as ServiceUnavailableError).message).toBe('Hermes AI is not reachable in this environment');
    expect(reachability).not.toHaveBeenCalled();
  });

  it('selector in hermes mode names an unreadable toolset list in the refusal cause', async () => {
    const selector = new AIProviderSelector({
      hermes,
      offline,
      mode: 'hermes',
      probe: probe(true, true, false, []),
    });

    const error = await selector.generateTitle(product, null).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableError);
    expect(((error as ServiceUnavailableError).cause as Error).message).toBe(
      'Hermes did not return a readable toolset list',
    );
  });

  it('selector in offline mode never routes to Hermes', async () => {
    const selector = new AIProviderSelector({
      hermes: timingOutHermes,
      offline,
      mode: 'offline',
      probe: probe(true, true),
    });

    await expect(selector.generateTitle(product, null)).resolves.toBe('Title from offline heuristics');
    await expect(selector.analyzeListing(product)).resolves.toEqual({ score: 100, suggestions: [] });
  });

  it.each([
    { mode: 'offline', configured: true, reachable: true, source: 'offline' },
    { mode: 'hermes', configured: false, reachable: false, source: 'hermes' },
    { mode: 'auto', configured: true, reachable: true, source: 'hermes' },
    { mode: 'auto', configured: true, reachable: false, source: 'offline' },
    { mode: 'auto', configured: false, reachable: true, source: 'offline' },
  ] as const)(
    'activeProvider in $mode mode with configured=$configured and reachable=$reachable is $source',
    async ({ mode, configured, reachable, source }) => {
      const selector = new AIProviderSelector({
        hermes,
        offline,
        mode,
        probe: probe(configured, reachable),
      });

      await expect(selector.activeProvider()).resolves.toBe(source);
    },
  );

  it.each([
    { mode: 'auto', configured: false, probeAnswer: true, activeProvider: 'offline', hermesReachable: null, toolsSafe: null },
    { mode: 'auto', configured: true, probeAnswer: true, activeProvider: 'hermes', hermesReachable: true, toolsSafe: true },
    { mode: 'auto', configured: true, probeAnswer: false, activeProvider: 'offline', hermesReachable: false, toolsSafe: false },
    { mode: 'hermes', configured: true, probeAnswer: false, activeProvider: 'hermes', hermesReachable: false, toolsSafe: false },
    { mode: 'hermes', configured: false, probeAnswer: true, activeProvider: 'hermes', hermesReachable: null, toolsSafe: null },
    { mode: 'offline', configured: true, probeAnswer: true, activeProvider: 'offline', hermesReachable: null, toolsSafe: null },
  ] as const)(
    'status in $mode mode with configured=$configured and probe=$probeAnswer reports $activeProvider',
    async ({ mode, configured, probeAnswer, activeProvider, hermesReachable, toolsSafe }) => {
      const selector = new AIProviderSelector({
        hermes,
        offline,
        mode,
        probe: probe(configured, probeAnswer, probeAnswer),
      });

      await expect(selector.status()).resolves.toEqual({
        mode,
        activeProvider,
        hermesConfigured: configured,
        hermesReachable,
        hermesToolsSafe: toolsSafe,
        hermesEnabledToolsets: [],
        checkedAt: isoTimestamp,
      });
    },
  );

  it('status reports the toolset answer', async () => {
    const selector = new AIProviderSelector({
      hermes,
      offline,
      mode: 'auto',
      probe: probe(true, true, false, ['terminal']),
    });

    await expect(selector.status()).resolves.toMatchObject({
      hermesReachable: true,
      hermesToolsSafe: false,
      hermesEnabledToolsets: ['terminal'],
    });
  });

  it('status reports the time of the probe check, not the time of the request', async () => {
    const selector = new AIProviderSelector({ hermes, offline, mode: 'auto', probe: probe(true, false) });

    await expect(selector.status()).resolves.toMatchObject({
      hermesReachable: false,
      checkedAt: '2026-10-24T08:00:00.000Z',
    });
  });

  it('status reports the current time when no probe check applies', async () => {
    const before = Date.now();
    const selector = new AIProviderSelector({
      hermes,
      offline,
      mode: 'offline',
      probe: probe(true, true),
    });

    const { checkedAt } = await selector.status();

    expect(Date.parse(checkedAt)).toBeGreaterThanOrEqual(before);
    expect(checkedAt).not.toBe(PROBE_CHECKED_AT.toISOString());
  });
});
