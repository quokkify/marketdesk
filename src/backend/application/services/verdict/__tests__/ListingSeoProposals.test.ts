import type { Listing } from '../../../../domain/entities/Listing';
import type { Product } from '../../../../domain/entities/Product';
import { HermesEvent } from '../../../../domain/entities/HermesEvent';
import { Workspace } from '../../../../domain/entities/Workspace';
import { OLX_TITLE_MAX_LENGTH } from '../../../../domain/services/revivalRules';
import { InMemoryEventRepository, sequentialIdFactory, unwrap } from '../../../../domain/testkit/support';
import type { ListingResponseRun } from '../../../../../shared/types';
import { ListingSeoProposals, loadSeoEvidence } from '../ListingSeoProposals';
import { REJECTED_DESCRIPTION_PROMPT_LENGTH } from '../listingSeoInput';

const WS = 'ws-1';
const TITLE = 'Apple AirPods 4 MXP63ZM/A, etui USB-C, bez ANC';

const probe = (query: string, position: number | null, checked: number, total: number) => ({
  query,
  status: 'ok' as const,
  total,
  cards: [],
  firstPageSize: 40,
  position,
  checked,
});

const run = {
  id: 'r1',
  productId: 'p1',
  listingId: 'l1',
  status: 'completed',
  probes: [
    probe('apple airpods 4', null, 199, 1000),
    probe('airpods 4 usb c', 44, 76, 399),
    probe('airpods 4 bez anc', 205, 238, 341),
  ],
  completedAt: '2026-11-23T20:06:28.329Z',
} as unknown as ListingResponseRun;

const product = {
  id: 'p1',
  name: TITLE,
  description: 'Nowe słuchawki w pudełku.',
  category: 'Electronics',
  condition: 'new',
  tags: ['airpods'],
  imageCount: 3,
} as unknown as Product;

const listing = {
  id: 'l1',
  marketplaceId: 'olx',
  marketplaceCategory: { path: ['Elektronika', 'Słuchawki'] },
} as unknown as Listing;

const workspace = unwrap(Workspace.create({ id: WS, name: 'Shop' }));
const NOW = new Date('2026-12-03T12:00:00Z');

type Recommendation = { field: 'title' | 'description'; proposedValue: string; rationale: string };

function setup(
  recommendations: Recommendation[][],
  options: { run?: ListingResponseRun | null; runError?: boolean; offline?: boolean } = {},
) {
  const events = new InMemoryEventRepository();
  const queue = [...recommendations];
  const analyzeListingSeo = jest.fn(async () => ({
    recommendations: queue.shift() ?? [],
    disclaimer: 'Review-only.',
  }));
  const findLatestCompleted = jest.fn(async () => {
    if (options.runError) throw new Error('db down: SECRET-RUN-TEXT');
    return options.run === undefined ? run : options.run;
  });
  const warn = jest.fn();
  const service = new ListingSeoProposals({
    events,
    ai: { analyzeListingSeo, ...(options.offline ? { activeProvider: async () => 'offline' } : {}) } as never,
    idFactory: sequentialIdFactory('id'),
    responseRuns: { findLatestCompleted },
    now: () => NOW,
    logger: { warn },
  });
  return { events, service, analyzeListingSeo, findLatestCompleted, warn };
}

const title = (proposedValue: string): Recommendation => ({ field: 'title', proposedValue, rationale: 'Better.' });
const description = (proposedValue: string): Recommendation => ({
  field: 'description',
  proposedValue,
  rationale: 'Clearer.',
});

async function dismiss(events: InMemoryEventRepository, id: string, type: 'suggested_better_title' | 'update_description', to: string) {
  const event = unwrap(
    HermesEvent.create({
      id,
      workspaceId: WS,
      productId: 'p1',
      type,
      severity: 'info',
      title: 'x',
      proposedChange:
        type === 'suggested_better_title'
          ? { kind: 'title', field: 'title', from: TITLE, to }
          : { kind: 'description', field: 'description', from: 'd', to },
    }),
  );
  unwrap(event.dismiss(new Date('2026-12-01T00:00:00Z')));
  await events.save(event);
}

const outcomes = (events: InMemoryEventRepository) => [...events.agentRecommendations.values()];

