/**
 * Salty Sam's model of how hands slip. Three things Hunspell alone doesn't
 * give him:
 *
 * - What a slip costs. Letters typed in the wrong order, a key's neighbour, a
 *   doubled or undoubled letter and a missing accent are the slips people
 *   make most, so they cost less than an edit chosen at random. Ranking by
 *   that cost puts "which" before "rich" for "wich" and "grammar" before
 *   "crammer" for "grammer".
 * - Words Hunspell doesn't offer. It stops looking early, so "maintainance",
 *   "vehical" and "tounge" get nothing useful. Sam looks one and two slips
 *   away among the words people actually write, and splits words run
 *   together ("alot", "aswell") when the two halves are a common pair.
 * - Another English's spelling. "colour" in an American book, or "realize"
 *   in a British one, is a choice of English, not a mistake. Sam says which
 *   English it belongs to and offers this book's spelling.
 */

// ---------- what a slip costs ----------

const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
/** Where each key sits, with each row offset as on a real keyboard. */
const KEY = new Map<string, [number, number]>(ROWS.flatMap((row, r) => [...row].map((c, i): [string, [number, number]] => [c, [r, i + [0, 0.25, 0.75][r]!]])));
const VOWELS = new Set('aeiouy');

const bare = (c: string) => c.normalize('NFD').replace(/\p{M}/gu, '');

function swapCost(a: string, b: string): number {
  if (a === b) return 0;
  if (bare(a) === bare(b)) return 0.3; // cafe for café
  const ka = KEY.get(a);
  const kb = KEY.get(b);
  if (ka && kb && Math.abs(ka[0] - kb[0]) <= 1 && Math.abs(ka[1] - kb[1]) <= 1) return 0.85; // a neighbouring key
  if (VOWELS.has(a) && VOWELS.has(b)) return 0.75; // seperate, tendancy
  return 1;
}

/**
 * How far a typed word is from the word meant, in slips: an ordinary edit
 * costs 1, letters in the wrong order 0.6, a letter doubled or undoubled 0.5.
 * Case is ignored.
 */
export function slipCost(typed: string, meant: string): number {
  const s = [...typed.toLowerCase()];
  const t = [...meant.toLowerCase()];
  const d: number[][] = Array.from({ length: s.length + 1 }, () => Array<number>(t.length + 1).fill(0));
  const dropCost = (w: string[], i: number) => (i > 1 && w[i - 1] === w[i - 2] ? 0.5 : 1);
  for (let i = 1; i <= s.length; i++) d[i]![0] = d[i - 1]![0]! + dropCost(s, i);
  for (let j = 1; j <= t.length; j++) d[0]![j] = d[0]![j - 1]! + dropCost(t, j);
  for (let i = 1; i <= s.length; i++) {
    for (let j = 1; j <= t.length; j++) {
      let v = Math.min(d[i - 1]![j]! + dropCost(s, i), d[i]![j - 1]! + dropCost(t, j), d[i - 1]![j - 1]! + swapCost(s[i - 1]!, t[j - 1]!));
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 0.6);
      d[i]![j] = v;
    }
  }
  return d[s.length]![t.length]!;
}

// ---------- words Hunspell doesn't offer ----------

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

function oneSlip(word: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i <= word.length; i++) {
    const a = word.slice(0, i);
    const b = word.slice(i);
    if (b) out.add(a + b.slice(1));
    if (b.length > 1) out.add(a + b[1] + b[0] + b.slice(2));
    for (const c of LETTERS) {
      if (b) out.add(a + c + b.slice(1));
      out.add(a + c + b);
    }
  }
  out.delete(word);
  return out;
}

export interface Known {
  /** Whether the speller takes the word, in this book's English. */
  isWord(word: string): boolean;
  /** How often a lower-case word is written; 0 when it isn't counted. */
  often(word: string): number;
  /** How often two words are written one after the other. */
  together(first: string, second: string): number;
}

/** A word this long or shorter is searched two slips deep. */
const DEEPEST = 14;
/** A run-together pair is offered as two words only when the pair is this common (the counts are in thousands). */
const COMMON_PAIR = 5;

/**
 * Words one or two slips from a misspelling that Hunspell may not offer, and
 * the two words it may be run together from. Two slips deep, only words
 * people write often enough to be counted are taken, so a rare word never
 * pushes in.
 */
