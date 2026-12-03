import type { Listing } from '../../../domain/entities/Listing';
import type { Product } from '../../../domain/entities/Product';
import type { ListingSeoInput } from '../../../domain/agents/MarketDeskAgentCatalog';
import { isSafeQuery, missingQueryWords } from '../../../domain/services/listingResponseRules';
import { OLX_TITLE_MAX_LENGTH } from '../../../domain/services/revivalRules';
import type { ListingResponseRun } from '../../../../shared/types';

export const SEARCH_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const REJECTED_TITLE_PROMPT_LENGTH = 200;
export const REJECTED_DESCRIPTION_PROMPT_LENGTH = 500;

const MAX_QUERIES = 3;
const MAX_MISSING_WORDS = 12;
const MAX_REJECTED_TITLES = 5;
const MAX_REJECTED_DESCRIPTIONS = 3;
const MAX_CATEGORY_SEGMENTS = 10;
const CATEGORY_SEGMENT_LENGTH = 200;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface RejectedCopy {
  title: string[];
  description: string[];
}

type Search = NonNullable<ListingSeoInput['search']>;

export function buildListingSeoInput(params: {
  product: Product;
  listing: Listing | null;
  // ListingSeoProposals passes the marketplace id (a UUID), the revive route the marketplace key.
  // This predates 1.1.0 and the stored source fingerprints depend on it, so it stays as it is.
  marketplaceKey: string | null;
  run: ListingResponseRun | null;
  rejected: RejectedCopy;
  now: Date;
}): unknown {
  const { product, listing, marketplaceKey, run, rejected, now } = params;
  return {
    product: {
      id: product.id,
      name: product.name,
      description: product.description,
      category: product.category,
      condition: product.condition,
      tags: [...product.tags],
      imageCount: product.imageCount,
    },
    listing: listing
      ? {
          id: listing.id,
          title: product.name,
          description: product.description,
          marketplace: marketplaceKey,
        }
      : null,
    marketplaceCategoryPath: categoryPath(listing?.marketplaceCategory?.path ?? null),
    limits: { titleMaxLength: OLX_TITLE_MAX_LENGTH },
    search: listing ? buildSearch(run, product.name, now) : null,
    rejected: {
      title: promptValues(rejected.title, MAX_REJECTED_TITLES, REJECTED_TITLE_PROMPT_LENGTH),
      description: promptValues(rejected.description, MAX_REJECTED_DESCRIPTIONS, REJECTED_DESCRIPTION_PROMPT_LENGTH),
    },
  };
}

function categoryPath(path: string[] | null): string[] | null {
  if (!path) return null;
  const segments = path
    .filter((segment) => segment.trim() !== '')
    .map((segment) => segment.slice(0, CATEGORY_SEGMENT_LENGTH))
    .slice(0, MAX_CATEGORY_SEGMENTS);
  return segments.length > 0 ? segments : null;
}

function promptValues(values: string[], max: number, length: number): string[] {
  return values
    .filter((value) => value.trim() !== '')
    .slice(0, max)
    .map((value) => value.slice(0, length));
}

function buildSearch(run: ListingResponseRun | null, title: string, now: Date): Search | null {
  if (!run || run.completedAt === null) return null;
  const completedAt = new Date(run.completedAt);
  if (Number.isNaN(completedAt.getTime()) || now.getTime() - completedAt.getTime() > SEARCH_MAX_AGE_MS) return null;
  const queries = run.probes
    .filter((probe) => probe.status === 'ok' && isSafeQuery(probe.query))
    .slice(0, MAX_QUERIES)
    .map((probe) => ({
      query: probe.query,
      position: probe.position,
      checked: probe.checked,
      total: probe.total,
    }));
  if (queries.length === 0) return null;
  const missingWords: string[] = [];
  for (const { query } of queries) {
    for (const word of missingQueryWords(query, title)) {
      if (!missingWords.includes(word)) missingWords.push(word);
    }
  }
  return { checkedAt: completedAt.toISOString(), queries, missingWords: missingWords.slice(0, MAX_MISSING_WORDS) };
}

export function searchEvidenceLine(search: ListingSeoInput['search'], field: 'title' | 'description'): string | null {
  if (!search || search.queries.length === 0) return null;
  const checkedAt = new Date(search.checkedAt);
  const prefix = `Search check of ${checkedAt.getUTCDate()} ${MONTHS[checkedAt.getUTCMonth()]}:`;
  const notFound = search.queries.find((q) => q.position === null && q.checked > 0);
  let result: string;
  if (notFound) {
    result = `not found among ${notFound.checked} results for "${notFound.query}"`;
  } else {
    const found = search.queries.filter((q) => q.position !== null);
    if (found.length === 0) return null;
    const deepest = found.reduce((a, b) => ((b.position ?? 0) > (a.position ?? 0) ? b : a));
    result = `position ${deepest.position} of ${deepest.total ?? 'many'} for "${deepest.query}"`;
  }
  const missing = field === 'title' && search.missingWords.length > 0
    ? `; title lacks ${search.missingWords.map((word) => `"${word}"`).join(', ')}`
    : '';
  return `${prefix} ${result}${missing}.`;
}