describe('ListingSeoProposals', () => {
  it('passes search and rejected values to the agent', async () => {
    const { events, service, analyzeListingSeo } = setup([[]]);
    await dismiss(events, 'd1', 'suggested_better_title', 'old title');
    await service.propose(workspace, product, listing);
    const input = (analyzeListingSeo.mock.calls[0] as unknown[])[0] as {
      search: { queries: unknown[] };
      rejected: { title: string[] };
    };
    expect(input.search.queries).toHaveLength(3);
    expect(input.rejected.title).toEqual(['old title']);
  });

  it('drops a title over 70 characters and records it as suppressed', async () => {
    const { events, service, warn } = setup([[title('x'.repeat(OLX_TITLE_MAX_LENGTH + 1))]]);
    const created = await service.propose(workspace, product, listing);
    expect(created).toEqual([]);
    expect(events.items.size).toBe(0);
    expect(outcomes(events).map((row) => row.outcome)).toEqual(['suppressed']);
    expect(warn).toHaveBeenCalledWith(
      { productId: 'p1', field: 'title', reasons: ['title_too_long'] },
      'Listing SEO suggestion dropped',
    );
  });

  it('drops a description with a seller note', async () => {
    const { events, service, warn } = setup([[description('Słuchawki. Przed publikacją warto potwierdzić stan.')]]);
    expect(await service.propose(workspace, product, listing)).toEqual([]);
    expect(outcomes(events).map((row) => row.outcome)).toEqual(['suppressed']);
    expect(warn.mock.calls[0][0]).toEqual({ productId: 'p1', field: 'description', reasons: ['seller_note'] });
  });

  it('drops a proposed description with an ambiguous seller phrase', async () => {
    const { events, service, warn } = setup([[description('Według opisu są w bardzo dobrym stanie wizualnym.')]]);
    expect(await service.propose(workspace, product, listing)).toEqual([]);
    expect(outcomes(events).map((row) => row.outcome)).toEqual(['suppressed']);
    expect(warn.mock.calls[0][0]).toEqual({ productId: 'p1', field: 'description', reasons: ['seller_note'] });
  });

  it('drops a rewording equal to a dismissed value after normalisation', async () => {
    const { events, service, warn } = setup([[title('  OLD   Title ')]]);
    await dismiss(events, 'd1', 'suggested_better_title', 'old title');
    expect(await service.propose(workspace, product, listing)).toEqual([]);
    expect(warn.mock.calls[0][0]).toEqual({ productId: 'p1', field: 'title', reasons: ['repeats_rejected'] });
  });

  it('checks the full stored dismissed text, not the cut prompt value', async () => {
    const long = `${'a'.repeat(REJECTED_DESCRIPTION_PROMPT_LENGTH)} distinguishing tail`;
    const { events, service, analyzeListingSeo, warn } = setup([[description(long)]]);
    await dismiss(events, 'd1', 'update_description', long);
    expect(await service.propose(workspace, product, listing)).toEqual([]);
    const input = (analyzeListingSeo.mock.calls[0] as unknown[])[0] as { rejected: { description: string[] } };
    expect(input.rejected.description[0]).toHaveLength(REJECTED_DESCRIPTION_PROMPT_LENGTH);
    expect(warn.mock.calls[0][0]).toEqual({ productId: 'p1', field: 'description', reasons: ['repeats_rejected'] });
  });

  it('drops the same over-long title on consecutive runs', async () => {
    const tooLong = 'x'.repeat(OLX_TITLE_MAX_LENGTH + 1);
    const { events, service } = setup([[title(tooLong)], [title(tooLong)]]);
    expect(await service.propose(workspace, product, listing)).toEqual([]);
    expect(await service.propose(workspace, product, listing)).toEqual([]);
    expect(events.items.size).toBe(0);
    expect(outcomes(events).map((row) => row.outcome)).toEqual(['suppressed', 'suppressed']);
  });

  it('drops a seller-note description when the provider answers offline', async () => {
    const { events, service } = setup([[description('Słuchawki. Przed publikacją warto potwierdzić stan.')]], { offline: true });
    expect(await service.propose(workspace, product, listing)).toEqual([]);
    expect(events.items.size).toBe(0);
    expect(outcomes(events).map((row) => row.outcome)).toEqual(['suppressed']);
  });

  it('drops a blank value as empty', async () => {
    const { events, service, warn } = setup([[title('   ')]]);
    expect(await service.propose(workspace, product, listing)).toEqual([]);
    expect(outcomes(events).map((row) => row.outcome)).toEqual(['suppressed']);
    expect(warn.mock.calls[0][0]).toEqual({ productId: 'p1', field: 'title', reasons: ['empty'] });
  });

  it('returns [] when every recommendation is dropped', async () => {
    const { events, service } = setup([[title(TITLE), description('Please confirm the box')]]);
    expect(await service.propose(workspace, product, listing)).toEqual([]);
    expect(events.items.size).toBe(0);
    expect(outcomes(events)).toHaveLength(2);
  });

  it('adds the search line to the event detail', async () => {
    const { service } = setup([[title('Apple AirPods 4 etui USB-C')]]);
    const [event] = await service.propose(workspace, product, listing);
    expect(event.detail).toContain('Search check of 23 Nov: not found among 199 results for "apple airpods 4"');
    expect(event.detail?.indexOf('Review-only suggestion')).toBeLessThan(event.detail?.indexOf('Search check') ?? -1);
  });

  it("keeps today's detail when there is no response run", async () => {
    const { service } = setup([[title('Apple AirPods 4 etui USB-C')]], { run: null });
    const [event] = await service.propose(workspace, product, listing);
    expect(event.detail).not.toContain('Search check');
  });

  it('still calls the agent when the run read throws', async () => {
    const { service, analyzeListingSeo, warn } = setup([[]], { runError: true });
    await service.propose(workspace, product, listing);
    const input = (analyzeListingSeo.mock.calls[0] as unknown[])[0] as { search: unknown };
    expect(input.search).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith({ productId: 'p1', part: 'response_run', errorName: 'Error' }, 'Listing SEO evidence read failed');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET-RUN-TEXT');
  });

  it('still calls the agent when the dismissed read throws', async () => {
    const { events, service, analyzeListingSeo, warn } = setup([[]]);
    jest.spyOn(events, 'findDismissedByProduct').mockRejectedValue(new Error('db down'));
    await service.propose(workspace, product, listing);
    const input = (analyzeListingSeo.mock.calls[0] as unknown[])[0] as { rejected: unknown };
    expect(input.rejected).toEqual({ title: [], description: [] });
    expect(warn).toHaveBeenCalledWith({ productId: 'p1', part: 'dismissed', errorName: 'Error' }, 'Listing SEO evidence read failed');
  });

  it('evidence does not change the source fingerprint', async () => {
    const withoutRun = setup([[title('Apple AirPods 4 etui USB-C')]], { run: null });
    await withoutRun.service.propose(workspace, product, listing);
    const before = outcomes(withoutRun.events)[0].sourceFingerprint;

    const withRun = setup([[title('Apple AirPods 4 etui USB-C')]]);
    await dismiss(withRun.events, 'd1', 'suggested_better_title', 'another rejected title');
    await withRun.service.propose(workspace, product, listing);
    expect(outcomes(withRun.events)[0].sourceFingerprint).toBe(before);
  });

  it('a different value after new evidence is still offered', async () => {
    const { events, service, findLatestCompleted, analyzeListingSeo } = setup([
      [title('Apple AirPods 4 etui USB-C')],
      [title('AirPods 4 Apple, etui USB-C')],
      [title('AirPods 4 Apple, etui USB-C')],
    ], { run: null });
    expect(await service.propose(workspace, product, listing)).toHaveLength(1);
    findLatestCompleted.mockResolvedValue(run);
    await dismiss(events, 'd1', 'suggested_better_title', 'Apple AirPods 4 etui USB-C');
    expect(await service.propose(workspace, product, listing)).toHaveLength(1);
    const second = (analyzeListingSeo.mock.calls[1] as unknown[])[0] as { search: unknown; rejected: { title: string[] } };
    expect(second.search).not.toBeNull();
    expect(second.rejected.title).toEqual(['Apple AirPods 4 etui USB-C']);
    expect(await service.propose(workspace, product, listing)).toHaveLength(0);
  });
});

