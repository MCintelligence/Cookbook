# Salty Sam's lexicon

`build.mjs` makes `public/lexicon/` from open sources. The app reads it in
`src/proofread/lexicon.ts` (spelling) and `src/proofread/inclusive.ts` (Spicy
Sally's inclusive-language check).

## Rebuilding

The sources are fetched into a cache folder outside the app's own dependencies,
so a normal `npm ci` never downloads them. Packages are installed with
`--ignore-scripts`, and everything is read as data: no source's own code runs.

```sh
mkdir -p .cache/lexicon && cd .cache/lexicon
git clone https://github.com/en-wl/wordlist esdb
git -C esdb checkout f7f278cd811efadb2439be5e514b7eacfe099444
npm init -y >/dev/null
npm install --ignore-scripts --no-audit --no-fund \
  cities.json@1.1.67 wordnet-db@3.1.14 cuss@2.2.0 retext-equality@7.1.0 @dsojevic/profanity-list@1.0.0
cd ../..
ESDB_COMMIT=f7f278cd811efadb2439be5e514b7eacfe099444 \
  node scripts/lexicon/build.mjs .cache/lexicon/esdb .cache/lexicon/node_modules
```

It takes about ten seconds and writes:

| file | what it holds |
| --- | --- |
| `en-words.txt.gz` | about 589,000 words, names and places, each with flags: the Englishes it is right in (US, GB -ise, GB -ize, CA, AU), whether it may be offered as a suggestion there, a commonness tier, and name, place, abbreviation, offensive, vulgar, informal, phrase and rare marks |
| `en-variants.txt.gz` | 9,004 rows of the same word in each of the five spellings |
| `en-errors.txt.gz` | about 204,000 predicted misspellings with the word meant |
| `en-sensitive.tsv` | 2,443 sensitive terms with a severity |
| `en-inclusive.json` | 253 inclusive-language entries (455 terms) with gentler alternatives |
| `NOTICE.md` | every source and its licence, in full |
| `report.json` | the counts above |

## Rules this lexicon is built under

- **Open sources only**, each under a licence that allows shipping it inside an
  Apache-2.0 app with a notice: ESDB, WordNet, GeoNames (CC BY 4.0), Unicode
  CLDR, cuss, retext-equality and @dsojevic/profanity-list.
- **No proprietary lexicon** is read, copied, or used to choose, filter,
  tune or test anything.
- **Copyleft lists are used only to measure**, never shipped or built from.
  The Wikipedia-derived misspelling lists (GPL-3.0 and CC BY-SA 4.0) score
  the result; they are not in this repository.
- **Predicted misspellings are made, not collected.** `errors.mjs` applies
  spelling patterns (ie/ei, doubled letters, sound-alike endings, the
  unstressed vowel, silent letters) to common words. It keeps a result only
  when no source spells a word that way, and only when it isn't common beside
  the word it would be a slip for.

## Choices worth knowing

- **ESDB sizes.** Sizes 35–60 are right as they stand. Sizes 70–85 are
  right only when WordNet also has the word; otherwise they are kept as
  *rare*, known but not taken as right. ESDB's own advice is that size 70
  "should be usable … for those who don't mind a few errors", and that 80
  and up are word-game lists. Without this rule, "accidently", "idealogy" and
  "fouth" would pass.
- **Variants.** A spelling is right in an English up to ESDB's *common
  variant* level, and offered only when preferred or an equal. Less common
  variants count as another English's spelling, so "color" is right in
  Canada but marked as American in Australia, as ESDB has it.
- **Gazetteer names** (GeoNames, CLDR) are right only with a capital, and
  `Lexicon.ok` refuses ones of three letters or fewer, or ones that are
  themselves a predicted misspelling. A town called Teh never hides a slip.
- **WordNet's own slips.** A spelling only WordNet vouches for, which a rule
  makes from a common word, is set aside ("publically", "cannister"). A
  broader test, "one slip from a common word", was tried and rejected: about
  half of what it caught were real technical words.
