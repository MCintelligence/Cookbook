import { type OtherEnglish, otherEnglish, slipCost } from './slips';

/**
 * The proofreader's checks that need no engine of their own: spelling (with
 * a Hunspell speller passed in) and story names. Everything works on a
 * paragraph's plain text and reports character offsets into it.
 */

export type IssueKind = 'spelling' | 'grammar' | 'style';

export interface Issue {
  from: number;
  to: number;
  kind: IssueKind;
  /** Which check found it, such as "spelling" or "name"; used to ignore and to switch checks off. */
  rule: string;
  message: string;
  /** Replacements for the whole of from–to; an empty one removes it. Spelling suggestions are worked out only when asked for. */
  suggestions: string[];
  /** What the rule looks for, for the card's Why? */
  why?: string;
  /** An unknown word with a capital in mid-sentence: most likely a name, so it is marked softly. */
  name?: boolean;
  /** A word spelt the way another English spells it ("colour" in an American book): whose spelling it is. */
  english?: OtherEnglish;
  /** A misspelling people make often, so Sam names the word meant straight away. */
  known?: boolean;
}

/** What Ignore remembers: the word for spelling, the rule and its text for anything else. */
export function ignoreKey(issue: Pick<Issue, 'kind' | 'rule'>, text: string): string {
  return issue.kind === 'spelling' ? text : `${issue.rule}:${text}`;
}

export interface Speller {
  correct(word: string): boolean;
  /** The word meant, when this is a misspelling people are known to make (from Sam's lexicon, lexicon.ts). */
  meant?(word: string): string | undefined;
  /** This book's spelling, when the word is another English's spelling of it (from Sam's lexicon). */
  otherSpelling?(word: string): { here: string; english: string } | null;
}

/** The word lists the proofreader spells with: see english.ts for the Englishes that use each. */
export type Dialect = 'en-US' | 'en-GB' | 'en-CA' | 'en-AU';