describe('loadSeoEvidence', () => {
  it('skips the run read without a listing id', async () => {
    const { events, findLatestCompleted } = setup([]);
    const result = await loadSeoEvidence({ events, responseRuns: { findLatestCompleted } }, WS, 'p1', null);
    expect(result).toEqual({ run: null, rejected: { title: [], description: [] } });
    expect(findLatestCompleted).not.toHaveBeenCalled();
  });

  it('keeps dismissed descriptions when there are more dismissed titles than the limit', async () => {
    const { events, findLatestCompleted } = setup([]);
    await dismiss(events, 'desc-old', 'update_description', 'old rejected description');
    for (let i = 0; i < 25; i += 1) {
      const event = unwrap(
        HermesEvent.create({
          id: `title-${i}`,
          workspaceId: WS,
          productId: 'p1',
          type: 'suggested_better_title',
          severity: 'info',
          title: 'x',
          proposedChange: { kind: 'title', field: 'title', from: TITLE, to: `rejected title ${i}` },
        }),
      );
      unwrap(event.dismiss(new Date(Date.UTC(2026, 11, 2, 0, i))));
      await events.save(event);
    }
    const result = await loadSeoEvidence({ events, responseRuns: { findLatestCompleted } }, WS, 'p1', null);
    expect(result.rejected.title).toHaveLength(20);
    expect(result.rejected.description).toEqual(['old rejected description']);
  });

  it('keeps the dismissed titles when the description read fails', async () => {
    const { events, findLatestCompleted, warn } = setup([]);
    await dismiss(events, 't1', 'suggested_better_title', 'rejected title');
    const original = events.findDismissedByProduct.bind(events);
    jest.spyOn(events, 'findDismissedByProduct').mockImplementation(async (workspaceId, productId, types, limit) => {
      if (types.includes('update_description')) throw new TypeError('db down: SECRET-TEXT');
      return original(workspaceId, productId, types, limit);
    });
    const result = await loadSeoEvidence({ events, responseRuns: { findLatestCompleted }, logger: { warn } }, WS, 'p1', null);
    expect(result.rejected).toEqual({ title: ['rejected title'], description: [] });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith({ productId: 'p1', part: 'dismissed', errorName: 'TypeError' }, 'Listing SEO evidence read failed');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET-TEXT');
  });
});