export function moreCandidates(word: string, known: Known): string[] {
  const lower = word.toLowerCase();
  if (lower.length < 3 || /[^a-z'’-]/.test(lower)) return [];
  const found = new Set<string>();
  const near = oneSlip(lower);
  for (const w of near) if (known.isWord(w)) found.add(w);
  if (lower.length >= 4 && lower.length <= DEEPEST) {
    for (const w of near) for (const v of oneSlip(w)) if (!found.has(v) && known.often(v) > 0 && known.isWord(v)) found.add(v);
  }
  for (let i = 1; i < lower.length; i++) {
    const a = lower.slice(0, i);
    const b = lower.slice(i);
    if ((a.length > 1 || a === 'a' || a === 'i') && b.length > 1 && known.together(a, b) >= COMMON_PAIR && known.isWord(a) && known.isWord(b)) found.add(`${a} ${b}`);
  }
  return [...found];
}

// ---------- another English's spelling ----------

export type OtherEnglish = 'British' | 'American' | 'Canadian' | 'Australian';

export interface Spelling {
  /** How this book's English spells the word. */
  here: string;
  /** Whose spelling the writer used. */
  english: OtherEnglish;
}

/** Endings that follow -our, -re and -ise in a whole word, so "gourp" or "tired" is never taken for one. */
const OUR = /our(s|ed|ing|ful|fully|less|able|ably|ite|ites|er|ers|ism|ist|ists|y|hood|hoods|ly)?$/;
const OR = /or(s|ed|ing|ful|fully|less|able|ably|ite|ites|er|ers|ism|ist|ists|y|hood|hoods|ly)?$/;
const RE = /([bcdfghklmnpstvz])re(s|d)?$/;
const ER = /([bcdfghklmnpstvz])er(s|ed)?$/;
const ISE = /(i|y)s(e|es|ed|ing|ation|ations|er|ers|able)$/;
const IZE = /(i|y)z(e|es|ed|ing|ation|ations|er|ers|able)$/;
const LL = /([aeiou])ll(ed|ing|er|ers|ery|ous)$/;
const L = /([aeiou])l(ed|ing|er|ers|ery|ous)$/;
const ENCE = /ence(s)?$/;
const ENSE = /ense(s)?$/;
const OGUE = /ogue(s|d)?$/;
const OG = /og(s|ged)?$/;

/** Spellings that follow no pattern, British first. */
const PAIRS: [string, string][] = [
  ['grey', 'gray'], ['tyre', 'tire'], ['pyjamas', 'pajamas'], ['aluminium', 'aluminum'], ['plough', 'plow'],
  ['cheque', 'check'], ['kerb', 'curb'], ['draught', 'draft'], ['sceptic', 'skeptic'], ['sceptical', 'skeptical'],
  ['moustache', 'mustache'], ['mould', 'mold'], ['smoulder', 'smolder'], ['programme', 'program'], ['jewellery', 'jewelry'],
  ['manoeuvre', 'maneuver'], ['manoeuvres', 'maneuvers'], ['woollen', 'woolen'], ['storey', 'story'], ['whisky', 'whiskey'],
  ['mum', 'mom'], ['arse', 'ass'], ['nappy', 'diaper'],
];
const BRITISH_TO_AMERICAN = new Map(PAIRS);
const AMERICAN_TO_BRITISH = new Map(PAIRS.map(([b, a]) => [a, b]));

/** One spelling's change from British to American, and back. */
const RULES: [RegExp, string, RegExp, string][] = [
  [OUR, 'or$1', OR, 'our$1'],
  [RE, '$1er$2', ER, '$1re$2'],
  [ISE, '$1z$2', IZE, '$1s$2'],
  [LL, '$1l$2', L, '$1ll$2'],
  [ENCE, 'ense$1', ENSE, 'ence$1'],
  [OGUE, 'og$1', OG, 'ogue$1'],
  [/^(p|h|an)ae/, '$1e', /^(p|h|an)e/, '$1ae'],
  [/^oe(?=st)/, 'e', /^e(?=st)/, 'oe'],
];

function recase(model: string, word: string): string {
  if (model.length > 1 && model === model.toUpperCase()) return word.toUpperCase();
  if (/^\p{Lu}/u.test(model)) return word[0]!.toUpperCase() + word.slice(1);
  return word;
}

/** "centred" becomes "centerd" by rule; the American is "centered". */
const fixEnding = (w: string) => w.replace(/erd$/, 'ered');

/**
 * When a word this book's English doesn't take is how another English spells
 * it, that English and this book's spelling: "colour" in an American book is
 * British, here "color". Null for anything else, misspellings included.
 */
export function otherEnglish(word: string, isWord: (w: string) => boolean): Spelling | null {
  const lower = word.toLowerCase().replace(/’/g, "'");
  if (!/^[a-z]+$/.test(lower) || lower.length < 3) return null;
  const tries: [string, OtherEnglish][] = [];
  const pairTo = BRITISH_TO_AMERICAN.get(lower);
  if (pairTo) tries.push([pairTo, 'British']);
  const pairFrom = AMERICAN_TO_BRITISH.get(lower);
  if (pairFrom) tries.push([pairFrom, 'American']);
  for (const [british, toAmerican, american, toBritish] of RULES) {
    if (british.test(lower)) tries.push([fixEnding(lower.replace(british, toAmerican)), 'British']);
    if (american.test(lower)) tries.push([lower.replace(american, toBritish).replace(/reed$/, 'red'), 'American']);
  }
  for (const [here, english] of tries) {
    if (here !== lower && isWord(here)) return { here: recase(word, here), english };
  }
  return null;
}
