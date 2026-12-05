// Builds Salty Sam's English lexicon, public/lexicon/, from open sources only.
//
//   node scripts/lexicon/build.mjs <ESDB checkout> [node_modules with the data packages]
//
// Sources, each under its own licence (see public/lexicon/NOTICE.md):
//   ESDB (SCOWLv2), https://github.com/en-wl/wordlist, MIT-like with notices
//   WordNet 3.1 (npm wordnet-db), WordNet licence
//   GeoNames cities and regions (npm cities.json), CC BY 4.0
//   Unicode CLDR names of countries, languages and currencies, as built into Node's Intl
//   cuss and @dsojevic/profanity-list (npm), MIT
//   Google Books Ngram fiction counts already in public/dictionaries/word-pairs.txt, CC BY 3.0
//
// Nothing here reads, or was checked against, any proprietary lexicon.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readEsdb, SPELLINGS } from './esdb.mjs';
import { predictErrors } from './errors.mjs';

const esdbDir = process.argv[2];
const modules = process.argv[3] ?? 'node_modules';
if (!esdbDir) {
  console.error('usage: node scripts/lexicon/build.mjs <ESDB checkout> [node_modules]');
  process.exit(1);
}
const OUT = 'public/lexicon';
mkdirSync(OUT, { recursive: true });

// ---------- flags (also described in src/proofread/lexicon.ts) ----------
export const F = {
  /** bits 0-4: the word is right in A, B, Z, C, D */
  ok: (i) => 1 << i,
  /** bits 5-9: and worth offering as a suggestion there */
  offer: (i) => 1 << (5 + i),
  tierShift: 10, // bits 10-12: 0 = most common (ESDB 35) … 5 = old (85), 6 = from a names or places list
  error: 1 << 13, // a misspelling, never right
  name: 1 << 14, // a person, people or thing's proper name
  place: 1 << 15,
  abbr: 1 << 16,
  offensive: 1 << 17,
  vulgar: 1 << 18,
  informal: 1 << 19,
  phrase: 1 << 20, // more than one word
  rare: 1 << 21, // a real but rare or old word (ESDB 80 and 85): known, not taken as right, since it is more often a slip
};
const ALL_OK = 0b11111;
const ALL_OFFER = 0b11111 << 5;
const TIER = { 35: 0, 40: 1, 50: 1, 55: 2, 60: 2, 70: 3, 80: 4, 85: 5 };

const entries = new Map(); // word -> flags
const source = new Map(); // word -> Set of sources, for the record
const set = (word, flags, from) => {
  entries.set(word, (entries.get(word) ?? 0) | flags);
  if (!source.has(word)) source.set(word, new Set());
  source.get(word).add(from);
};
const tierOf = (flags) => (flags >> F.tierShift) & 7;
const withTier = (flags, tier) => (flags & ~(7 << F.tierShift)) | (tier << F.tierShift);

// ---------- ESDB ----------
const { forms, variants } = readEsdb(join(esdbDir, 'data/scowl-pre.txt'));
/** The Englishes a larger-size word would be right in, kept while it waits for WordNet to vouch for it. */
const heldOk = new Map();
const NAME_CLASSES = new Set(['person', 'surname', 'name', 'name?', 'demonym', 'trademark']);
for (const [word, f] of forms) {
  let flags = 0;
  f.levels.forEach((lv, i) => {
    if (lv === null) return;
    // Right up to a common variant (v); offered only when preferred or an equal (?, =, .).
    // Less common variants (~, V) count as another English's spelling.
    if (lv <= 4) flags |= F.ok(i);
    if (lv <= 3) flags |= F.offer(i);
  });
  if (f.levels.some((lv) => lv === 9) && !(flags & ALL_OK)) flags |= F.error;
  flags |= (TIER[f.size] ?? 5) << F.tierShift;
  if ([...f.cls].some((c) => NAME_CLASSES.has(c))) flags |= F.name;
  if (f.cls.has('place')) flags |= F.place;
  if (f.pos.has('abbr') || f.cls.has('abbr')) flags |= F.abbr;
  for (const u of f.usage) {
    if (u.startsWith('offensive')) flags |= F.offensive;
    if (u === 'vulgar-1') flags |= F.vulgar;
    if (u === 'informal' || u === 'colloquial' || u === 'nonstandard') flags |= F.informal;
  }
  if (flags & (F.offensive | F.vulgar)) flags &= ~ALL_OFFER;
  if (/\s/.test(word)) flags |= F.phrase;
  // ESDB's own advice: sizes above 70 hold Scrabble words and old spellings that are
  // more often someone's slip ("agin", "fouth") than meant.
  // Size 70 ESDB calls usable "if you don't mind a few errors" ("accidently", "idealogy"),
  // so a size-70 word is right only when WordNet has it too (see below).
  if (f.size >= 70 && !(flags & (F.name | F.place))) {
    if (flags & ALL_OK) heldOk.set(word, flags & (ALL_OK | ALL_OFFER));
    flags = (flags & ~(ALL_OK | ALL_OFFER)) | F.rare;
  }
  set(word, flags, 'esdb');
}

