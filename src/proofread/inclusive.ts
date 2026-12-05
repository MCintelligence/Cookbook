/**
 * Spicy Sally's inclusive-language check: words and phrases that can hurt or
 * shut people out, each with gentler ways to say it. The list is
 * public/lexicon/en-inclusive.json, made from retext-equality's patterns (MIT)
 * by scripts/lexicon/build.mjs. The check starts off (see OPT_IN_RULES), and
 * it never reads inside speech: characters say what characters say.
 */

export interface InclusiveEntry {
  terms: string[];
  instead: string[];
  note?: string;
}

export interface InclusiveTable {
  /** Terms in any case, and terms with capitals of their own ("ADD"), which match only as written. */
  finds: RegExp[];
  /** For each term, lower-cased unless it has capitals of its own, its entry. */
  entryOf: Map<string, InclusiveEntry>;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pattern = (terms: string[], flags: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}'’])(?:${terms.map((t) => escape(t).replace(/ /g, '\\s+')).join('|')})(?![\\p{L}\\p{N}'’])`, flags);

export function compileInclusive(entries: InclusiveEntry[]): InclusiveTable | null {
  const entryOf = new Map<string, InclusiveEntry>();
  for (const e of entries) for (const t of e.terms) entryOf.set(/\p{Lu}/u.test(t) ? t : t.toLowerCase(), e);
  if (entryOf.size === 0) return null;
  const sorted = [...entryOf.keys()].sort((a, b) => b.length - a.length);
  const exact = sorted.filter((t) => /\p{Lu}/u.test(t));
  const anyCase = sorted.filter((t) => !/\p{Lu}/u.test(t));
  return { finds: [...(anyCase.length ? [pattern(anyCase, 'giu')] : []), ...(exact.length ? [pattern(exact, 'gu')] : [])], entryOf };
}

/** Ranges of a paragraph's text where the words are a character's, not the writer's. */
export type InSpeech = (from: number) => boolean;

export interface Found {
  from: number;
  to: number;
  term: string;
  entry: InclusiveEntry;
}

export function findInclusive(text: string, table: InclusiveTable, inSpeech: InSpeech): Found[] {
  const out: Found[] = [];
  for (const find of table.finds) {
    for (const m of text.matchAll(find)) {
      if (inSpeech(m.index) || out.some((f) => m.index < f.to && m.index + m[0].length > f.from)) continue;
      const term = m[0].replace(/\s+/g, ' ');
      const entry = table.entryOf.get(term) ?? table.entryOf.get(term.toLowerCase());
      if (entry) out.push({ from: m.index, to: m.index + m[0].length, term, entry });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}
