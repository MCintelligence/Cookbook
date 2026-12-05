// Reads the English Speller Database (ESDB, formerly SCOWLv2) by Kevin Atkinson,
// https://github.com/en-wl/wordlist, from its source file data/scowl-pre.txt.
// The format is documented in that repository's README ("File Format"); this is
// an independent reader of it, so none of ESDB's own scripts are run.
//
// Each word form comes out with the smallest ESDB size it belongs to (35 most
// common … 85 valid but old), its part of speech and class, any usage note, and
// for each of five spellings (US, GB -ise, GB -ize, CA, AU) its variant level
// (0 none … 9 an outright misspelling), or none where that spelling doesn't use it.

import { readFileSync } from 'node:fs';

/** The spellings, in the order their bits are kept. */
export const SPELLINGS = ['A', 'B', 'Z', 'C', 'D'];
const LEVEL = { '': 0, '.': 1, '=': 2, '?': 3, v: 4, '~': 5, V: 6, '@': 7, '-': 8, x: 9 };
const REGION_SPELLING = { US: ['A'], GB: ['B', 'Z'], CA: ['C'], AU: ['D'] };
/** A derived form's own annotation, as a variant level: uncommon, archaic, infrequent or inapplicable forms are words, but not ones to offer. */
const ANNOTATION_LEVEL = { '*': 0, '-': 8, '@': 7, '~': 6, '!': 8, '†': 0 };

const VARIANT_TOKEN = /^(?:[ABZCD_][.=?v~V@x-]?|\{\d+\}|\+)$/;

/** Splits on a separator outside parentheses. */
function splitTop(s, sep) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && s.startsWith(sep, i)) {
      out.push(s.slice(start, i));
      start = i + sep.length;
      i += sep.length - 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

function parseVariantInfo(text) {
  const codes = new Map();
  for (const tok of text.split(' ')) {
    if (!tok || tok.startsWith('{') || tok === '+') continue;
    codes.set(tok[0], LEVEL[tok.slice(1)] ?? 0);
  }
  return codes;
}

/** "abaci~" → ["abaci", 6]; "-" → null. */
function parseDerived(text) {
  let w = text.trim();
  if (!w || w === '-') return null;
  let level = 0;
  while (w.length > 1 && w.at(-1) in ANNOTATION_LEVEL) {
    level = Math.max(level, ANNOTATION_LEVEL[w.at(-1)]);
    w = w.slice(0, -1);
  }
  return [w, level];
}

/** One line's derived entries, each [word, level, own variant codes or null]. */
function parseEntries(text) {
  const out = [];
  for (const part of splitTop(text, ', ')) {
    const p = part.trim();
    if (p.startsWith('(') && p.endsWith(')')) {
      for (const alt of p.slice(1, -1).split(' | ')) {
        const colon = alt.indexOf(': ');
        let codes = null;
        let extra = 0;
        let word = alt;
        if (colon >= 0) {
          const info = alt.slice(0, colon).trim();
          word = alt.slice(colon + 2);
          for (const tok of info.split(' ')) {
            if (!tok) continue;
            if ('ABZCD_'.includes(tok[0])) {
              codes ??= new Map();
              codes.set(tok[0], LEVEL[tok.slice(1)] ?? 0);
            } else extra = Math.max(extra, LEVEL[tok] ?? 0);
          }
        }
        const d = parseDerived(word);
        if (d) out.push([d[0], Math.max(d[1], extra), codes]);
      }
    } else {
      const d = parseDerived(p);
      if (d) out.push([d[0], d[1], null]);
    }
  }
  return out;
}

const LEMMA = /^(?<ga>[-@!])?(?<word>.+?)(?: <(?<pos>[^/>]*)(?:\/(?<cls>[^>]*))?>)?(?: \{(?<defn>[^}]*)\})?(?: \((?<usage>[^)]*)\))?$/;

function parseLine(raw) {
  const line = raw.replace(/\s*#.*$/, '');
  if (!line.trim()) return null;
  const parts = splitTop(line, ': ');
  const info = parts.shift();
  const size = Number(/^\d+/.exec(info)?.[0]);
  if (!(size > 0)) return null;
  const region = /\b(US|GB|CA|AU)\b/.exec(info.replace(/\[[^\]]*\]/g, ''))?.[1] ?? null;
  let variants = null;
  if (parts.length > 1 && parts[0].split(' ').every((t) => VARIANT_TOKEN.test(t))) variants = parseVariantInfo(parts.shift());
  const lemmaText = parts.shift() ?? '';
  const lt = lemmaText.trim();
  // "- <n>" is the placeholder for a line that carries only derived forms.
  const placeholder = lt === '-' || lt.startsWith('- ');
  const m = LEMMA.exec(placeholder ? `-${lt.slice(1).trim() ? ' ' + lt.slice(1).trim() : ''}`.replace(/^- /, '\u0000 ') : lt);
  if (!m) return null;
  const g = m.groups;
  const lemma = placeholder ? '-' : g.word.trim();
  const groupLevel = placeholder ? 0 : g.ga === '@' ? 7 : g.ga === '-' ? 8 : g.ga === '!' ? 8 : 0;
  const entries = parts.length ? parseEntries(parts.join(': ')) : [];
  return { size, region, variants, lemma: lemma === '-' ? null : parseDerived(lemma)?.[0] ?? null, lemmaLevel: groupLevel, pos: g.pos ?? '', cls: g.cls ?? '', usage: g.usage ?? '', entries };
}

