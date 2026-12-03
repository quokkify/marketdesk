import {
  PROPOSAL_ONLY_PHRASES,
  SELLER_NOTE_PHRASES,
  checkProposedCopy,
  hardCopyRejections,
  hasSellerNote,
} from '../listingCopyRules';

describe('hasSellerNote', () => {
  it.each(SELLER_NOTE_PHRASES)('detects the seller note "%s"', (phrase) => {
    expect(hasSellerNote(`Projektor sprawny. ${phrase} i tyle.`)).toBe(true);
  });

  it.each(PROPOSAL_ONLY_PHRASES)('does not flag the ambiguous phrase "%s" in live copy', (phrase) => {
    expect(hasSellerNote(`Projektor sprawny. ${phrase} i tyle.`)).toBe(false);
  });

  it('detects the projector production leak', () => {
    expect(hasSellerNote('przed publikacją warto potwierdzić, że ta ocena jest zgodna z wybranym stanem produktu')).toBe(true);
  });

  it('ignores case, missing diacritics and line breaks', () => {
    expect(hasSellerNote('PRZED PUBLIKACJA\nwarto potwierdzic stan')).toBe(true);
    expect(hasSellerNote('THE SELLER\nSHOULD check it')).toBe(true);
  });

  it.each([
    'Sprzedam projektor LED. Odbiór osobisty we Wrocławiu.',
    'Proszę potwierdzić dostępność przed przyjazdem.',
    'Odbiór wymaga potwierdzenia.',
    'Wymiary według opisu producenta.',
    'Według opisu są w bardzo dobrym stanie wizualnym.',
  ])('accepts ordinary advert copy "%s"', (text) => {
    expect(hasSellerNote(text)).toBe(false);
  });
});

describe('hardCopyRejections', () => {
  it.each(SELLER_NOTE_PHRASES)('rejects the seller note "%s" both on approval and as a proposal', (phrase) => {
    const value = `Projektor sprawny. ${phrase} i tyle.`;
    expect(hardCopyRejections('description', value, { proposal: false })).toEqual(['seller_note']);
    expect(hardCopyRejections('description', value, { proposal: true })).toEqual(['seller_note']);
  });

  it.each(PROPOSAL_ONLY_PHRASES)('rejects the ambiguous phrase "%s" only as a proposal', (phrase) => {
    const value = `Projektor sprawny. ${phrase} i tyle.`;
    expect(hardCopyRejections('description', value, { proposal: false })).toEqual([]);
    expect(hardCopyRejections('description', value, { proposal: true })).toEqual(['seller_note']);
  });

  it('never reports unchanged or repeats_rejected', () => {
    expect(hardCopyRejections('title', 'a'.repeat(71), { proposal: false })).toEqual(['title_too_long']);
    expect(hardCopyRejections('title', 'Lamp', { proposal: true })).toEqual([]);
  });
});

describe('checkProposedCopy', () => {
  it('title of 70 characters passes and 71 is too long', () => {
    const base = { field: 'title' as const, current: 'x', rejected: [] };
    expect(checkProposedCopy({ ...base, value: 'a'.repeat(70) })).toEqual([]);
    expect(checkProposedCopy({ ...base, value: 'a'.repeat(71) })).toEqual(['title_too_long']);
  });

  it('a description is never title_too_long', () => {
    expect(checkProposedCopy({ field: 'description', value: 'a'.repeat(500), current: 'x', rejected: [] })).toEqual([]);
  });

  it('reports unchanged and repeats_rejected on normalised text', () => {
    expect(checkProposedCopy({ field: 'title', value: 'Apple  AirPods 4!', current: 'apple airpods 4', rejected: [] })).toEqual(['unchanged']);
    expect(checkProposedCopy({ field: 'title', value: 'AirPods 4 – USB-C', current: 'x', rejected: ['airpods 4, usb c'] })).toEqual(['repeats_rejected']);
  });

  it('rejects the AirPods production leak as a proposal', () => {
    expect(checkProposedCopy({ field: 'description', value: 'Według opisu są w bardzo dobrym stanie wizualnym.', current: 'x', rejected: [] }))
      .toEqual(['seller_note']);
  });

  it('returns every reason that applies', () => {
    expect(checkProposedCopy({ field: 'title', value: `przed publikacją ${'a'.repeat(70)}`, current: 'x', rejected: [] }))
      .toEqual(['title_too_long', 'seller_note']);
  });
});