// ---------- names and places from other lists: right everywhere, offered, tier 6 ----------
const PLAIN_NAME = /^[\p{L}][\p{L}\p{M}'’.\- ]*[\p{L}\p{M}.]$/u;
const addName = (word, kind, from) => {
  const w = word.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!PLAIN_NAME.test(w) || w.length > 60) return;
  const had = entries.get(w);
  let flags = (had ?? withTier(0, 6)) | ALL_OK | (had === undefined ? ALL_OFFER : 0) | kind;
  if (/ /.test(w)) flags |= F.phrase;
  set(w, flags, from);
};

const cities = JSON.parse(readFileSync(join(modules, 'cities.json/cities.json'), 'utf8'));
const admin1 = JSON.parse(readFileSync(join(modules, 'cities.json/admin1.json'), 'utf8'));
const admin2 = JSON.parse(readFileSync(join(modules, 'cities.json/admin2.json'), 'utf8'));
for (const c of cities) addName(c.name, F.place, 'geonames');
for (const a of [...admin1, ...admin2]) addName(a.name, F.place, 'geonames');

// CLDR, through Intl: every country and region, language and currency English has a name for.
const az = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const regions = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
for (const a of az) for (const b of az) {
  const n = regions.of(a + b);
  if (n) addName(n, F.place, 'cldr');
}
const languages = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
const lower = az.toLowerCase();
for (const a of lower) for (const b of lower) {
  for (const code of [a + b, ...[...lower].map((c) => a + b + c)]) {
    let n;
    try { n = languages.of(code); } catch { n = undefined; }
    if (n && !/[()]/.test(n)) addName(n, F.name, 'cldr');
  }
}
const currencies = new Intl.DisplayNames(['en'], { type: 'currency', fallback: 'none' });
for (const code of Intl.supportedValuesOf('currency')) {
  const n = currencies.of(code);
  if (n) for (const part of [n]) addName(part, 0, 'cldr');
}

// ---------- WordNet: lemmas the other lists lack, kept with their own capitals ----------
for (const pos of ['noun', 'verb', 'adj', 'adv']) {
  const text = readFileSync(join(modules, `wordnet-db/dict/data.${pos}`), 'latin1');
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('  ')) continue;
    const f = line.split(' ');
    const n = parseInt(f[3], 16);
    for (let k = 0; k < n; k++) {
      const raw = f[4 + 2 * k];
      if (!raw) continue;
      const w = raw.replace(/\(\w+\)$/, '').replace(/_/g, ' ');
      if (!/^[\p{L}][\p{L}\p{M}'.\- ]*$/u.test(w)) continue;
      // A word ESDB keeps only in its larger sizes is real when WordNet, a curated
      // dictionary, has it too: "binturong", "aardwolf". Old spellings like "agin",
      // and slips like "accidently", it lacks.
      const had = entries.get(w);
      if (had !== undefined) {
        if (had & F.rare && heldOk.has(w)) {
          // Right in the Englishes ESDB has it in; offered only if ESDB would.
          entries.set(w, (had & ~F.rare) | heldOk.get(w));
          source.get(w).add('wordnet');
        }
        continue;
      }
      let flags = withTier(0, 6) | ALL_OK;
      // WordNet lists rare and technical senses; such words are right, but only offered when common.
      if (/ /.test(w)) flags |= F.phrase;
      if (/^\p{Lu}/u.test(w)) flags |= F.name;
      set(w, flags, 'wordnet');
    }
  }
}

// ---------- word counts: the tier of words outside ESDB, from how often fiction uses them ----------
const counts = new Map();
for (const line of readFileSync('public/dictionaries/word-pairs.txt', 'utf8').split('\n')) {
  if (!line || line.startsWith('#') || line.includes('\t')) continue;
  const [w, n] = line.split(' ');
  counts.set(w, Number(n));
}
for (const [w, flags] of entries) {
  if (tierOf(flags) !== 6) continue;
  const n = counts.get(w.toLowerCase()) ?? 0;
  if (n >= 100) entries.set(w, withTier(flags, 3) | ALL_OFFER);
}

