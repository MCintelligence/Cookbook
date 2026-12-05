import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import nspell from 'nspell';
import { checkSpelling, rankSuggestions } from './check';
import { emptyCounts, fitter, parseCounts } from './context';
import { remark } from './remarks';
import { type Known, moreCandidates, otherEnglish, slipCost } from './slips';

const load = (d: string) => nspell({ aff: readFileSync(`public/dictionaries/${d}.aff`), dic: readFileSync(`public/dictionaries/${d}.dic`) });
const us = load('en-US');
const gb = load('en-GB');
const ca = load('en-CA');
const books = parseCounts(readFileSync('public/dictionaries/word-pairs.txt', 'utf8'));
const known: Known = {
  isWord: (w) => us.correct(w),
  often: (w) => books.words.get(w) ?? 0,
  together: (a, b) => books.pairs.get(`${a} ${b}`) ?? 0,
};
/** What the worker offers: Hunspell's suggestions and Sam's own, weighed by how often each word is written. */
const suggest = (word: string) => {
  const found = [...new Set([...us.suggest(word), ...moreCandidates(word, known)])];
  return rankSuggestions(word, found, 6, found.length > 1 ? fitter(undefined, books, emptyCounts()) : undefined);
};

describe('what a slip costs', () => {
  it('charges less for the slips people make most', () => {
    expect(slipCost('teh', 'the')).toBeLessThan(slipCost('teh', 'ten'));
    expect(slipCost('acomodate', 'accommodate')).toBe(1);
    expect(slipCost('cafe', 'café')).toBeLessThan(0.5);
    expect(slipCost('grammer', 'grammar')).toBeLessThan(slipCost('grammer', 'crammer'));
    expect(slipCost('Teh', 'the')).toBe(slipCost('teh', 'the'));
  });

  it('counts keys that sit side by side as near, and keys apart as an ordinary edit', () => {
    expect(slipCost('cst', 'cat')).toBeLessThan(1);
    expect(slipCost('cpt', 'cat')).toBe(1);
  });
});

describe('words Hunspell doesn’t offer', () => {
  it('finds the word two slips away when Hunspell gives nothing useful', () => {
    expect(suggest('maintainance')[0]).toBe('maintenance');
    expect(suggest('vehical').slice(0, 3)).toContain('vehicle');
    expect(suggest('tounge').slice(0, 5)).toContain('tongue');
    expect(suggest('accomodate')[0]).toBe('accommodate');
  });

  it('splits words run together, only into a pair people write', () => {
    expect(suggest('alot').slice(0, 3)).toContain('a lot');
    expect(suggest('aswell')[0]).toBe('as well');
    expect(moreCandidates('publically', known)).not.toContain('public ally');
  });

  it('keeps the old favourites first', () => {
    expect(suggest('teh')[0]).toBe('the');
    expect(suggest('recieve')[0]).toBe('receive');
    expect(suggest('seperate')[0]).toBe('separate');
    expect(suggest('definately')[0]).toBe('definitely');
  });
});

describe('another English’s spelling', () => {
  it('names British spellings in an American book, with the American one', () => {
    const say = (w: string) => otherEnglish(w, (x) => us.correct(x));
    expect(say('colour')).toEqual({ here: 'color', english: 'British' });
    expect(say('neighbourhood')?.here).toBe('neighborhood');
    expect(say('centred')?.here).toBe('centered');
    expect(say('realise')?.here).toBe('realize');
    expect(say('travelled')?.here).toBe('traveled');
    expect(say('defence')?.here).toBe('defense');
    expect(say('jewellery')?.here).toBe('jewelry');
    expect(say('paediatric')?.here).toBe('pediatric');
    expect(say('grey')?.here).toBe('gray');
    expect(say('Colour')?.here).toBe('Color');
  });

  it('names American spellings in a British book, and follows Canada’s own mix', () => {
    const say = (w: string, sp = gb) => otherEnglish(w, (x) => sp.correct(x));
    expect(say('color')).toEqual({ here: 'colour', english: 'American' });
    expect(say('centered')?.here).toBe('centred');
    expect(say('realize')?.here).toBe('realise');
    expect(say('traveled')?.here).toBe('travelled');
    expect(say('pajamas')?.here).toBe('pyjamas');
    expect(say('color', ca)?.here).toBe('colour');
    expect(say('realise', ca)).toEqual({ here: 'realize', english: 'British' });
  });

  it('never takes a typo for another English', () => {
    for (const typo of ['gourp', 'tierd', 'flavr', 'recieve', 'teh', 'colr']) expect(otherEnglish(typo, (x) => us.correct(x))).toBeNull();
  });

  it('tells the writer in the issue and in Sam’s voice, and leaves likely names alone', () => {
    const text = 'The colour of the sky over Lincoln Centre.';
    const issues = checkSpelling(text, us, []);
    const colour = issues.find((i) => text.slice(i.from, i.to) === 'colour')!;
    expect(colour).toMatchObject({ kind: 'spelling', rule: 'spelling', english: 'British', suggestions: ['color'] });
    expect(colour.message).toBe('“colour” is the British spelling. This book spells it “color”.');
    expect(remark(colour, 'colour')).toMatch(/British/);
    const centre = issues.find((i) => text.slice(i.from, i.to) === 'Centre')!;
    expect(centre.english).toBeUndefined();
    expect(centre.name).toBe(true);
  });
});
