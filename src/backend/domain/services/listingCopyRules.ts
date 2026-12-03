import { normalizeRecommendation } from '../agents/MarketDeskAgentCatalog';
import { fitsOlxTitle } from './revivalRules';

export type CopyField = 'title' | 'description';
export type HardCopyRejection = 'title_too_long' | 'seller_note';
export type CopyRejection = HardCopyRejection | 'unchanged' | 'repeats_rejected';

export const SELLER_NOTE_PHRASES: readonly string[] = [
  'przed publikacja',
  'warto potwierdzic',
  'sprzedawca powinien',
  'before publishing',
  'worth confirming',
  'the seller should',
  'according to the description',
];

/** Phrases that also occur in ordinary advert copy, so they only reject a new AI proposal. */
export const PROPOSAL_ONLY_PHRASES: readonly string[] = [
  'prosze potwierdzic',
  'wedlug opisu',
  'wymaga potwierdzenia',
  'please confirm',
  'requires confirmation',
];

function foldText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ');
}

function containsAny(text: string, phrases: readonly string[]): boolean {
  const folded = foldText(text);
  return phrases.some((phrase) => folded.includes(phrase));
}

export function hasSellerNote(text: string): boolean {
  return containsAny(text, SELLER_NOTE_PHRASES);
}

export function hardCopyRejections(
  field: CopyField,
  value: string,
  options: { proposal: boolean },
): HardCopyRejection[] {
  const reasons: HardCopyRejection[] = [];
  if (field === 'title' && !fitsOlxTitle(value)) reasons.push('title_too_long');
  if (hasSellerNote(value) || (options.proposal && containsAny(value, PROPOSAL_ONLY_PHRASES))) {
    reasons.push('seller_note');
  }
  return reasons;
}

export function checkProposedCopy(input: {
  field: CopyField;
  value: string;
  current: string;
  rejected: readonly string[];
}): CopyRejection[] {
  const reasons: CopyRejection[] = hardCopyRejections(input.field, input.value, { proposal: true });
  const normalized = normalizeRecommendation(input.value);
  if (normalized === normalizeRecommendation(input.current)) reasons.push('unchanged');
  if (input.rejected.some((previous) => normalizeRecommendation(previous) === normalized)) reasons.push('repeats_rejected');
  return reasons;
}