/**
 * The implied spellings of the README: within a group, with no Z line B implies
 * Z; with no C line Z implies C; with no D line B implies D.
 */
function expand(codes, present) {
  const out = new Map(codes);
  if (!present.has('Z') && out.has('B') && !out.has('Z')) out.set('Z', out.get('B'));
  if (!present.has('C') && out.has('Z') && !out.has('C')) out.set('C', out.get('Z'));
  if (!present.has('D') && out.has('B') && !out.has('D')) out.set('D', out.get('B'));
  return out;
}

const ALL = new Map(SPELLINGS.map((s) => [s, 0]));

/**
 * Every word form in the file: a Map from the form to { size, levels: [5 levels
 * or null], pos:Set, cls:Set, usage:Set, lemmas:Set }.
 */
export function readEsdb(path) {
  const text = readFileSync(path, 'utf8');
  const forms = new Map();
  /** Spelling variants of one form: for each spelling, the best form it takes. */
  const variants = [];
  const add = (word, size, levels, line) => {
    let f = forms.get(word);
    if (!f) forms.set(word, (f = { size, levels: [null, null, null, null, null], pos: new Set(), cls: new Set(), usage: new Set(), lemmas: new Set() }));
    f.size = Math.min(f.size, size);
    levels.forEach((lv, i) => {
      if (lv !== null && (f.levels[i] === null || lv < f.levels[i])) f.levels[i] = lv;
    });
    if (line.pos) f.pos.add(line.pos);
    if (line.cls) f.cls.add(line.cls);
    if (line.usage) for (const u of line.usage.split(/,\s*/)) f.usage.add(u);
  };
  for (const block of text.split(/\n\s*\n/)) {
    const lines = block.split('\n').map(parseLine).filter(Boolean);
    if (lines.length === 0) continue;
    const present = new Set(lines.flatMap((l) => (l.variants ? [...l.variants.keys()] : [])));
    // Lines with different spellings run in parallel: the n-th line of one spelling
    // matches the n-th line of another, entry for entry ("colors" with "colours").
    const rowOf = new Map();
    const slots = new Map();
    for (const line of lines) {
      let codes = line.variants ?? ALL;
      if (codes.has('_')) codes = new Map(SPELLINGS.map((s) => [s, codes.get('_')]));
      codes = expand(codes, present);
      if (line.region) {
        const keep = REGION_SPELLING[line.region];
        codes = new Map([...codes].filter(([s]) => keep.includes(s)));
        if (codes.size === 0) codes = new Map(keep.map((s) => [s, 0]));
      }
      const levelsFor = (extra, own) => {
        const c = own ? expand(own.has('_') ? new Map(SPELLINGS.map((s) => [s, own.get('_')])) : own, present) : codes;
        return SPELLINGS.map((s) => (c.has(s) && (!own || codes.has(s) || !line.variants) ? Math.max(c.get(s), extra) : null));
      };
      const sig = [...codes].map(([c, l]) => c + l).sort().join(' ');
      const row = rowOf.get(sig) ?? 0;
      rowOf.set(sig, row + 1);
      const slot = (k, word, levels) => {
        if (!line.variants) return;
        const key = `${line.pos}:${row}:${k}`;
        if (!slots.has(key)) slots.set(key, []);
        slots.get(key).push([word, levels]);
      };
      if (line.lemma) {
        const lv = levelsFor(line.lemmaLevel, null);
        add(line.lemma, line.size, lv, line);
        slot(-1, line.lemma, lv);
      }
      line.entries.forEach(([word, level, own], k) => {
        const lv = levelsFor(Math.max(level, line.lemmaLevel), own);
        add(word, line.size, lv, line);
        slot(k, word, lv);
      });
    }
    for (const forms of slots.values()) {
      if (new Set(forms.map(([w]) => w)).size < 2) continue;
      // For each spelling, its preferred form: the lowest level that spelling gives.
      const best = SPELLINGS.map((_, i) => {
        let pick = null;
        for (const [w, lv] of forms) if (lv[i] !== null && (pick === null || lv[i] < pick[1])) pick = [w, lv[i]];
        return pick ? pick[0] : null;
      });
      if (new Set(best.filter(Boolean)).size > 1) variants.push(best);
    }
  }
  return { forms, variants };
}