// ---------- sensitive terms ----------
const sensitive = new Map(); // term -> {severity 0-3, sources}
const flagTerm = (term, severity, from) => {
  const t = term.toLowerCase().trim();
  if (!t) return;
  const had = sensitive.get(t) ?? { severity: 0, from: new Set() };
  had.severity = Math.max(had.severity, severity);
  had.from.add(from);
  sensitive.set(t, had);
};
// cuss is read as text ("word: rating" pairs), so none of a package's code is run.
const cussText = readFileSync(join(modules, 'cuss/index.js'), 'utf8');
for (const m of cussText.matchAll(/^\s*(?:'([^']+)'|"([^"]+)"|([\p{L}\d]+)):\s*([0-2]),?\s*$/gmu)) flagTerm(m[1] ?? m[2] ?? m[3], Number(m[4]) + 1, 'cuss');
const profanity = JSON.parse(readFileSync(join(modules, '@dsojevic/profanity-list/en.json'), 'utf8'));
for (const p of profanity) {
  const terms = [p.match, ...(p.id ? [] : [])].flatMap((m) => String(m).split('|'));
  for (const t of terms) if (!/[*\\[\]()?+]/.test(t)) flagTerm(t, Math.min(3, Math.max(1, Number(p.severity) || 1)), 'profanity-list');
}
for (const [word, f] of forms) {
  for (const u of f.usage) {
    if (u === 'offensive-1') flagTerm(word, 3, 'esdb');
    else if (u === 'offensive-2' || u === 'vulgar-1') flagTerm(word, 2, 'esdb');
    else if (u === 'vulgar-3') flagTerm(word, 1, 'esdb');
  }
}
// Strongly sensitive words are never offered as a suggestion.
for (const [t, s] of sensitive) {
  if (s.severity < 2) continue;
  for (const form of [t, t[0].toUpperCase() + t.slice(1), t.toUpperCase()]) {
    if (entries.has(form)) entries.set(form, entries.get(form) & ~ALL_OFFER);
  }
}

// ---------- inclusive language: retext-equality's unconditional patterns, read as data ----------
const equalityText = readFileSync(join(modules, 'retext-equality/lib/patterns-en.js'), 'utf8');
const marker = 'export const patterns = ';
const equality = JSON.parse(equalityText.slice(equalityText.indexOf(marker) + marker.length, equalityText.lastIndexOf(']') + 1));
// Only the "basic" patterns, which are a concern wherever they appear. The "or" ones
// (actor / actress) depend on what the rest of the text says, and fiction is full of both.
const inclusive = equality
  .filter((p) => p.type === 'basic')
  .map((p) => ({ terms: Object.keys(p.inconsiderate), instead: Object.keys(p.considerate ?? {}), ...(p.note && { note: p.note.replace(/\s*\(source: [^)]*\)\s*$/, '') }) }));

// ---------- predicted misspellings ----------
// A misspelling is only predicted where no word is spelt that way (a rare word counts).
// Books misspell too, so being counted doesn't make it a word, unless it is common
// beside the word it would be a slip for.
// A spelling only WordNet vouches for, one rule away from a common word, is more
// likely a slip that crept into WordNet ("publically", "cannister") than a word.
const vouchedOnlyByWordnet = (w) => source.get(w)?.has('wordnet') && (source.get(w).size === 1 || heldOk.has(w));
const isWord = (w) => (entries.has(w) && !vouchedOnlyByWordnet(w)) || entries.has(w[0].toUpperCase() + w.slice(1));
const tooCommon = (bad, good) => (counts.get(bad) ?? 0) >= 0.2 * Math.max(1, counts.get(good) ?? 0);
const common = [...forms]
  .filter(([w, f]) => f.size <= 60 && /^[a-z]{4,}$/.test(w) && f.levels.some((lv) => lv !== null && lv <= 3) && !sensitive.has(w))
  .map(([w, f]) => [w, (counts.get(w) ?? 0) + (60 - f.size)]);
const errors = predictErrors(common, isWord, tooCommon);
let demoted = 0;
for (const [bad, good] of errors) {
  const f = entries.get(bad);
  if (f === undefined || !vouchedOnlyByWordnet(bad)) continue;
  if (tierOf(entries.get(good) ?? withTier(0, 7)) > 2) continue;
  entries.set(bad, (f & ~(ALL_OK | ALL_OFFER)) | F.rare);
  demoted++;
}

