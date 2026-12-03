import type { Listing } from '../../../../domain/entities/Listing';
import type { Product } from '../../../../domain/entities/Product';
import { listingSeoInputSchema, type ListingSeoInput } from '../../../../domain/agents/MarketDeskAgentCatalog';
import type { ListingResponseRun } from '../../../../../shared/types';
import { SEARCH_MAX_AGE_MS, buildListingSeoInput, searchEvidenceLine, type RejectedCopy } from '../listingSeoInput';

const NOW = new Date('2026-12-03T12:00:00Z');
const TITLE = 'Apple AirPods 4 MXP63ZM/A, etui USB-C, bez ANC';
const PATH = ['Elektronika', 'Sprzęt audio', 'Słuchawki', 'Słuchawki bezprzewodowe'];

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
  graphVersion: '1',
  status: 'completed',
  stage: null,
  signal: null,
  probes: [
    probe('apple airpods 4', null, 199, 1000),
    probe('airpods 4 usb c', 44, 76, 399),
    probe('airpods 4 bez anc', 205, 238, 341),
  ],
  findings: [],
  fingerprint: 'f',
  errorCode: null,
  createdAt: '2026-11-23T20:00:00.000Z',
  completedAt: '2026-11-23T20:06:28.329Z',
} as unknown as ListingResponseRun;

const listing = {
  id: 'l1',
  marketplaceId: 'olx',
  marketplaceCategory: { path: PATH },
} as unknown as Listing;

function build(overrides: { run?: unknown; title?: string; listing?: Listing | null; rejected?: RejectedCopy } = {}) {
  const product = {
    id: 'p1',
    name: overrides.title ?? TITLE,
    description: 'Opis',
    category: 'Electronics',
    condition: 'new',
    tags: ['airpods'],
    imageCount: 3,
  } as unknown as Product;
  const raw = buildListingSeoInput({
    product,
    listing: overrides.listing === undefined ? listing : overrides.listing,
    marketplaceKey: 'olx',
    run: (overrides.run === undefined ? run : overrides.run) as ListingResponseRun | null,
    rejected: overrides.rejected ?? { title: [], description: [] },
    now: NOW,
  });
  return listingSeoInputSchema.parse(raw) as ListingSeoInput & { search: NonNullable<ListingSeoInput['search']> };
}

const search = build().search;

