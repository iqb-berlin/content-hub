import { describe, expect, it } from 'vitest';
import type { PlayerDropList } from '../../core/services/voud-drop-lists';
import { VoudService } from '../../core/services/voud.service';
import {
  CodingVariableLike,
  mergePlayerSolutionIntoDataParts,
} from '../item-explorer/item-explorer-solution-prefill';
import { deriveReviewSolution } from './review-solution';

const textVariable = (id: string, answer: string): CodingVariableLike => ({
  id: `internal-${id}`,
  alias: id,
  sourceType: 'BASE',
  codes: [
    {
      id: 1,
      type: 'FULL_CREDIT',
      score: 1,
      ruleSets: [{ rules: [{ method: 'MATCH', parameters: [answer] }] }],
    },
    { id: 0, type: 'RESIDUAL_AUTO', score: 0, ruleSets: [] },
  ],
});

const resolve = (variable: CodingVariableLike) => ({
  responseId: String(variable.alias),
  identifiers: [String(variable.alias)],
  elementType: 'text-field',
});

describe('deriveReviewSolution', () => {
  it('combines multiple independently validated answers', () => {
    const variables = [textVariable('A1', 'eins'), textVariable('A2', 'zwei')];
    const result = deriveReviewSolution(variables, variables, resolve);
    expect(result.prefill.status).toBe('available');
    expect(result.prefill.responses.map(({ id, value }) => [id, value])).toEqual([
      ['A1', 'eins'],
      ['A2', 'zwei'],
    ]);
    expect(result.unavailableVariables).toEqual([]);
  });

  it.each([
    { visibilityRules: [{ id: 'gate', operator: '=', value: 'open' }] },
    { visibilityDelay: 500 },
    { activeAfterID: 'intro' },
  ])('keeps the validated prefill but not the sole solution reference under %j', (condition) => {
    const variables = [textVariable('A', 'eins'), textVariable('B', 'zwei')];
    const field = (alias: string) => ({ id: 'internal-' + alias, alias, type: 'text-field' });
    const definition = JSON.stringify({
      pages: [
        {
          sections: [
            { elements: [field('A')], visibilityRules: [] },
            { ...condition, elements: [{ type: 'cloze', children: [field('B')] }] },
          ],
        },
      ],
    });
    const voud = new VoudService();
    const solution = deriveReviewSolution(variables, variables, (variable) =>
      voud.resolvePlayerResponseTarget(definition, String(variable.alias)),
    );
    expect(solution.prefill.responses.map((response) => response.id)).toEqual(['A', 'B']);
    expect(solution.availableVariableIds).toEqual(new Set(['A']));
  });

  it('explicitly marks partial solutions for open, manually coded formats', () => {
    const variables = [
      textVariable('A1', 'eins'),
      { id: 'essay', sourceType: 'BASE', codeModel: 'MANUAL_ONLY', codes: [] },
    ];
    const result = deriveReviewSolution(variables, variables, resolve);
    expect(result.prefill.status).toBe('available');
    expect(result.prefill.message).toContain('1 von 2');
    expect(result.availableVariableIds).toEqual(new Set(['A1']));
    expect(result.unavailableVariables).toEqual(['essay']);
    expect(result.prefill.responses).toHaveLength(1);
  });

  it('directs reviewers to the instructions when no player solution exists', () => {
    const variables = [{ id: 'essay', sourceType: 'BASE', codeModel: 'MANUAL_ONLY' }];
    expect(deriveReviewSolution(variables, variables, resolve).prefill).toMatchObject({
      status: 'unavailable',
      responses: [],
      message: expect.stringContaining('Kodieranweisungen'),
    });
  });

  it('does not use variables outside the review selection', () => {
    const variables = [textVariable('A1', 'eins'), textVariable('audio', '2')];
    const result = deriveReviewSolution(variables, [variables[0]], resolve);
    expect(result.prefill.responses).toHaveLength(1);
    expect(result.availableVariableIds).toEqual(new Set(['A1']));
  });

  it('rejects incompatible answers mapped to one player target', () => {
    const variables = [textVariable('A1', 'eins'), textVariable('A2', 'zwei')];
    const result = deriveReviewSolution(variables, variables, (variable) => ({
      ...resolve(variable),
      responseId: 'same-target',
    }));
    expect(result.prefill.status).toBe('unavailable');
    expect(result.prefill.message).toContain('widersprechen');
  });

  it('rejects answers whose player mapping fails combined validation', () => {
    const variables = [textVariable('A1', 'eins')];
    const result = deriveReviewSolution(variables, variables, (variable) => ({
      ...resolve(variable),
      responseId: 'unknown-target',
    }));
    expect(result.prefill.status).toBe('unavailable');
    expect(result.prefill.message).toContain('gemeinsam');
    expect(result.availableVariableIds.size).toBe(0);
  });

  const dragLists = (copyOnDrop = false): PlayerDropList[] => [
    {
      id: 'pool',
      responseId: 'POOL',
      connectedTo: ['a', 'b'],
      onlyOneItem: false,
      copyOnDrop,
      items: [
        { value: 'X', label: 'First object' },
        { value: 'Y', label: 'Second object' },
        { value: 'Z', label: 'Unused object' },
      ],
    },
    ...['a', 'b'].map((id) => ({
      id,
      responseId: id.toUpperCase(),
      connectedTo: ['pool'],
      onlyOneItem: true,
      copyOnDrop: false,
      items: [],
    })),
  ];
  const dragResolver = (lists: PlayerDropList[]) => (variable: CodingVariableLike) => ({
    ...resolve(variable),
    elementType: 'drop-list',
    valueOptions: lists[0].items,
    dropLists: lists,
  });

  it('retains the full drag group and removes a moved object from its palette', () => {
    const variables = [textVariable('A', 'X')];
    const result = deriveReviewSolution(variables, variables, dragResolver(dragLists()));
    expect(result.prefill.status).toBe('available');
    if (result.prefill.status !== 'available') throw new Error(result.prefill.message);
    expect(result.prefill.dropLists).toEqual(dragLists());
    const parts = mergePlayerSolutionIntoDataParts(
      {},
      result.prefill.responses,
      result.prefill.dropLists,
    );
    expect(JSON.parse(parts['elementCodes'])).toEqual([
      { id: 'POOL', status: 'VALUE_CHANGED', value: ['Y', 'Z'] },
      { id: 'A', status: 'VALUE_CHANGED', value: ['X'] },
      { id: 'B', status: 'VALUE_CHANGED', value: [] },
    ]);
  });

  it('restores a connected read-only example from the definition in the solution preview', () => {
    const lists = dragLists().map(({ responseId, items, ...list }) => ({
      ...list,
      alias: responseId,
      type: 'drop-list',
      isSortList: false,
      value: items.map(({ value }) => ({ alias: value, text: value })),
    }));
    const example = {
      ...lists[1],
      id: 'example',
      alias: 'EXAMPLE',
      connectedTo: lists.map((list) => list.id),
      readOnly: true,
      value: [{ alias: 'DEMO', text: 'Example' }],
    };
    const otherExample = {
      ...example,
      id: 'other-example',
      alias: 'OTHER_EXAMPLE',
      connectedTo: [],
      value: [{ alias: 'OTHER_DEMO', text: 'Other example' }],
    };
    const definition = JSON.stringify({ pages: [{ elements: [...lists, example, otherExample] }] });
    const voud = new VoudService();
    const resolveTarget = (variable: CodingVariableLike) =>
      voud.resolvePlayerResponseTarget(definition, String(variable.alias));
    const variables = [textVariable('A', 'X'), textVariable('B', 'Y')];
    const result = deriveReviewSolution(variables, variables, resolveTarget);

    expect(result.prefill.status).toBe('available');
    if (result.prefill.status !== 'available') throw new Error(result.prefill.message);
    expect(result.unavailableVariables).toEqual([]);
    const savedResponses = JSON.stringify([
      { id: 'EXAMPLE', status: 'VALUE_CHANGED', value: [] },
      { id: 'B', status: 'VALUE_CHANGED', value: ['DEMO'] },
      { id: 'OTHER_EXAMPLE', status: 'VALUE_CHANGED', value: ['OTHER_DEMO'] },
    ]);
    const savedData = { elementCodes: savedResponses };
    const parts = mergePlayerSolutionIntoDataParts(
      savedData,
      result.prefill.responses,
      result.prefill.dropLists,
    );
    expect(JSON.parse(parts['elementCodes'])).toEqual([
      { id: 'OTHER_EXAMPLE', status: 'VALUE_CHANGED', value: ['OTHER_DEMO'] },
      { id: 'POOL', status: 'VALUE_CHANGED', value: ['Z'] },
      { id: 'A', status: 'VALUE_CHANGED', value: ['X'] },
      { id: 'B', status: 'VALUE_CHANGED', value: ['Y'] },
    ]);
    expect(savedData.elementCodes).toBe(savedResponses);
    expect(resolveTarget(variables[0])?.valueOptions?.map(({ value }) => value)).toEqual([
      'X',
      'Y',
      'Z',
    ]);
    expect(voud.resolvePlayerResponseTarget(definition, 'EXAMPLE')?.dropLists).toBeUndefined();
  });

  it.each([false, true])('restores a shared legacy example with copyOnDrop=%s', (copyOnDrop) => {
    const [pool, answer] = dragLists().map(({ items, ...list }) => ({
      ...list,
      type: 'drop-list',
      value: items.map(({ value }) => ({ id: value })),
    }));
    pool.connectedTo = ['a'];
    const example = {
      ...answer,
      id: 'example',
      readOnly: true,
      connectedTo: ['a', 'other-target'],
      copyOnDrop,
      value: [{ id: 'DEMO' }],
    };
    const otherTarget = {
      ...answer,
      id: 'other-target',
      onlyOneItem: false,
      connectedTo: ['example'],
      value: [{ id: 'OTHER' }],
    };
    const definition = JSON.stringify({
      version: '4.3.0',
      pages: [{ elements: [pool, answer, example, otherTarget, { type: 'text', id: 'text' }] }],
    });
    const voud = new VoudService();
    const variables = [{ ...textVariable('a', 'X'), id: 'a' }];
    const { prefill } = deriveReviewSolution(variables, variables, () =>
      voud.resolvePlayerResponseTarget(definition, 'a', true),
    );
    expect(prefill.status).toBe('available');
    if (prefill.status !== 'available') throw new Error(prefill.message);

    const savedResponses = JSON.stringify([
      { id: 'example', status: 'VALUE_CHANGED', value: copyOnDrop ? ['DEMO'] : [] },
      { id: 'other-target', status: 'VALUE_CHANGED', value: ['DEMO', 'OTHER'] },
      { id: 'text', status: 'VALUE_CHANGED', value: ['DEMO'] },
    ]);
    const savedData = { elementCodes: savedResponses };
    const parts = mergePlayerSolutionIntoDataParts(savedData, prefill.responses, prefill.dropLists);
    expect(JSON.parse(parts['elementCodes'])).toEqual([
      {
        id: 'other-target',
        status: 'VALUE_CHANGED',
        value: copyOnDrop ? ['DEMO', 'OTHER'] : ['OTHER'],
      },
      { id: 'text', status: 'VALUE_CHANGED', value: ['DEMO'] },
      { id: 'pool', status: 'VALUE_CHANGED', value: ['Y', 'Z'] },
      { id: 'a', status: 'VALUE_CHANGED', value: ['X'] },
    ]);
    expect(savedData.elementCodes).toBe(savedResponses);
  });

  it.each([false, true])(
    'returns displaced objects to their external palette with copyOnDrop=%s',
    (copyOnDrop) => {
      const list = (id: string, items: string[], connectedTo: string[]) => ({
        type: 'drop-list',
        id,
        value: items.map((item) => ({ id: item })),
        connectedTo,
        onlyOneItem: false,
        copyOnDrop: false,
      });
      const elements = [
        list('pool', ['X'], ['answer']),
        { ...list('answer', [], []), onlyOneItem: true },
        { ...list('example', ['DEMO'], ['answer']), readOnly: true },
        {
          ...list('outside', ['FIRST', 'Y', 'Z', 'LAST', 'ELSEWHERE'], ['example', 'other']),
          copyOnDrop,
        },
        list('other', [], []),
      ];
      const definition = JSON.stringify({ version: '4.3.0', pages: [{ elements }] });
      const target = new VoudService().resolvePlayerResponseTarget(definition, 'answer', true);
      const response = (id: string, value: string[]) => ({
        id,
        status: 'VALUE_CHANGED' as const,
        value,
      });
      const originalOutside = copyOnDrop
        ? ['FIRST', 'Y', 'Z', 'LAST', 'ELSEWHERE']
        : ['FIRST', 'LAST'];
      const saved = JSON.stringify([
        response('example', ['DEMO', 'Z', 'Y']),
        response('outside', originalOutside),
        response('other', ['ELSEWHERE']),
      ]);
      const data = { elementCodes: saved };
      const solution = [response('answer', ['X'])];
      const preview = mergePlayerSolutionIntoDataParts(data, solution, target?.dropLists);

      expect(JSON.parse(preview['elementCodes'])).toEqual([
        response('outside', copyOnDrop ? originalOutside : ['FIRST', 'Y', 'Z', 'LAST']),
        response('other', ['ELSEWHERE']),
        response('pool', []),
        ...solution,
      ]);
      expect(mergePlayerSolutionIntoDataParts(preview, solution, target?.dropLists)).toEqual(
        preview,
      );
      expect(data.elementCodes).toBe(saved);
    },
  );

  it('returns the occupant of a displaced single-item origin to its own palette', () => {
    const lists = dragLists();
    lists[0].readOnlyExamples = [
      { responseId: 'EXAMPLE', movableItemIds: ['DEMO'], onlyOneItem: false },
    ];
    lists[0].otherDropLists = [
      { responseId: 'SLOT', movableItemIds: ['YELLOW'], onlyOneItem: true },
      { responseId: 'PALETTE', movableItemIds: ['BLUE'], onlyOneItem: false },
    ];
    const response = (id: string, value: string[]) => ({
      id,
      status: 'VALUE_CHANGED' as const,
      value,
    });
    const saved = {
      elementCodes: JSON.stringify([
        response('EXAMPLE', ['DEMO', 'YELLOW']),
        response('SLOT', ['BLUE']),
        response('PALETTE', []),
      ]),
    };
    const preview = mergePlayerSolutionIntoDataParts(saved, [response('A', ['X'])], lists);
    // EXAMPLE and SLOT return to their definition. BLUE must remain available in PALETTE.
    expect(JSON.parse(preview['elementCodes'])).toEqual([
      response('PALETTE', ['BLUE']),
      response('POOL', ['Y', 'Z']),
      response('A', ['X']),
      response('B', []),
    ]);
  });

  it.each([false, true])(
    'merges palette objects moved through a shared example with palette copyOnDrop=%s',
    (copyOnDrop) => {
      const lists = dragLists(copyOnDrop);
      lists[0].readOnlyExamples = [
        { responseId: 'EXAMPLE', movableItemIds: ['DEMO'], onlyOneItem: true },
      ];
      lists[0].otherDropLists = [
        { responseId: 'OTHER', movableItemIds: ['untouched'], onlyOneItem: false },
      ];
      const response = (id: string, value: string[]) => ({
        id,
        status: 'VALUE_CHANGED' as const,
        value,
      });
      // X and Y reached OTHER via EXAMPLE. The solution assigns X and returns Y to POOL.
      const originalPool = copyOnDrop ? ['X', 'Y', 'Z'] : ['Z'];
      const saved = JSON.stringify([
        response('POOL', originalPool),
        response('EXAMPLE', ['DEMO']),
        response('OTHER', ['untouched', 'X', 'Y']),
        response('TEXT', ['X', 'Y']),
      ]);
      const dataParts = { elementCodes: saved };
      const merged = mergePlayerSolutionIntoDataParts(dataParts, [response('A', ['X'])], lists);

      expect(JSON.parse(merged['elementCodes'])).toEqual([
        response('OTHER', copyOnDrop ? ['untouched', 'X', 'Y'] : ['untouched']),
        response('TEXT', ['X', 'Y']),
        response('POOL', copyOnDrop ? originalPool : ['Y', 'Z']),
        response('A', ['X']),
        response('B', []),
      ]);
      expect(dataParts.elementCodes).toBe(saved);
    },
  );

  it('deduplicates a shared group while combining independent drag answers', () => {
    const variables = [textVariable('A', 'X'), textVariable('B', 'Y')];
    const result = deriveReviewSolution(variables, variables, dragResolver(dragLists()));
    expect(result.prefill.status).toBe('available');
    if (result.prefill.status !== 'available') throw new Error(result.prefill.message);
    expect(result.prefill.dropLists).toHaveLength(3);
    const responses = JSON.parse(
      mergePlayerSolutionIntoDataParts({}, result.prefill.responses, result.prefill.dropLists)[
        'elementCodes'
      ],
    );
    expect(responses.find((response: { id: string }) => response.id === 'POOL').value).toEqual([
      'Z',
    ]);
  });

  it('rejects independently valid answers that allocate one non-copyable object twice', () => {
    const variables = [textVariable('A', 'X'), textVariable('B', 'X')];
    const result = deriveReviewSolution(variables, variables, dragResolver(dragLists()));
    expect(result.prefill.status).toBe('unavailable');
    expect(result.prefill.responses).toEqual([]);
    expect(result.prefill.message).toContain('Drag-and-drop');
  });

  it('keeps ordinary answers when validating a mixed text and drag solution', () => {
    const variables = [textVariable('A', 'X'), textVariable('TEXT', 'Berlin')];
    const result = deriveReviewSolution(variables, variables, (variable) =>
      variable.alias === 'TEXT' ? resolve(variable) : dragResolver(dragLists())(variable),
    );
    expect(result.prefill.status).toBe('available');
    if (result.prefill.status !== 'available') throw new Error(result.prefill.message);
    const responses = JSON.parse(
      mergePlayerSolutionIntoDataParts({}, result.prefill.responses, result.prefill.dropLists)[
        'elementCodes'
      ],
    );
    expect(responses.find((response: { id: string }) => response.id === 'TEXT').value).toBe(
      'Berlin',
    );
    expect(responses.find((response: { id: string }) => response.id === 'POOL').value).toEqual([
      'Y',
      'Z',
    ]);
  });

  it('rejects different array answers mapped to the same target', () => {
    const variables = [textVariable('A', 'X'), textVariable('B', 'Y')];
    const result = deriveReviewSolution(variables, variables, (variable) => ({
      ...dragResolver(dragLists())(variable),
      responseId: 'A',
    }));
    expect(result.prefill.status).toBe('unavailable');
    expect(result.prefill.message).toContain('widersprechen');
  });

  it('permits explicitly copyable objects in multiple targets and retains their palette', () => {
    const variables = [textVariable('A', 'X'), textVariable('B', 'X')];
    const result = deriveReviewSolution(variables, variables, dragResolver(dragLists(true)));
    expect(result.prefill.status).toBe('available');
    if (result.prefill.status !== 'available') throw new Error(result.prefill.message);
    const responses = JSON.parse(
      mergePlayerSolutionIntoDataParts({}, result.prefill.responses, result.prefill.dropLists)[
        'elementCodes'
      ],
    );
    expect(responses.map((response: { value: string[] }) => response.value)).toEqual([
      ['X', 'Y', 'Z'],
      ['X'],
      ['X'],
    ]);
  });

  it('combines equal array answers from base and aggregate variables without a false conflict', () => {
    const variables: CodingVariableLike[] = [
      textVariable('A', 'X'),
      textVariable('B', 'Y'),
      {
        id: 'sum',
        alias: 'RESULT',
        sourceType: 'SUM_SCORE',
        deriveSources: ['internal-A', 'internal-B'],
        codes: [
          {
            id: 1,
            type: 'FULL_CREDIT',
            score: 2,
            ruleSets: [{ rules: [{ method: 'NUMERIC_MATCH', parameters: ['2'] }] }],
          },
        ],
      },
    ];
    const result = deriveReviewSolution(variables, variables, dragResolver(dragLists()));
    expect(result.prefill.status).toBe('available');
    expect(result.prefill.responses.map(({ id, value }) => [id, value])).toEqual([
      ['A', ['X']],
      ['B', ['Y']],
    ]);
    expect(result.availableVariableIds).toEqual(new Set(['A', 'B', 'RESULT']));
    const resolveDrop = dragResolver(dragLists());
    const gated = deriveReviewSolution(variables, variables, (source) => ({
      ...resolveDrop(source),
      conditional: source.alias === 'B',
    }));
    expect(gated.prefill.responses).toEqual(result.prefill.responses);
    expect(gated.availableVariableIds).toEqual(new Set(['A']));
  });
});
