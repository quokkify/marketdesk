import { normalizeRecommendation } from '../agents/MarketDeskAgentCatalog';
import { fitsOlxTitle } from './revivalRules';

export type CopyField = 'title' | 'description';
export type CopyRejection = 'title_too_long' | 'seller_note' | 'unchanged' | 'repeats_rejected';

export const SELLER_NOTE_PHRASES: readonly string[] = [
  'przed publikacja',
  'warto potwierdzic',
  'prosze potwierdzic',
  'wedlug opisu',
  'sprzedawca powinien',
  'wymaga potwierdzenia',
  'before publishing',
  'please confirm',
  'worth confirming',
  'according to the description',
  'the seller should',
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

export function hasSellerNote(text: string): boolean {
  const folded = foldText(text);
  return SELLER_NOTE_PHRASES.some((phrase) => folded.includes(phrase));
}

export function checkProposedCopy(input: {
  field: CopyField;
  value: string;
  current: string;
  rejected: readonly string[];
}): CopyRejection[] {
  const reasons: CopyRejection[] = [];
  const normalized = normalizeRecommendation(input.value);
  if (input.field === 'title' && !fitsOlxTitle(input.value)) reasons.push('title_too_long');
  if (hasSellerNote(input.value)) reasons.push('seller_note');
  if (normalized === normalizeRecommendation(input.current)) reasons.push('unchanged');
  if (input.rejected.some((previous) => normalizeRecommendation(previous) === normalized)) reasons.push('repeats_rejected');
  return reasons;
}
