import { normalizeRecommendation } from '../agents/MarketDeskAgentCatalog';
import { fitsOlxTitle } from './revivalRules';

export type CopyField = 'title' | 'description';
export type HardCopyRejection = 'title_too_long' | 'seller_note';
export type CopyRejection = HardCopyRejection | 'unchanged' | 'repeats_rejected';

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

export function hardCopyRejections(field: CopyField, value: string): HardCopyRejection[] {
  const reasons: HardCopyRejection[] = [];
  if (field === 'title' && !fitsOlxTitle(value)) reasons.push('title_too_long');
  if (hasSellerNote(value)) reasons.push('seller_note');
  return reasons;
}

export function checkProposedCopy(input: {
  field: CopyField;
  value: string;
  current: string;
  rejected: readonly string[];
}): CopyRejection[] {
  const reasons: CopyRejection[] = hardCopyRejections(input.field, input.value);
  const normalized = normalizeRecommendation(input.value);
  if (normalized === normalizeRecommendation(input.current)) reasons.push('unchanged');
  if (input.rejected.some((previous) => normalizeRecommendation(previous) === normalized)) reasons.push('repeats_rejected');
  return reasons;
}