describe('buildListingSeoInput', () => {
  it('maps the run to search with positions and the check date', () => {
    const input = build({ run });
    expect(input.search.checkedAt).toBe('2026-11-23T20:06:28.329Z');
    expect(input.search.queries).toEqual([
      { query: 'apple airpods 4', position: null, checked: 199, total: 1000 },
      { query: 'airpods 4 usb c', position: 44, checked: 76, total: 399 },
      { query: 'airpods 4 bez anc', position: 205, checked: 238, total: 341 },
    ]);
  });

  it('recomputes missing words against the current title', () => {
    expect(build({ run, title: 'Apple AirPods 4' }).search.missingWords).toEqual(['usb', 'bez', 'anc']);
    expect(build({ run }).search.missingWords).toEqual([]);
  });

  it.each([
    ['no run', null],
    ['a run older than 30 days', { ...run, completedAt: '2026-11-02T00:00:00.000Z' }],
    ['a run that has not completed', { ...run, completedAt: null }],
    ['a run whose probes all failed', { ...run, probes: run.probes.map((p) => ({ ...p, status: 'failed' })) }],
  ])('search is null for %s', (_name, value) => {
    expect(build({ run: value }).search).toBeNull();
  });

  it('search is null without a primary listing', () => {
    expect(build({ run, listing: null }).search).toBeNull();
  });

  it('drops a stored query that is not safe and keeps the rest', () => {
    const dirty = { ...run, probes: [{ ...run.probes[0], query: 'airpods <script>' }, run.probes[1]] };
    expect(build({ run: dirty }).search.queries.map((q) => q.query)).toEqual(['airpods 4 usb c']);
  });

  it('passes the OLX category path, the title limit and capped rejected values', () => {
    const input = build({
      rejected: { title: ['a', 'b', 'c', 'd', 'e', 'f'], description: ['x'.repeat(900), 'y', 'z', 'w'] },
    });
    expect(input.marketplaceCategoryPath).toEqual(PATH);
    expect(input.limits).toEqual({ titleMaxLength: 70 });
    expect(input.rejected.title).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(input.rejected.description).toEqual(['x'.repeat(500), 'y', 'z']);
  });

  it('cuts an over-long rejected title to the prompt length so the input still parses', () => {
    const input = build({ rejected: { title: ['t'.repeat(900)], description: [] } });
    expect(input.rejected.title).toEqual(['t'.repeat(200)]);
  });

  it('drops empty and whitespace-only rejected values before taking the newest', () => {
    const input = build({
      rejected: {
        title: ['', '  ', 'a', 'b', 'c', 'd', 'e', 'f'],
        description: ['', ' \n', 'x', 'y', 'z', 'w'],
      },
    });
    expect(input.rejected.title).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(input.rejected.description).toEqual(['x', 'y', 'z']);
  });

  it('search is null when every stored query is unsafe', () => {
    const dirty = { ...run, probes: run.probes.map((p) => ({ ...p, query: 'bad <query>' })) };
    expect(build({ run: dirty }).search).toBeNull();
  });

  it('keeps the first 10 segments of an 11-segment category path', () => {
    const path = Array.from({ length: 11 }, (_, i) => `Kategoria ${i + 1}`);
    const input = build({ listing: { ...listing, marketplaceCategory: { path } } as unknown as Listing });
    expect(input.marketplaceCategoryPath).toEqual(path.slice(0, 10));
  });

  it('cuts a 300-character category segment to 200 and drops blank segments', () => {
    const path = ['Elektronika', '', '   ', 's'.repeat(300)];
    const input = build({ listing: { ...listing, marketplaceCategory: { path } } as unknown as Listing });
    expect(input.marketplaceCategoryPath).toEqual(['Elektronika', 's'.repeat(200)]);
  });

  it('sends no category path when every segment is blank', () => {
    const input = build({ listing: { ...listing, marketplaceCategory: { path: ['', ' '] } } as unknown as Listing });
    expect(input.marketplaceCategoryPath).toBeNull();
  });

  it('keeps only the first 3 usable queries', () => {
    const four = { ...run, probes: [...run.probes, probe('airpods 4 etui', 3, 10, 50)] };
    expect(build({ run: four }).search.queries.map((q) => q.query)).toEqual([
      'apple airpods 4',
      'airpods 4 usb c',
      'airpods 4 bez anc',
    ]);
  });

  it('keeps the 12 missing words that three four-word queries can produce', () => {
    const wordy = {
      ...run,
      probes: [
        probe('alfa bravo charlie delta', 3, 10, 50),
        probe('echo foxtrot golf hotel', 3, 10, 50),
        probe('india juliet kilo mike', 3, 10, 50),
      ],
    };
    expect(build({ run: wordy, title: 'Lampa' }).search.missingWords).toEqual([
      'alfa', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'mike',
    ]);
  });

  it('keeps a run exactly 30 days old and drops one a millisecond older', () => {
    const thirtyDays = NOW.getTime() - SEARCH_MAX_AGE_MS;
    expect(build({ run: { ...run, completedAt: new Date(thirtyDays).toISOString() } }).search).not.toBeNull();
    expect(build({ run: { ...run, completedAt: new Date(thirtyDays - 1).toISOString() } }).search).toBeNull();
  });
});

describe('searchEvidenceLine', () => {
  it('builds the evidence line from the worst query', () => {
    const weak = build({ run, title: 'Apple AirPods 4' }).search;
    expect(searchEvidenceLine(weak, 'title')).toBe(
      'Search check of 23 Nov: not found among 199 results for "apple airpods 4"; title lacks "usb", "bez", "anc".',
    );
    expect(searchEvidenceLine(weak, 'description')).toBe(
      'Search check of 23 Nov: not found among 199 results for "apple airpods 4".',
    );
    expect(searchEvidenceLine(null, 'title')).toBeNull();
  });

  it('renders an unknown total as "of many"', () => {
    const found = { ...search, queries: [{ query: 'airpods 4 usb c', position: 44, checked: 76, total: null }] };
    expect(searchEvidenceLine(found, 'description')).toBe(
      'Search check of 23 Nov: position 44 of many for "airpods 4 usb c".',
    );
  });

  it('uses the deepest position when every query was found', () => {
    const found = { ...search, queries: search.queries.slice(1) };
    expect(searchEvidenceLine(found, 'description')).toBe(
      'Search check of 23 Nov: position 205 of 341 for "airpods 4 bez anc".',
    );
  });
});
