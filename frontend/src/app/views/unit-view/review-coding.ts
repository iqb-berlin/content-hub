import { CodingAsText, CodingSchemeTextFactory, ToTextFactory } from '@iqb/responses';
import type { CodeData, CodeType, VariableCodingData } from '@iqbspecs/coding-scheme';
import DOMPurify from 'dompurify';

interface Instruction {
  manualInstructionText?: string;
  instructionKey?: string;
}

export type ReviewCodingAsText = Omit<CodingAsText, 'codes'> &
  Instruction & {
    codes: (CodingAsText['codes'][number] &
      Instruction & {
        description?: string;
        type?: CodeType;
        rulesOnly?: boolean;
      })[];
    showSolution?: boolean;
    showScores?: boolean;
  };

// Compare rendered text once on import. Do not equate different images, links or tables
// merely because their text is the same. Angular still sanitizes the displayed HTML.
function instruction(html?: string): Instruction {
  if (typeof html !== 'string' || !html.trim()) return {};
  const fragment = DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true });
  const rich = fragment.querySelector('img, audio, video, table, a, math, svg');
  fragment.querySelectorAll('br, p, div, li').forEach((el) => el.after(' '));
  const key = rich ? html.trim() : fragment.textContent?.replace(/\s+/g, ' ').trim();
  return key ? { manualInstructionText: html, instructionKey: key } : {};
}

function ruleDescriptions(code: CodeData, descriptions: string[]): string[] {
  if (code.type === 'RESIDUAL' || code.type === 'RESIDUAL_AUTO') return ['Alle anderen Antworten.'];
  // The text renderer in @iqb/responses 5.2 reads only the first MATCH parameter.
  // The scorer accepts alternatives both as separate parameters and on separate lines.
  return (code.ruleSets ?? []).map((set, index) => {
    const rules = set.rules ?? [];
    const alternatives = rules.map((rule) =>
      ['MATCH', 'MATCH_REGEX', 'NUMERIC_MATCH'].includes(rule.method)
        ? rule.parameters?.flatMap((value) => String(value).split(/\r?\n/))
        : undefined,
    );
    if (!alternatives.some((values) => values && values.length > 1)) return descriptions[index];
    return rules
      .map((rule, i) => {
        const values = alternatives[i];
        if (
          rule.method === 'MATCH' &&
          values?.length &&
          rule.fragment === undefined &&
          set.valueArrayPos === undefined
        ) {
          const answers = values.map((value) => "'" + value + "'").join(' oder ');
          return values.length > 1 && rules.length > 1 ? '(' + answers + ')' : answers;
        }
        const variants = values?.length
          ? values.map((value) => ({ ...rule, parameters: [value] }))
          : [rule];
        const parts = variants.map(
          (variant) =>
            ToTextFactory.codeAsText({
              ...code,
              ruleSets: [{ ...set, rules: [variant] }],
            }).ruleSetDescriptions[0],
        );
        const text = parts.join(' oder ');
        return parts.length > 1 && rules.length > 1 ? '(' + text + ')' : text;
      })
      .join(set.ruleOperatorAnd ? ' UND ' : ' ODER ');
  });
}

export function reviewCodingText(variables: VariableCodingData[]): ReviewCodingAsText[] {
  return CodingSchemeTextFactory.asText(variables).map((coding, index) => {
    const variable = variables[index];
    return {
      ...coding,
      ...instruction(variable.manualInstruction),
      codes: coding.codes.map((code, codeIndex) => {
        const raw = variable.codes![codeIndex];
        return {
          ...code,
          ...instruction(raw.manualInstruction),
          type: raw.type,
          rulesOnly: variable.codeModel === 'RULES_ONLY',
          description: raw.label,
          ruleSetDescriptions: ruleDescriptions(raw, code.ruleSetDescriptions ?? []),
        };
      }),
    };
  });
}

// Project only after resolving item-specific source instructions and the combined
// player solution. Neither the original scheme nor the full view is modified.
export function compactReviewCoding(
  coding: ReviewCodingAsText,
  hasSolution: boolean,
): ReviewCodingAsText {
  const showScores =
    coding.codes.some((code) => code.type === 'PARTIAL_CREDIT') ||
    new Set(coding.codes.map((code) => code.score).filter(Number.isFinite)).size > 2;
  // A note for code 0 alone does not explain which answers are correct.
  const needRules =
    !hasSolution &&
    !coding.manualInstructionText &&
    !coding.codes.some((code) => code.id !== '0' && code.manualInstructionText);
  const codes = coding.codes.flatMap((code) => {
    if (hasSolution && code.rulesOnly && !showScores && code.id !== '0') return [];
    const rules =
      !code.manualInstructionText && (showScores || needRules) ? code.ruleSetDescriptions : [];
    if (!showScores && !code.manualInstructionText && !rules.length) return [];
    return [{ ...code, ruleSetDescriptions: rules }];
  });
  const duplicate =
    coding.instructionKey && codes.some((code) => code.instructionKey === coding.instructionKey);
  return {
    ...coding,
    manualInstructionText: duplicate ? undefined : coding.manualInstructionText,
    showScores,
    showSolution: hasSolution,
    codes,
  };
}
