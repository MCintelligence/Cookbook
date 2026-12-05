import { gunzipSync } from 'fflate';
import { type Dialect } from './check';

/**
 * Salty Sam's own English lexicon, built from open sources by
 * scripts/lexicon/build.mjs (see public/lexicon/NOTICE.md). It adds to the
 * Hunspell word lists what they don't know: which English each spelling
 * belongs to, how common a word is, which words are names or places, which
 * shouldn't be offered as suggestions, and the misspellings people are most
 * likely to make.
 *
 * Every table is kept as its sorted text and searched by halving, so half a
 * million words cost one string and an index, not a map entry each.
 */

/** The flags of public/lexicon/en-words.txt.gz. Spellings are 0 US, 1 GB -ise, 2 GB -ize, 3 CA, 4 AU. */
export const FLAG = {
  ok: (spelling: number) => 1 << spelling,
  offer: (spelling: number) => 1 << (5 + spelling),
  tierShift: 10,
  error: 1 << 13,
  name: 1 << 14,
  place: 1 << 15,
  abbr: 1 << 16,
  offensive: 1 << 17,
  vulgar: 1 << 18,
  informal: 1 << 19,
  phrase: 1 << 20,
  rare: 1 << 21,
} as const;

/** Which of the lexicon's spellings each of the proofreader's Englishes follows. */
export const SPELLING: Record<Dialect, number> = { 'en-US': 0, 'en-GB': 1, 'en-CA': 3, 'en-AU': 4 };
const ENGLISH_OF = ['American', 'British', 'British', 'Canadian', 'Australian'] as const;

/** Text from a file that may or may not still be gzipped (a server may have unzipped it on the way). */
export function textOf(bytes: Uint8Array): string {
  const data = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
  return new TextDecoder().decode(data);
}

/** Sorted "key<TAB>…" lines, searched by halving. Lines starting with # are notes. */
export class Table {
  private readonly starts: Uint32Array;
  constructor(private readonly text: string) {
    const starts: number[] = [];
    for (let i = 0; i < text.length; ) {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      if (stop > i && text[i] !== '#') starts.push(i);
      i = stop + 1;
    }
    this.starts = Uint32Array.from(starts);
  }

  get size(): number {
    return this.starts.length;
  }

  private key(k: number): string {
    const s = this.starts[k]!;
    const tab = this.text.indexOf('\t', s);
    return this.text.slice(s, tab);
  }

  /** The rest of the key's line, after its first tab, or undefined. */
  get(key: string): string | undefined {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const k = this.key(mid);
      if (k === key) {
        const s = this.starts[mid]! + key.length + 1;
        const end = this.text.indexOf('\n', s);
        return this.text.slice(s, end < 0 ? this.text.length : end);
      }
      if (k < key) lo = mid + 1;
      else hi = mid - 1;
    }
    return undefined;
  }
}

export interface LexiconFiles {
  words: string;
  errors?: string;
  variants?: string;
}

export class Lexicon {
  private readonly words: Table;
  private readonly errors: Table | null;
  /** Each spelling variant's row: the same word in each of the five spellings. */
  private readonly variantOf = new Map<string, string[]>();

  constructor(files: LexiconFiles) {
    this.words = new Table(files.words);
    this.errors = files.errors ? new Table(files.errors) : null;
    for (const line of files.variants?.split('\n') ?? []) {
      if (!line || line.startsWith('#')) continue;
      const row = line.split('\t');
      for (const w of row) if (w) this.variantOf.set(w, row);
    }
  }

  get size(): number {
    return this.words.size;
  }

  /** The flags stored for exactly this spelling, or 0. */
  flags(word: string): number {
    const f = this.words.get(word);
    return f === undefined ? 0 : parseInt(f, 16);
  }

