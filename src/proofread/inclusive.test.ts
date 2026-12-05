import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compileInclusive, type InclusiveEntry } from './inclusive';
import { OPT_IN_RULES } from './pete';
import { remark } from './remarks';
import { effectiveOff } from './rules';
import { styleIssues } from './style';

const table = compileInclusive(JSON.parse(readFileSync('public/lexicon/en-inclusive.json', 'utf8')) as InclusiveEntry[])!;
const found = (text: string) => styleIssues(text, [], table).filter((i) => i.rule === 'inclusive').map((i) => [text.slice(i.from, i.to), i.suggestions[0]]);

describe('Sally’s inclusive-language check', () => {
  it('finds words that can hurt, with a gentler one to use', () => {
    expect(found('The ward held an addict and an amputee.')).toEqual([
      ['addict', 'person with a drug addiction'],
      ['amputee', 'person with an amputation'],
    ]);
  });

  it('leaves speech alone: characters say what characters say', () => {
    expect(found('“You’re an addict,” she said. The addict left.')).toEqual([['addict', 'person with a drug addiction']]);
  });

  it('matches a term in capitals only as written, so “add” is never “ADD”', () => {
    expect(found('Add the salt, then add the flour.')).toEqual([]);
    expect(found('He was diagnosed with ADD at six.').map(([w]) => w)).toEqual(['ADD']);
  });

  it('explains itself in the card and in Sally’s voice', () => {
    const [issue] = styleIssues('She was ablebodied.', [], table).filter((i) => i.rule === 'inclusive');
    expect(issue!.why).toMatch(/disabilities/);
    expect(remark(issue!, 'ablebodied')).toMatch(/“ablebodied” can hurt/);
  });

  it('starts off, like the other checks house styles disagree on', () => {
    expect(OPT_IN_RULES).toContain('inclusive');
    expect(effectiveOff([])).toContain('inclusive');
    expect(effectiveOff(['+inclusive'])).not.toContain('inclusive');
  });

  it('does nothing without its list', () => {
    expect(styleIssues('The addict left.').filter((i) => i.rule === 'inclusive')).toEqual([]);
  });
});
