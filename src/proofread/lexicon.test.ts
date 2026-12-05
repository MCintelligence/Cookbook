import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import nspell from 'nspell';
import { checkSpelling } from './check';
import { FLAG, Lexicon, Table, textOf, withLexicon } from './lexicon';
import { remark } from './remarks';

const lex = new Lexicon({
  words: textOf(readFileSync('public/lexicon/en-words.txt.gz')),
  errors: textOf(readFileSync('public/lexicon/en-errors.txt.gz')),
  variants: textOf(readFileSync('public/lexicon/en-variants.txt.gz')),
});
const load = (d: string) => nspell({ aff: readFileSync(`public/dictionaries/${d}.aff`), dic: readFileSync(`public/dictionaries/${d}.dic`) });
const us = withLexicon(load('en-US'), lex, 'en-US');
const gb = withLexicon(load('en-GB'), lex, 'en-GB');
const ca = withLexicon(load('en-CA'), lex, 'en-CA');
const au = withLexicon(load('en-AU'), lex, 'en-AU');
const flagged = (text: string, speller = us) => checkSpelling(text, speller, []).map((i) => text.slice(i.from, i.to));

describe('the lexicon’s tables', () => {
  it('finds lines by halving, and reads gzipped or plain text alike', () => {
    const t = new Table('# a note\napple\t1\nbanana\t2\ncherry\t3\n');
    expect(t.size).toBe(3);
    expect(t.get('banana')).toBe('2');
    expect(t.get('cherry')).toBe('3');
    expect(t.get('date')).toBeUndefined();
    expect(textOf(new TextEncoder().encode('plain'))).toBe('plain');
  });

  it('holds half a million words, with the Englishes each is right in', () => {
    expect(lex.size).toBeGreaterThan(500_000);
    expect(lex.ok('colour', 0)).toBe(false);
    expect(lex.ok('colour', 1)).toBe(true);
    expect(lex.ok('realize', 1)).toBe(false);
    expect(lex.ok('realize', 2)).toBe(true); // Oxford spelling
    expect(lex.ok('arvo', 4)).toBe(true); // Australian only
    expect(lex.ok('arvo', 0)).toBe(false);
  });

  it('follows case the way writers use it', () => {
    expect(lex.ok('Colour', 1)).toBe(true);
    expect(lex.ok('COLOUR', 1)).toBe(true);
    expect(lex.ok('PARIS', 0)).toBe(true);
    expect(lex.ok('paris', 0)).toBe(false);
  });

  it('knows how common a word is, and which are rare enough to be slips', () => {
    expect(lex.tier('the')).toBe(0);
    expect(lex.tier('aardwolf')).toBeGreaterThan(lex.tier('cat'));
    expect(lex.rare('agin')).toBe(true);
    expect(lex.ok('agin', 0)).toBe(false);
  });

  it('never offers a slur, or another English’s spelling', () => {
    expect(lex.flags('fuck') & FLAG.vulgar).toBeTruthy();
    expect(lex.offer('fuck', 0)).toBe(false);
    expect(lex.offer('colour', 0)).toBe(false);
    expect(lex.offer('color', 0)).toBe(true);
  });

  it('keeps a town’s name from hiding a short slip', () => {
    expect(lex.ok('Ouagadougou', 0)).toBe(true);
    expect(lex.ok('Teh', 0)).toBe(false);
  });
});

describe('Sam with his lexicon', () => {
  it('takes names, places and words Hunspell lacks', () => {
    expect(flagged('They flew from Ouagadougou to Reykjavík over the Kerguelen Islands.')).toEqual([]);
    expect(flagged('The aardwolf and the binturong met a numbat.')).toEqual([]);
  });

  it('still catches the slips, and old words people mean as slips', () => {
    expect(flagged('I recieve teh letter. Fouth time.')).toEqual(['recieve', 'teh', 'Fouth']);
  });

  it('names the word meant for a common misspelling, in his own voice', () => {
    const [issue] = checkSpelling('They occured.', us, []);
    expect(issue).toMatchObject({ known: true, suggestions: ['occurred'] });
    expect(issue!.message).toBe('“occured” is a common misspelling of “occurred”.');
    expect(remark(issue!, 'occured')).toMatch(/occurred/);
    expect(checkSpelling('Definately.', us, [])[0]!.suggestions).toEqual(['Definitely']);
  });

  it('knows every English’s spelling from the variant table', () => {
    const say = (text: string, s = us) => checkSpelling(text, s, []).map((i) => [text.slice(i.from, i.to), i.english, i.suggestions[0]]);
    expect(say('The kerb was grey.')).toEqual([
      ['kerb', 'British', 'curb'],
      ['grey', 'British', 'gray'],
    ]);
    expect(us.offer('grey')).toBe(false);
    expect(say('The curb was gray.', gb)).toEqual([['gray', 'American', 'grey']]);
    // Canadian takes "color" as a common variant, as ESDB has it; Australian doesn't.
    expect(say('The color of the theater.', ca)).toEqual([]);
    expect(say('The color of the theater.', au)).toEqual([
      ['color', 'American', 'colour'],
      ['theater', 'American', 'theatre'],
    ]);
  });
});
