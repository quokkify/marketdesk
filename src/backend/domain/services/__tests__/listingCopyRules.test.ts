import { SELLER_NOTE_PHRASES, checkProposedCopy, hasSellerNote } from '../listingCopyRules';

describe('hasSellerNote', () => {
  it.each(SELLER_NOTE_PHRASES)('detects the seller note "%s"', (phrase) => {
    expect(hasSellerNote(`Projektor sprawny. ${phrase} i tyle.`)).toBe(true);
  });

  it('detects the two production leaks', () => {
    expect(hasSellerNote('Stan bardzo dobry; przed publikacją warto potwierdzić, że ta ocena jest zgodna z wybranym stanem produktu.')).toBe(true);
    expect(hasSellerNote('Według opisu są w bardzo dobrym stanie wizualnym.')).toBe(true);
  });

  it('ignores case, missing diacritics and line breaks', () => {
    expect(hasSellerNote('PRZED PUBLIKACJA\nwarto potwierdzic stan')).toBe(true);
    expect(hasSellerNote('WEDLUG OPISU sprzet dziala')).toBe(true);
  });

  it('accepts ordinary buyer copy', () => {
    expect(hasSellerNote('Sprzedam projektor LED. Odbiór osobisty we Wrocławiu.')).toBe(false);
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

  it('returns every reason that applies', () => {
    expect(checkProposedCopy({ field: 'title', value: `przed publikacją ${'a'.repeat(70)}`, current: 'x', rejected: [] }))
      .toEqual(['title_too_long', 'seller_note']);
  });
});
