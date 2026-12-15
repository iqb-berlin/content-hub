import { describe, expect, it } from 'vitest';
import type { VariableCodingData } from '@iqbspecs/coding-scheme';
import { CodingSchemeFactory } from '@iqb/responses';
import { compactReviewCoding, reviewCodingText } from './review-coding';

describe('compact review coding', () => {
  it('retains a real zero-point exception next to a mixed coding placeholder', () => {
    const [coding] = reviewCodingText([
      {
        id: 'A',
        sourceType: 'BASE',
        codeModel: 'MANUAL_AND_RULES',
        codes: [
          {
            id: 9,
            label: 'Ausnahme',
            manualInstruction: 'Beispiel ablehnen.',
            ruleSets: [
              { rules: [{ method: 'MATCH', parameters: [''] }] },
              { rules: [{ method: 'MATCH', parameters: ['\r\nBerlin\r\n', 'Bern'] }] },
            ],
          },
          {
            id: 1,
            type: 'FULL_CREDIT',
            score: 1,
            ruleSets: [{ rules: [{ method: 'MATCH_REGEX', parameters: ['^B.+'] }] }],
          },
        ],
      },
    ]);
    const [exception] = compactReviewCoding(coding, false).codes;
    expect(exception.score).toBe(0);
    expect(exception.ruleSetDescriptions).toEqual(["'Berlin' oder 'Bern'"]);
    expect(coding.codes[0].ruleSetDescriptions).toHaveLength(2);
    expect(coding.codes[0].score).toBeUndefined();
  });

  it('does not infer a third score from status codes or manual placeholders', () => {
    const [coding] = reviewCodingText([
      {
        id: 'A',
        sourceType: 'BASE',
        codeModel: 'MANUAL_AND_RULES',
        codes: [
          { id: 2, score: 2, label: 'Beide' },
          { id: 1, score: 1, label: 'Einer' },
          { id: 'INVALID', type: 'RESIDUAL_AUTO' },
          {
            id: 3,
            label: 'Manuell',
            ruleSets: [{ rules: [{ method: 'MATCH', parameters: [''] }] }],
          },
        ],
      },
    ]);
    const compact = compactReviewCoding(coding, false);
    expect(compact.showScores).toBe(false);
    expect(compact.codes.map((code) => code.score)).toEqual([2, 1, undefined, undefined]);
  });

  it('distinguishes an empty pattern from a literal space and keeps the fragment reference', () => {
    const [coding] = reviewCodingText([
      {
        id: 'A',
        sourceType: 'BASE',
        fragmenting: '(.+):(.+)',
        codes: [
          {
            id: 1,
            type: 'FULL_CREDIT',
            score: 1,
            ruleSets: [
              {
                rules: [
                  { method: 'MATCH_REGEX', parameters: [''], fragment: 1 },
                  { method: 'MATCH', parameters: [' ', ''], fragment: 0 },
                ],
              },
            ],
          },
        ],
      },
    ]);
    const [rule] = compactReviewCoding(coding, false).codes[0].ruleSetDescriptions;
    expect(rule).toContain('nicht leere Text in Fragment 2');
    expect(rule).toContain(' ODER ');
    expect(rule).toContain("' ' - F1");
    expect(rule).not.toContain('FALSCHE PARAMETERZAHL');
  });

  it('keeps real fallback rules and removes only empty sets from a manual code', () => {
    const [coding] = reviewCodingText([
      {
        id: 'A',
        sourceType: 'BASE',
        codeModel: 'MANUAL_ONLY',
        codes: [
          {
            id: 1,
            type: 'FULL_CREDIT',
            ruleSets: [
              { rules: [{ method: 'MATCH', parameters: [''] }] },
              { rules: [{ method: 'MATCH', parameters: ['Mo', 'Montag'] }] },
            ],
          },
        ],
      },
    ]);
    const compact = compactReviewCoding(coding, false);
    expect(compact.codes[0].ruleSetDescriptions).toEqual(["'Mo' oder 'Montag'"]);
    expect(coding.codes[0].ruleSetDescriptions).toHaveLength(2);
  });

  it.each([
    ['ANY', 'jeden Listeneintrag', [1, 0, 0]],
    ['ANY_OPEN', 'mindestens einen Listeneintrag', [1, 1, 0]],
    [1, '2. Listeneintrag', [1, 0, 0]],
    ['LENGTH', 'Anzahl der Listeneinträge', [1, 1, 1]],
    ['SUM', 'Summe der Listeneinträge', [0, 0, 0]],
  ] as const)('describes the scope of %s once per rule set', (valueArrayPos, label, expected) => {
    const variable: VariableCodingData = {
      id: 'A',
      sourceType: 'BASE',
      codeModel: 'RULES_ONLY',
      codes: [
        {
          id: 1,
          type: 'FULL_CREDIT',
          score: 1,
          ruleSets: [
            { valueArrayPos, rules: [{ method: 'NUMERIC_MATCH', parameters: ['2', '3'] }] },
          ],
        },
        { id: 0, type: 'RESIDUAL_AUTO', score: 0 },
      ],
    };
    const scores = [
      [2, 3],
      [2, 4],
      [4, 4],
    ].map(
      (value) =>
        CodingSchemeFactory.code([{ id: 'A', value, status: 'VALUE_CHANGED' }], [variable])[0]
          .score,
    );
    expect(scores).toEqual(expected);
    const [coding] = reviewCodingText([variable]);
    const [criteria] = compactReviewCoding(coding, false).codes[0].ruleSetDescriptions;
    expect(criteria.split(label)).toHaveLength(2);
    expect(criteria).toMatch(/'2' oder .*'3'/);
  });

  it.each([
    ['ANY', [1, 0, 1]],
    ['ANY_OPEN', [0, 0, 1]],
  ] as const)('explains how %s combines conditions on one member', (valueArrayPos, expected) => {
    const variable: VariableCodingData = {
      id: 'A',
      sourceType: 'BASE',
      codes: [
        {
          id: 1,
          type: 'FULL_CREDIT',
          score: 1,
          ruleSets: [
            {
              valueArrayPos,
              ruleOperatorAnd: false,
              rules: [
                { method: 'NUMERIC_MIN', parameters: ['2'] },
                { method: 'NUMERIC_MAX', parameters: ['4'] },
              ],
            },
          ],
        },
        { id: 0, type: 'RESIDUAL_AUTO', score: 0 },
      ],
    };
    expect(
      [[1], [1, 5], [2, 3]].map(
        (value) =>
          CodingSchemeFactory.code([{ id: 'A', value, status: 'VALUE_CHANGED' }], [variable])[0]
            .score,
      ),
    ).toEqual(expected);
    const [coding] = reviewCodingText([variable]);
    const [criteria] = compactReviewCoding(coding, false).codes[0].ruleSetDescriptions;
    expect(criteria).toContain(' UND ');
    expect(criteria.includes(' ODER ')).toBe(valueArrayPos === 'ANY');
  });

  it('keeps a formula-only instruction searchable and preserves a literal comparison', () => {
    const [coding] = reviewCodingText([
      {
        id: 'A',
        sourceType: 'BASE',
        manualInstruction: '<span class="iqb-math-formula" data-latex="x &lt; 2"></span>',
        codes: [{ id: 0, manualInstruction: '<p><a>\u200b</a></p>' }],
      },
    ]);
    expect(coding.instructionSearchText).toBe('x < 2');
    expect(coding.manualInstructionText).toContain('>x &lt; 2</span>');
    expect(coding.codes[0].hasManualInstruction).toBe(false);
  });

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

  it.each([
    ['H2O', false],
    ['H<sup>2</sup>O', false],
    ['HO<sub>2</sub>', false],
    ['<b>H<sub>2</sub>O</b>', true],
  ] as const)(
    'compares the markup and position of subscripts with %s',
    (instruction, duplicate) => {
      const general = '<p>H<sub>2</sub>O</p>';
      const [coding] = reviewCodingText([
        {
          id: 'A',
          sourceType: 'BASE',
          manualInstruction: general,
          codes: [{ id: 1, manualInstruction: instruction }],
        },
      ]);
      const compact = compactReviewCoding(coding, false);
      expect(compact.manualInstructionText).toBe(duplicate ? undefined : general);
      expect(compact.codes[0].manualInstructionText).toBe(instruction);
    },
  );

  it.each([
    ['<ol><li><b>Berlin</b></li></ol>', true],
    ['<ol start="2"><li>Berlin</li></ol>', false],
    ['<ol><li value="2">Berlin</li></ol>', false],
    ['<ul><li>Berlin</li></ul>', false],
  ] as const)('compares list numbering independently of text formatting in %s', (html, same) => {
    const general = '<ol><li>Berlin</li></ol>';
    const [coding] = reviewCodingText([
      {
        id: 'A',
        sourceType: 'BASE',
        manualInstruction: general,
        codes: [{ id: 1, manualInstruction: html }],
      },
    ]);
    const compact = compactReviewCoding(coding, false);
    expect(compact.manualInstructionText).toBe(same ? undefined : general);
    expect(compact.codes[0].manualInstructionText).toBe(html);
  });

  it('keeps a nonzero exclusion with its own note before a broader matching rule', () => {
    const [coding] = reviewCodingText([
      {
        id: 'A',
        sourceType: 'BASE',
        codeModel: 'MANUAL_AND_RULES',
        codes: [
          {
            id: 9,
            type: 'NO_CREDIT',
            score: 0,
            manualInstruction: 'Beispiel aus der Aufgabe ablehnen.',
            ruleSets: [{ rules: [{ method: 'MATCH', parameters: ['Berlin'] }] }],
          },
          {
            id: 1,
            type: 'FULL_CREDIT',
            score: 1,
            ruleSets: [{ rules: [{ method: 'MATCH_REGEX', parameters: ['^B.+'] }] }],
          },
          { id: 0, type: 'RESIDUAL_AUTO', score: 0 },
        ],
      },
    ]);
    const compact = compactReviewCoding(coding, false);
    expect(compact.codes.map((code) => code.id)).toEqual(['9', '1', '0']);
    expect(compact.codes[0].manualInstructionText).toBe('Beispiel aus der Aufgabe ablehnen.');
    expect(compact.codes[0].ruleSetDescriptions[0]).toContain('Berlin');
    expect(compact.codes[1].ruleSetDescriptions[0]).toContain('^B.+');
    expect(compact.codes[2].ruleSetDescriptions).toEqual([]);
  });

  it('keeps labels alongside a general instruction even without an explicit code model', () => {
    const [coding] = reviewCodingText([
      {
        id: 'A',
        sourceType: 'BASE',
        manualInstruction: 'Beide Aspekte erforderlich.',
        codes: [
          { id: 1, type: 'FULL_CREDIT' },
          { id: 0, type: 'NO_CREDIT' },
        ],
      },
    ]);
    expect(compactReviewCoding(coding, false).codes.map((code) => code.label)).toEqual([
      'richtig',
      'falsch',
    ]);
  });

  it('keeps label-only manual criteria in mixed coding alongside a player solution', () => {
    const [coding] = reviewCodingText([
      {
        id: 'A',
        sourceType: 'BASE',
        codeModel: 'MANUAL_AND_RULES',
        codes: [
          { id: 1, type: 'FULL_CREDIT', ruleSets: [{ rules: [{ method: 'IS_TRUE' }] }] },
          { id: 0, type: 'NO_CREDIT', label: 'Begründung fehlt' },
        ],
      },
    ]);
    const compact = compactReviewCoding(coding, true);
    expect(compact.showSolution).toBe(true);
    expect(compact.codes.map((code) => code.label)).toEqual(['richtig', 'falsch']);
    expect(compact.codes[1].description).toBe('Begründung fehlt');
  });

  it('respects an explicit rules-only model even when code 0 has a manual note', () => {
    const [coding] = reviewCodingText([
      {
        id: 'A',
        sourceType: 'BASE',
        codeModel: 'RULES_ONLY',
        codes: [
          { id: 1, type: 'FULL_CREDIT' },
          { id: 0, type: 'NO_CREDIT', manualInstruction: 'Begründung fehlt.' },
        ],
      },
    ]);
    expect(compactReviewCoding(coding, false).codes.map((code) => code.id)).toEqual(['0']);
  });

  it.each([
    ['another code', undefined, '<b>Einheit prüfen.</b>'],
    ['the variable', '<b>Einheit prüfen.</b>', 'Nur die Zahl stimmt.'],
  ] as const)(
    'keeps the rules of the first code when it shares a note with %s',
    (_, general, partial) => {
      const [coding] = reviewCodingText([
        {
          id: 'A',
          sourceType: 'BASE',
          codeModel: 'MANUAL_AND_RULES',
          manualInstruction: general,
          codes: [
            {
              id: 2,
              type: 'FULL_CREDIT',
              score: 2,
              manualInstruction: '<p>Einheit prüfen.</p>',
              ruleSets: [{ rules: [{ method: 'MATCH', parameters: ['5 cm'] }] }],
            },
            {
              id: 1,
              type: 'PARTIAL_CREDIT',
              score: 1,
              manualInstruction: partial,
              ruleSets: [{ rules: [{ method: 'MATCH', parameters: ['5'] }] }],
            },
            { id: 0, type: 'RESIDUAL_AUTO', score: 0 },
          ],
        },
      ]);
      const compact = compactReviewCoding(coding, true);
      expect(compact.codes[0].ruleSetDescriptions[0]).toContain('5 cm');
      if (general) {
        expect(compact.codes[1].manualInstructionText).toBe(partial);
        expect(compact.codes[1].ruleSetDescriptions).toEqual([]);
      } else {
        expect(compact.codes[1].instructionReference).toBe('Siehe Anweisung zu Code 2.');
        expect(compact.codes[1].ruleSetDescriptions[0]).toContain('5');
      }
      expect(coding.codes[1].ruleSetDescriptions[0]).toContain('5');
    },
  );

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
      manualInstruction: '<p> &nbsp;<br><sup> </sup></p>',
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