// ---------- write ----------
const sorted = [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
const words = `# Salty Sam's English lexicon: word<TAB>flags (hex). See src/proofread/lexicon.ts for the flags.\n${sorted.map(([w, f]) => `${w}\t${f.toString(16)}`).join('\n')}\n`;
writeFileSync(join(OUT, 'en-words.txt.gz'), gzipSync(words, { level: 9 }));

const uniq = [...new Map(variants.map((v) => [v.join('\t'), v])).values()].sort((a, b) => (a.join() < b.join() ? -1 : 1));
writeFileSync(join(OUT, 'en-variants.txt.gz'), gzipSync(`# The same word in each spelling: US\tGB -ise\tGB -ize (Oxford)\tCA\tAU. From ESDB.\n${uniq.map((v) => v.map((w) => w ?? '').join('\t')).join('\n')}\n`, { level: 9 }));

const sens = [...sensitive].sort(([a], [b]) => (a < b ? -1 : 1));
writeFileSync(join(OUT, 'en-sensitive.tsv'), `# term\tseverity (1 mild … 3 severe)\tsources\n${sens.map(([t, s]) => `${t}\t${s.severity}\t${[...s.from].join(',')}`).join('\n')}\n`);

writeFileSync(join(OUT, 'en-errors.txt.gz'), gzipSync(`# predicted misspelling\tthe word meant\trule. Made by scripts/lexicon/errors.mjs, not collected.\n${errors.map((e) => e.join('\t')).join('\n')}\n`, { level: 9 }));

writeFileSync(join(OUT, 'en-inclusive.json'), `${JSON.stringify(inclusive)}\n`);

// ---------- notices: every source's licence travels with what was made from it ----------
const licence = (path) => readFileSync(path, 'utf8').trim();
writeFileSync(
  join(OUT, 'NOTICE.md'),
  `# Salty Sam's English lexicon: sources and licences

Made by \`scripts/lexicon/build.mjs\` from open sources only. No proprietary lexicon was read,
copied or used to choose, filter or test anything here.

| file | made from |
| --- | --- |
| \`en-words.txt.gz\` | ESDB; GeoNames; Unicode CLDR; WordNet; tiers from Google Books Ngram counts |
| \`en-variants.txt.gz\` | ESDB |
| \`en-errors.txt.gz\` | ESDB word list run through the rules in \`scripts/lexicon/errors.mjs\` (made, not collected) |
| \`en-sensitive.tsv\` | cuss; @dsojevic/profanity-list; ESDB usage notes |
| \`en-inclusive.json\` | retext-equality's patterns that apply anywhere, with its alternatives and notes |

- **ESDB** (English Speller Database, formerly SCOWLv2) by Kevin Atkinson,
  https://github.com/en-wl/wordlist, commit ${process.env.ESDB_COMMIT ?? '(see build log)'}. Its notice, in full, is below.
- **GeoNames** city and region names, via the npm package cities.json, under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), https://www.geonames.org/.
- **Unicode CLDR** names of countries, languages and currencies, as built into Node.js's Intl,
  under the [Unicode License v3](https://www.unicode.org/license.txt).
- **WordNet 3.1**, Princeton University, via the npm package wordnet-db. Its licence is below.
- **cuss** and **retext-equality** by Titus Wormer (MIT), and **@dsojevic/profanity-list** by David Sojevic (MIT). Licences below.
- **Google Books Ngram Viewer** English Fiction counts (CC BY 3.0), already shipped as
  \`public/dictionaries/word-pairs.txt\`, set the tier of words outside ESDB.

## ESDB

\`\`\`
${licence(join(esdbDir, 'Copyright'))}
\`\`\`

## WordNet

\`\`\`
${licence(join(modules, 'wordnet-db/LICENSE'))}
\`\`\`

## cuss

\`\`\`
${licence(join(modules, 'cuss/license'))}
\`\`\`

## retext-equality

\`\`\`
${licence(join(modules, 'retext-equality/license'))}
\`\`\`

## @dsojevic/profanity-list

\`\`\`
${licence(join(modules, '@dsojevic/profanity-list/LICENSE'))}
\`\`\`
`,
);

// ---------- report ----------
const count = (pred) => sorted.filter(([w, f]) => pred(w, f)).length;
const report = {
  entries: sorted.length,
  bySource: Object.fromEntries(['esdb', 'geonames', 'cldr', 'wordnet'].map((s) => [s, [...source.values()].filter((x) => x.has(s)).length])),
  okIn: Object.fromEntries(SPELLINGS.map((s, i) => [s, count((w, f) => f & F.ok(i))])),
  coreLowercase: count((w, f) => tierOf(f) === 0 && w === w.toLowerCase() && !(f & F.error)),
  names: count((w, f) => f & F.name),
  places: count((w, f) => f & F.place),
  phrases: count((w, f) => f & F.phrase),
  abbreviations: count((w, f) => f & F.abbr),
  esdbMisspellings: count((w, f) => f & F.error),
  predictedMisspellings: errors.length,
  rare: count((w, f) => f & F.rare),
  rescuedByWordnet: [...source.entries()].filter(([w, s]) => s.has('esdb') && s.has('wordnet')).length,
  wordnetSlipsSetAside: demoted,
  variantRows: uniq.length,
  sensitiveTerms: sens.length,
  inclusivePatterns: inclusive.length,
  inclusiveTerms: inclusive.reduce((n, p) => n + p.terms.length, 0),
};
writeFileSync(join(OUT, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
