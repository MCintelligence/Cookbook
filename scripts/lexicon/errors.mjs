// Predicts the misspellings people make of common words, from patterns of
// English spelling, so Salty Sam can name the word meant at once: "recieve"
// is "receive", "occured" is "occurred". Nothing is collected from anyone's
// writing or from another product's lists: each misspelling is made by a rule
// below from a word in the open word lists, and kept only when it is not
// itself a word.

const VOWEL = 'aeiou';
const DOUBLES = 'bcdfgklmnprstz';

/** Each rule: a name, and the misspellings it makes of a word. */
const RULES = [
  // i before e, and the exceptions people over-apply.
  ['ie-ei', (w) => swapAll(w, 'ie', 'ei').concat(swapAll(w, 'ei', 'ie'))],
  // A doubled letter written once (occurred → occured, accommodate → accomodate).
  ['undouble', (w) => [...w].flatMap((c, i) => (i > 0 && c === w[i - 1] && DOUBLES.includes(c) ? [w.slice(0, i) + w.slice(i + 1)] : []))],
  // A single letter written twice, between vowels or at a final -il/-ul/-al (until → untill).
  ['double', (w) => [...w].flatMap((c, i) => (DOUBLES.includes(c) && w[i - 1] !== c && w[i + 1] !== c && VOWEL.includes(w[i - 1] ?? '') && (VOWEL.includes(w[i + 1] ?? '') || (i === w.length - 1 && 'lr'.includes(c))) ? [w.slice(0, i + 1) + w.slice(i)] : []))],
  // Endings that sound alike.
  ['ending', (w) => ENDINGS.flatMap(([a, b]) => (w.endsWith(a) ? [w.slice(0, -a.length) + b] : []))],
  // The unstressed vowel, written as another vowel (separate → seperate, definitely → definately).
  ['schwa', (w) => SCHWA.flatMap(([a, b]) => swapAll(w, a, b))],
  // Silent and swallowed letters.
  ['silent', (w) => SILENT.flatMap(([a, b]) => swapAll(w, a, b))],
  // -ically and -ly mixed up (publicly → publically, basically → basicly).
  ['ly', (w) => (w.endsWith('ically') ? [w.slice(0, -6) + 'icly'] : w.endsWith('icly') ? [w.slice(0, -4) + 'ically'] : [])],
];

const ENDINGS = [
  ['ance', 'ence'], ['ence', 'ance'], ['ant', 'ent'], ['ent', 'ant'], ['ancy', 'ency'], ['ency', 'ancy'],
  ['able', 'ible'], ['ible', 'able'], ['ary', 'ery'], ['ery', 'ary'], ['ory', 'ary'],
  ['tion', 'sion'], ['sion', 'tion'], ['cede', 'ceed'], ['ceed', 'cede'], ['sede', 'cede'],
  ['ful', 'full'], ['ous', 'ious'], ['eous', 'ous'], ['ious', 'ous'], ['ise', 'ice'], ['ice', 'ise'],
  ['ight', 'ite'], ['ward', 'wards'],
];
const SCHWA = [
  ['arat', 'erat'], ['erat', 'arat'], ['itely', 'ately'], ['ite', 'ate'], ['ament', 'ement'], ['ement', 'ament'],
  ['ilege', 'elege'], ['ilege', 'ledge'], ['ance', 'ence'], ['ar', 'er'], ['er', 'ar'], ['or', 'er'],
  ['ible', 'able'], ['ate', 'ite'], ['ude', 'ood'],
];
const SILENT = [
  ['wh', 'w'], ['rh', 'r'], ['gn', 'n'], ['kn', 'n'], ['mb', 'm'], ['sc', 's'], ['ght', 't'], ['gue', 'ge'],
  ['nm', 'm'], ['rd', 'r'], ['dge', 'ge'], ['tch', 'ch'], ['ps', 's'], ['bt', 't'], ['ct', 't'],
];

/** Every way of replacing one `a` in w with `b`. */
function swapAll(w, a, b) {
  const out = [];
  for (let i = w.indexOf(a); i >= 0; i = w.indexOf(a, i + 1)) out.push(w.slice(0, i) + b + w.slice(i + a.length));
  return out;
}

/**
 * The predicted misspellings of `words` ([word, weight], weight = how common),
 * as [misspelling, word meant, rule]. A misspelling that rules make of two
 * words goes to the more common; one that is a word in its own right, by
 * `isWord`, or written nearly as often as the word itself, by `tooCommon`, is dropped.
 */
export function predictErrors(words, isWord, tooCommon = () => false) {
  const best = new Map();
  for (const [word, weight] of words) {
    for (const [rule, make] of RULES) {
      for (const bad of make(word)) {
        if (bad === word || bad.length < 4 || isWord(bad) || tooCommon(bad, word)) continue;
        const had = best.get(bad);
        if (!had || weight > had[1]) best.set(bad, [word, weight, rule]);
      }
    }
  }
  return [...best].map(([bad, [good, , rule]]) => [bad, good, rule]).sort(([a], [b]) => (a < b ? -1 : 1));
}