/** Letters with apostrophes or hyphens inside, like "didn’t" and "well-to-do". */
const WORD = /\p{L}(?:[\p{L}\p{M}]|['’-](?=\p{L}))*/gu;
/** Things that look like words but aren't prose: links, emails, handles and code. */
const NOT_PROSE = /(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+|[#@]\w+|`[^`]*`/gu;

export interface Word {
  word: string;
  from: number;
  to: number;
}

export function words(text: string): Word[] {
  const skip: [number, number][] = [...text.matchAll(NOT_PROSE)].map((m) => [m.index, m.index + m[0].length]);
  const out: Word[] = [];
  for (const m of text.matchAll(WORD)) {
    const from = m.index;
    const to = from + m[0].length;
    if (skip.some(([a, b]) => from < b && to > a)) continue;
    // Words joined to numbers ("3rd", "B12") aren't spelling.
    if (/\p{N}/u.test(text[from - 1] ?? '') || /\p{N}/u.test(text[to] ?? '')) continue;
    out.push({ word: m[0], from, to });
  }
  return out;
}

/** Whether a word is spelled right, trying it without a possessive and part by part when hyphenated. */
export function isCorrect(word: string, speller: Speller): boolean {
  const w = word.replace(/’/g, "'");
  if (speller.correct(w)) return true;
  // Acronyms and shouting are left alone.
  if (w.length > 1 && w === w.toUpperCase()) return true;
  const base = w.replace(/'s$/i, '');
  if (base !== w && speller.correct(base)) return true;
  if (w.includes('-')) return w.split('-').every((part) => part === '' || isCorrect(part, speller));
  // Café, naïve, fiancée, déjà: right when the plain letters are right.
  const plain = w.normalize('NFD').replace(/\p{M}/gu, '');
  if (plain !== w && (speller.correct(plain) || speller.correct(plain.toLowerCase()))) return true;
  if (isStretched(w, speller)) return true;
  return isAffixed(w, speller);
}

/** Nooo, Aaargh, sooo, hmmmm: a letter held down for effect, right when it is right with the letter once or twice. */
function isStretched(word: string, speller: Speller): boolean {
  const lower = word.toLowerCase();
  if (!/(\p{L})\1\1/u.test(lower)) return false;
  return [lower.replace(/(\p{L})\1{2,}/gu, '$1'), lower.replace(/(\p{L})\1{2,}/gu, '$1$1')].some((w) => speller.correct(w) || speller.correct(w[0]!.toUpperCase() + w.slice(1)));
}

/** Prefixes and suffixes English adds to almost any word, so “untextured” and “textureless” count when “textured” and “texture” do. */
const PREFIXES = ['un', 're', 'non', 'pre', 'mis', 'over', 'under', 'out', 'anti', 'semi', 'multi', 'sub', 'super', 'counter'];
const SUFFIXES = ['less', 'like', 'ness'];
/** The base has to be a real word of some length, so a typo can't hide behind a short one. */
const MIN_BASE = 5;

function isAffixed(word: string, speller: Speller): boolean {
  const lower = word.toLowerCase();
  const real = (base: string) => base.length >= MIN_BASE && speller.correct(base);
  return PREFIXES.some((p) => lower.startsWith(p) && real(lower.slice(p.length))) || SUFFIXES.some((x) => lower.endsWith(x) && real(lower.slice(0, -x.length)));
}

/** What can start a sentence, so a capital after it says nothing. A closing ” usually leads to a speech tag, so it doesn't. */
const SENTENCE_START = /[.!?…“"‘'(—–:;\-]$/u;

/** Capitalised, not all capitals, and in mid-sentence: Brannoch, Ysolde, McAllister. */
export function isNameLike(text: string, from: number, word: string): boolean {
  if (!/^\p{Lu}/u.test(word) || !/\p{Ll}/u.test(word)) return false;
  const before = text.slice(0, from).trimEnd();
  return before !== '' && !SENTENCE_START.test(before);
}

/** Misspelt words. `ignored` holds words the writer has said to leave alone in this scene. */
export function spellingIssues(text: string, speller: Speller, ignored: Set<string> = new Set()): Issue[] {
  return words(text)
    .filter((w) => !ignored.has(w.word) && !isCorrect(w.word, speller))
    .map(({ word, from, to }): Issue => {
      const issue: Issue = { from, to, kind: 'spelling', rule: 'spelling', message: `“${word}” may be misspelt.`, suggestions: [] };
      return isNameLike(text, from, word) ? { ...issue, message: `“${word}” isn’t in the dictionary. Is it a name?`, name: true } : issue;
    });
}

/** Optimal string alignment distance: edits, counting a swap of two letters as one. */
export function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[a.length]![b.length]!;
}

const capitalised = (w: string) => /^\p{Lu}/u.test(w);
const allowed = (name: string) => (name.length <= 4 ? 1 : 2);

/**
 * Near misses of the story's names, like "Mamma Lou" for Mama Lou. A
 * name of several words is caught even when each word is a real one; a
 * one-word name only when the word isn't in the dictionary, so Jane is
 * never mistaken for June.
 */
export function nameIssues(text: string, names: string[], speller: Speller): Issue[] {
  const tokens = words(text);
  const exact = new Set(names);
  const issues: Issue[] = [];
  const taken: [number, number][] = [];
  // Longest names first, so a whole name wins over a part of it.
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length === 0 || !parts.every(capitalised)) continue;
    for (let i = 0; i + parts.length <= tokens.length; i++) {
      const window = tokens.slice(i, i + parts.length);
      if (!window.every((t) => capitalised(t.word))) continue;
      // The words of a name are only one space apart.
      if (window.some((t, k) => k > 0 && text.slice(window[k - 1]!.to, t.from) !== ' ')) continue;
      const found = window.map((t) => t.word).join(' ');
      if (found === name || exact.has(found)) continue;
      const distance = editDistance(found, name);
      if (distance === 0 || distance > allowed(name)) continue;
      if (parts.length === 1 && isCorrect(found, speller)) continue;
      const from = window[0]!.from;
      const to = window[window.length - 1]!.to;
      if (taken.some(([a, b]) => from < b && to > a)) continue;
      taken.push([from, to]);
      issues.push({ from, to, kind: 'spelling', rule: 'name', message: `Did you mean ${name}?`, suggestions: [name] });
    }
  }
  return issues;
}

/** Contractions typed without their apostrophe. */
const CONTRACTIONS: Record<string, string> = Object.fromEntries(
  ['don’t', 'doesn’t', 'didn’t', 'can’t', 'won’t', 'isn’t', 'wasn’t', 'aren’t', 'weren’t', 'hasn’t', 'haven’t', 'hadn’t', 'couldn’t', 'wouldn’t', 'shouldn’t', 'mustn’t', 'ain’t', 'I’m', 'I’ve', 'you’re', 'they’re', 'we’ve', 'they’ve', 'you’ve', 'that’s', 'what’s', 'there’s', 'here’s', 'who’s', 'it’ll', 'she’ll', 'he’ll', 'we’ll', 'they’ll', 'you’ll', 'I’ll'].map((c) => [c.replace('’', '').toLowerCase(), c]),
);

/** Plurals that own something, typed without the apostrophe: "womens coats". */
const OWNING: Record<string, string> = { womens: 'women’s', mens: 'men’s', childrens: 'children’s', peoples: 'people’s' };

/**
 * "dont" and its kind: the fix puts the apostrophe back, and after he, she or
 * it gives "doesn’t" straight away, so "She dont know" is caught in one go.
 */
function missingApostrophe(issue: Issue, text: string): Issue {
  const word = text.slice(issue.from, issue.to);
  const owning = OWNING[word.toLowerCase()];
  if (owning) return { ...issue, message: `“${word}” needs an apostrophe: “${owning}”.`, suggestions: [/^\p{Lu}/u.test(word) ? owning[0]!.toUpperCase() + owning.slice(1) : owning] };
  let fixed = CONTRACTIONS[word.toLowerCase()];
  if (!fixed) return issue;
  if (/^[A-Z]/.test(word) && !fixed.startsWith('I’')) fixed = fixed[0]!.toUpperCase() + fixed.slice(1);
  const before = /(\p{L}+)\s+$/u.exec(text.slice(Math.max(0, issue.from - 12), issue.from))?.[1]?.toLowerCase();
  if (word.toLowerCase() === 'dont' && (before === 'he' || before === 'she' || before === 'it')) {
    return { ...issue, message: `With “${before}”, it’s “doesn’t”.`, suggestions: [word[0] === 'D' ? 'Doesn’t' : 'doesn’t', fixed] };
  }
  return { ...issue, message: `“${word}” needs an apostrophe.`, suggestions: [fixed] };
}

/**
 * "colour" in an American book, "realize" in a British one: not a mistake but
 * another English's spelling, so Sam says whose and offers this book's. A
 * likely name is left as it is, so "Lincoln Center" stays Lincoln Center.
 */
function anotherEnglish(issue: Issue, text: string, speller: Speller): Issue {
  if (issue.name || issue.suggestions.length > 0) return issue;
  const word = text.slice(issue.from, issue.to);
  const other = speller.otherSpelling?.(word) ?? otherEnglish(word, (w) => speller.correct(w));
  if (!other || !speller.correct(other.here)) return issue;
  return { ...issue, message: `“${word}” is the ${other.english} spelling. This book spells it “${other.here}”.`, suggestions: [other.here], english: other.english as OtherEnglish };
}

/** "recieve", "occured", "definately": misspellings so common that Sam names the word meant at once. */
function knownMisspelling(issue: Issue, text: string, speller: Speller): Issue {
  if (issue.name || issue.suggestions.length > 0 || !speller.meant) return issue;
  const word = text.slice(issue.from, issue.to);
  const meant = speller.meant(word);
  if (!meant || !speller.correct(meant)) return issue;
  const fixed = /^\p{Lu}/u.test(word) ? meant[0]!.toUpperCase() + meant.slice(1) : meant;
  return { ...issue, message: `“${word}” is a common misspelling of “${fixed}”.`, suggestions: [fixed], known: true };
}

/** Spelling and names together, with a name's near miss taking the place of a plain misspelling. */
export function checkSpelling(text: string, speller: Speller, names: string[], ignored: Set<string> = new Set()): Issue[] {
  const near = nameIssues(text, names, speller).filter((i) => !ignored.has(text.slice(i.from, i.to)));
  const plain = spellingIssues(text, speller, ignored)
    .filter((s) => !near.some((n) => s.from < n.to && s.to > n.from))
    .map((s) => missingApostrophe(s, text))
    .map((s) => anotherEnglish(s, text, speller))
    .map((s) => knownMisspelling(s, text, speller));
  return [...near, ...plain].sort((a, b) => a.from - b.from);
}

const sorted = (w: string) => [...w.toLowerCase()].sort().join('');

/**
 * What one more slip costs against how well a suggestion fits (in natural
 * logs): one ordinary slip further off, it has to be about 150 times likelier
 * where it stands to come first. Slips are weighed by slipCost in slips.ts.
 */
const EDIT_COST = 5;

/**
 * Suggestions, best first: the cheapest slips (see slipCost: letters in the
 * wrong order, a neighbouring key or a doubled letter cost less than any other
 * edit), then the same letters rearranged, so "teh" offers "the" before "ten"
 * and "grammer" offers "grammar" before "crammer". Acronyms only for words in
 * capitals, and names after ordinary words when the word is in lower case. With `fit` (see
 * context.ts), how well each suggestion fits the words around it is weighed
 * against its edits, so "the stroe was" offers "store" before "strobe".
 */
export function rankSuggestions(word: string, suggestions: string[], limit = 6, fit?: (suggestion: string) => number): string[] {
  const shouting = word.length > 1 && word === word.toUpperCase();
  const lower = word === word.toLowerCase();
  return suggestions
    .filter((s) => shouting || !(s.length > 1 && s === s.toUpperCase()))
    .map((s, i) => {
      const edits = slipCost(word, s);
      const anagram = sorted(s) === sorted(word) ? 0 : 1;
      // Letters typed in the wrong order are the likeliest slip, so they count as half an edit against the fit.
      const cost = fit ? EDIT_COST * (edits - (1 - anagram) / 2) - fit(s) : edits;
      return { s, i, cost, anagram, name: lower && s !== s.toLowerCase() ? 1 : 0 };
    })
    .sort((a, b) => a.cost - b.cost || a.anagram - b.anagram || a.name - b.name || a.i - b.i)
    .slice(0, limit)
    .map((r) => r.s);
}
