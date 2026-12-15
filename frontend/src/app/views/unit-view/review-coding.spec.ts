import { describe, expect, it } from 'vitest';
import type { VariableCodingData } from '@iqbspecs/coding-scheme';
import { CodingSchemeFactory } from '@iqb/responses';
import { compactReviewCoding, reviewCodingText } from './review-coding';

describe('compact review coding', () => {
  it('keeps duplicate instructions with the code and preserves supplementary text and rich content', () => {
    const [coding] = reviewCodingText([
      {
        id: 'A',
        sourceType: 'BASE',
        codeModel: 'MANUAL_ONLY',
        manualInstruction: '<p>Beispiel&nbsp; nennen.</p>',
        codes: [
          { id: 1, type: 'FULL_CREDIT', manualInstruction: '<b>Beispiel nennen.</b>' },
          { id: 0, type: 'NO_CREDIT', manualInstruction: '<p>Ohne Beispiel.</p>' },
        ],
      },
    ]);
    const compact = compactReviewCoding(coding, false);
    expect(compact.manualInstructionText).toBeUndefined();
    expect(compact.codes.map((code) => code.manualInstructionText)).toEqual([
      '<b>Beispiel nennen.</b>',
      '<p>Ohne Beispiel.</p>',
    ]);
    expect(compact.showScores).toBe(false);
    expect(coding.manualInstructionText).toContain('&nbsp;');
    const [illustrated] = reviewCodingText([
      {
        id: 'B',
        sourceType: 'BASE',
        manualInstruction: '<img src="a.png">',
        codes: [{ id: 1, manualInstruction: '<img src="b.png">' }],
      },
    ]);
    expect(compactReviewCoding(illustrated, false).manualInstructionText).toContain('a.png');
  });

  it('shows all partial-credit criteria even if the player can display the full answer', () => {
    const [coding] = reviewCodingText([
      {
        id: 'A',
        sourceType: 'BASE',
        codeModel: 'MANUAL_AND_RULES',
        manualInstruction: 'Beide Aspekte prüfen.',
        codes: [
          {
            id: 2,
            type: 'FULL_CREDIT',
            score: 2,
            ruleSets: [{ rules: [{ method: 'MATCH', parameters: ['beide'] }] }],
          },
          {
            id: 1,
            type: 'PARTIAL_CREDIT',
            score: 1,
            manualInstruction: 'Ein Aspekt.',
            ruleSets: [{ rules: [{ method: 'MATCH', parameters: ['einer'] }] }],
          },
          { id: 0, type: 'RESIDUAL_AUTO', score: 0 },
        ],
      },
    ]);
    const compact = compactReviewCoding(coding, true);
    expect(compact.showScores).toBe(true);
    expect(compact.manualInstructionText).toBe('Beide Aspekte prüfen.');
    expect(compact.codes.map((code) => code.score)).toEqual([2, 1, 0]);
    expect(compact.codes[0].ruleSetDescriptions[0]).toContain('beide');
    expect(compact.codes[1].manualInstructionText).toBe('Ein Aspekt.');
    expect(compact.codes[1].ruleSetDescriptions).toEqual([]);
    expect(compact.codes[2].ruleSetDescriptions).toEqual(['Alle anderen Antworten.']);
  });

  it.each([
    ['MATCH', ['Mo', 'Montag\nmontags']],
    ['MATCH_REGEX', ['^Mo$', '^Montag$']],
    ['NUMERIC_MATCH', ['10', '11\n12']],
  ] as const)('keeps all %s alternatives and their logical grouping', (method, parameters) => {
    const variable: VariableCodingData = {
      id: 'A',
      sourceType: 'BASE',
      codeModel: 'RULES_ONLY',
      manualInstruction: '<p> &nbsp;<br></p>',
      codes: [
        {
          id: 1,
          type: 'FULL_CREDIT',
          score: 1,
          ruleSetOperatorAnd: true,
          ruleSets: [
            {
              ruleOperatorAnd: true,
              rules: [
                { method, parameters: [...parameters] },
                { method: 'MATCH_REGEX', parameters: ['.+'] },
              ],
            },
            { rules: [{ method: 'MATCH_REGEX', parameters: ['.*'] }] },
          ],
        },
        {
          id: 0,
          type: 'RESIDUAL_AUTO',
          score: 0,
          manualInstruction: 'Weitere Antworten ablehnen.',
        },
      ],
    };
    const original = structuredClone(variable);
    const [coding] = reviewCodingText([variable]);
    const compact = compactReviewCoding(coding, false);
    expect(compact.codes[0].ruleSetOperatorAnd).toBe(true);
    const rules = compact.codes[0].ruleSetDescriptions;
    expect(rules).toHaveLength(2);
    expect(rules[0]).toContain(' oder ');
    expect(rules[0]).toContain(' UND ');
    for (const value of parameters.flatMap((p) => p.split('\n'))) {
      expect(rules[0]).toContain(value);
      if (method === 'MATCH') {
        expect(
          CodingSchemeFactory.code([{ id: 'A', value, status: 'VALUE_CHANGED' }], [variable])[0]
            .score,
        ).toBe(1);
      }
    }
    expect(variable).toEqual(original);
  });
});
