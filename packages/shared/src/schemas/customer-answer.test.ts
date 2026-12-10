import { describe, expect, it } from 'vitest';
import { respondToQuotationSchema } from './quotation.js';

/**
 * **Who agreed to it, and what they were.**
 *
 * A quotation accepted over a link is the only record of the agreement, and
 * the office reads it months later when a customer disputes a rate. "A S Agro
 * accepted" is not enough to settle that; "Sunil Kale, Purchase Manager, on 24
 * November" is. So the name and the designation are both required, and this is
 * the only place that makes them so — the form marks the boxes, this refuses
 * the request.
 */

const GOOD = {
  decision: 'ACCEPTED' as const,
  personName: 'Sunil Kale',
  personRole: 'Purchase Manager',
  note: '',
};

function reasonFor(input: Record<string, unknown>, field: string): string | undefined {
  const result = respondToQuotationSchema.safeParse(input);
  if (result.success) return undefined;
  return result.error.issues.find((issue) => issue.path[0] === field)?.message;
}

describe('a customer’s answer', () => {
  it('takes a name and a designation', () => {
    const parsed = respondToQuotationSchema.parse(GOOD);

    expect(parsed.personName).toBe('Sunil Kale');
    expect(parsed.personRole).toBe('Purchase Manager');
  });

  it('refuses an answer with no designation', () => {
    expect(reasonFor({ ...GOOD, personRole: '' }, 'personRole')).toBe(
      'Please give your designation',
    );
    expect(reasonFor({ ...GOOD, personRole: '   ' }, 'personRole')).toBe(
      'Please give your designation',
    );
    /* Not even one letter: a `.` in the box is not a designation. */
    expect(reasonFor({ ...GOOD, personRole: 'x' }, 'personRole')).toBe(
      'Please give your designation',
    );
  });

  /* 'MD', 'GM' and 'VP' are what people actually type, and all three are two
     letters. The minimum has to let them through. */
  it('accepts the short titles people really use', () => {
    for (const role of ['MD', 'GM', 'VP']) {
      expect(respondToQuotationSchema.parse({ ...GOOD, personRole: role }).personRole).toBe(role);
    }
  });

  it('still refuses an answer with no name', () => {
    expect(reasonFor({ ...GOOD, personName: '' }, 'personName')).toBe('Please give your name');
  });

  /*
   * A field left out of the request entirely, which is what an older client
   * or a hand-made POST sends. Zod's own words for it are "expected string,
   * received undefined" — a sentence for a developer, shown to a customer.
   */
  it('says the same plain thing when a field is missing rather than empty', () => {
    const { personName: _n, personRole: _r, ...bare } = GOOD;

    expect(reasonFor(bare, 'personName')).toBe('Please give your name');
    expect(reasonFor(bare, 'personRole')).toBe('Please give your designation');
  });

  /* Required on a refusal too: a junior saying no and a director saying no are
     not the same answer, and the office acts differently on each. */
  it('asks the same of someone declining', () => {
    expect(
      reasonFor(
        { decision: 'DECLINED', personName: 'Sunil Kale', personRole: '', note: 'Too dear.' },
        'personRole',
      ),
    ).toBe('Please give your designation');
  });

  it('keeps asking a declining customer why', () => {
    expect(reasonFor({ ...GOOD, decision: 'DECLINED', note: '' }, 'note')).toContain('why');
  });

  it('trims what was typed rather than storing the spaces', () => {
    const parsed = respondToQuotationSchema.parse({
      ...GOOD,
      personName: '  Sunil Kale  ',
      personRole: '  Purchase Manager  ',
    });

    expect(parsed.personName).toBe('Sunil Kale');
    expect(parsed.personRole).toBe('Purchase Manager');
  });
});
