import type { ProductRecheckItem } from '../../../../../shared/types';
import type { Listing } from '../../../../domain/entities/Listing';
import type { Product } from '../../../../domain/entities/Product';
import type { Workspace } from '../../../../domain/entities/Workspace';
import { buildInfoCheck } from '../infoCheckGraph';
import type { CheckContext } from '../SaleVerdictGraph';

const NOTE_MESSAGE = 'The description contains a note meant for the seller';
const LEAK =
  'Stan wizualny opisany jako bardzo dobry; przed publikacją warto potwierdzić, że ta ocena jest zgodna z wybranym stanem produktu. Cena do rozsądnej negocjacji.';
const CLEAN = 'Słuchawki bezprzewodowe w bardzo dobrym stanie, komplet z etui i kablem USB-C.';

const readyDescription: ProductRecheckItem = { key: 'description', status: 'ready', message: 'Description is fine' };

function build(options: {
  description: string;
  listed?: boolean;
  items?: ProductRecheckItem[];
  seo?: boolean;
  infoCodeOnly?: boolean;
}) {
  const product = {
    id: 'p1',
    name: 'Apple AirPods 4',
    description: options.description,
    condition: 'used',
    attributes: {},
  } as unknown as Product;
  const listing = (options.listed ?? true) ? ({ id: 'l1' } as unknown as Listing) : null;
  const ctx = {
    workspace: { id: 'w1', listingSeoEnabled: options.seo ?? false } as unknown as Workspace,
    product,
    listing,
    marketplace: null,
    now: () => new Date('2026-12-03T12:00:00Z'),
    options: { forceResearch: false, infoCodeOnly: options.infoCodeOnly ?? false },
    signal: new AbortController().signal,
  } as CheckContext;
  const propose = jest.fn().mockResolvedValue([]);
  const check = buildInfoCheck({
    recheck: { recheck: jest.fn().mockResolvedValue({ items: options.items ?? [readyDescription] }) },
    seo: { propose },
  });
  return { run: () => check(ctx), propose };
}

describe('buildInfoCheck seller note', () => {
  it('adds a fix item when the description of a listed product has a seller note', async () => {
    const result = await build({ description: LEAK }).run();
    expect(result.status).toBe('fix');
    expect(result.reasons).toContainEqual({ code: 'info_description', message: NOTE_MESSAGE, field: 'description' });
  });

  it('adds the same item for a product without a listing', async () => {
    const result = await build({ description: LEAK, listed: false }).run();
    expect(result.status).toBe('fix');
    expect(result.reasons).toContainEqual({ code: 'info_description', message: NOTE_MESSAGE, field: 'description' });
  });

  it('adds nothing for clean copy', async () => {
    const listed = await build({ description: CLEAN }).run();
    const unlisted = await build({ description: CLEAN, listed: false }).run();
    expect(listed.reasons.map((r) => r.message)).not.toContain(NOTE_MESSAGE);
    expect(unlisted.reasons.map((r) => r.message)).not.toContain(NOTE_MESSAGE);
  });

  it.each([
    'Proszę potwierdzić dostępność przed przyjazdem.',
    'Odbiór wymaga potwierdzenia.',
    'Wymiary według opisu producenta.',
  ])('adds nothing for the ordinary advert sentence "%s"', async (sentence) => {
    const result = await build({ description: `${CLEAN} ${sentence}` }).run();
    expect(result.reasons.map((r) => r.message)).not.toContain(NOTE_MESSAGE);
  });

  it('keeps both reasons when the recheck already flagged the description', async () => {
    const result = await build({
      description: LEAK,
      items: [{ key: 'description', status: 'fix', message: 'Description is too short', editField: 'description' }],
    }).run();
    expect(result.reasons.map((r) => r.message)).toEqual(['Description is too short', NOTE_MESSAGE]);
  });

  it('runs with infoCodeOnly and with listing SEO disabled', async () => {
    const codeOnly = build({ description: LEAK, seo: true, infoCodeOnly: true });
    const seoOff = build({ description: LEAK, seo: false });
    expect((await codeOnly.run()).reasons.map((r) => r.message)).toContain(NOTE_MESSAGE);
    expect((await seoOff.run()).reasons.map((r) => r.message)).toContain(NOTE_MESSAGE);
    expect(codeOnly.propose).not.toHaveBeenCalled();
    expect(seoOff.propose).not.toHaveBeenCalled();
  });

  it('also runs when listing SEO is enabled', async () => {
    const seoOn = build({ description: LEAK, seo: true });
    expect((await seoOn.run()).reasons.map((r) => r.message)).toContain(NOTE_MESSAGE);
    expect(seoOn.propose).toHaveBeenCalledTimes(1);
  });
});