  /**
   * The stored forms a word typed this way stands for, with their flags: as
   * typed; a capital at the start or a word in capitals also matches the
   * lower-case word ("Colour", "COLOUR"); a word in capitals matches any
   * stored casing ("NASA", "PARIS" for Paris).
   */
  forms(word: string): [string, number][] {
    const out: [string, number][] = [];
    const tryForm = (w: string) => {
      if (out.some(([f]) => f === w)) return;
      const f = this.flags(w);
      if (f) out.push([w, f]);
    };
    tryForm(word);
    if (/^\p{Lu}/u.test(word)) {
      tryForm(word.toLowerCase());
      if (word.length > 1 && word === word.toUpperCase()) tryForm(word[0] + word.slice(1).toLowerCase());
      else tryForm(word[0]!.toLowerCase() + word.slice(1));
    }
    return out;
  }

  /**
   * Whether the word is right in this spelling. A name or place known only from a
   * gazetteer is taken when it is four letters or more and isn't itself a common
   * misspelling, so a town called Teh never hides a slip at the start of a sentence.
   */
  ok(word: string, spelling: number): boolean {
    return this.forms(word).some(([, f]) => {
      if (!(f & FLAG.ok(spelling))) return false;
      const gazetteer = ((f >> FLAG.tierShift) & 7) === 6 && f & (FLAG.name | FLAG.place);
      return !gazetteer || (word.length >= 4 && this.meant(word) === undefined);
    });
  }

  /** Whether the word may be offered as a suggestion in this spelling: right there, and not one to keep quiet about. */
  offer(word: string, spelling: number): boolean {
    const forms = this.forms(word);
    if (forms.length === 0) return true; // a word only Hunspell knows
    return forms.some(([, f]) => f & FLAG.offer(spelling));
  }

  /** How common the word is: 0 most common … 5 old, 6 a name or place from a gazetteer; 7 when unknown. */
  tier(word: string): number {
    const forms = this.forms(word);
    return forms.length ? Math.min(...forms.map(([, f]) => (f >> FLAG.tierShift) & 7)) : 7;
  }

  /** A real word, but so rare or old it is more often a slip ("agin", "fouth"). */
  rare(word: string): boolean {
    const forms = this.forms(word);
    return forms.length > 0 && forms.every(([, f]) => f & FLAG.rare);
  }

  /** The word meant, when this is a misspelling people are known or predicted to make. */
  meant(word: string): string | undefined {
    const lower = word.toLowerCase();
    const hit = this.errors?.get(lower);
    if (hit === undefined) return undefined;
    return hit.split('\t')[0];
  }

  /**
   * When the word is another spelling's form of a word this spelling writes
   * differently, that form and whose spelling the writer used: "colour" in
   * American is British, here "color".
   */
  otherSpelling(word: string, spelling: number): { here: string; english: string } | null {
    const lower = word.toLowerCase();
    const row = this.variantOf.get(lower);
    if (!row) return null;
    const here = row[spelling];
    if (!here || here === lower) return null;
    const theirs = row.findIndex((w, i) => w === lower && i !== spelling);
    if (theirs < 0) return null;
    return { here: matchCase(word, here), english: ENGLISH_OF[theirs]! };
  }
}

function matchCase(model: string, word: string): string {
  if (model.length > 1 && model === model.toUpperCase()) return word.toUpperCase();
  if (/^\p{Lu}/u.test(model)) return word[0]!.toUpperCase() + word.slice(1);
  return word;
}

/** What the proofreader spells with: Hunspell, and Sam's lexicon beside it when it has loaded. */
export interface FullSpeller {
  correct(word: string): boolean;
  meant(word: string): string | undefined;
  otherSpelling(word: string): { here: string; english: string } | null;
  /** Whether a word may be offered as a suggestion. */
  offer(word: string): boolean;
}

export function withLexicon(hunspell: { correct(word: string): boolean }, lexicon: Lexicon | null, dialect: Dialect): FullSpeller {
  const spelling = SPELLING[dialect];
  return {
    correct: (w) => hunspell.correct(w) || (lexicon?.ok(w, spelling) ?? false),
    meant: (w) => lexicon?.meant(w),
    otherSpelling: (w) => lexicon?.otherSpelling(w, spelling) ?? null,
    offer: (w) => (lexicon ? w.split(' ').every((part) => lexicon.offer(part, spelling)) : true),
  };
}
