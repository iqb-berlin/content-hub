import { CodingAsText, CodingSchemeTextFactory, ToTextFactory } from '@iqb/responses';
import type { CodeData, CodeType, VariableCodingData } from '@iqbspecs/coding-scheme';
import DOMPurify from 'dompurify';

interface Instruction {
  manualInstructionText?: string;
  instructionSearchText?: string;
  instructionKey?: string;
}

export type ReviewCodingAsText = Omit<CodingAsText, 'codes'> &
  Instruction & {
    codes: (CodingAsText['codes'][number] &
      Instruction & {
        description?: string;
        type?: CodeType;
        codeModel?: VariableCodingData['codeModel'];
        instructionReference?: string;
      })[];
    showSolution?: boolean;
    showScores?: boolean;
  };

function normalizedText(node: Node): string {
  return node.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

// Compare the structure of lists and formulas independently of text styling.
// Replace inner elements first on a detached fragment to preserve nesting.
function instruction(html?: string): Instruction {
  if (typeof html !== 'string' || !html.trim()) return {};
  const fragment = DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true });
  const richContent = 'img, audio, video, table, a, math, svg';
  if (!fragment.textContent?.trim() && !fragment.querySelector(richContent)) return {};
  fragment.querySelectorAll('br, p, div, li').forEach((el) => el.after(' '));
  // Capture the readable text before replacing list items and formulas with placeholders.
  const instructionSearchText = normalizedText(fragment);
  const elements = Array.from(
    fragment.querySelectorAll(`${richContent}, sup, sub, del, s, ol, ul, li`),
  );
  const markup = elements.reverse().map((el) => {
    el.replaceWith('\uFFFC'); // Unicode object replacement character
    if (el.matches(richContent)) return el.outerHTML;
    const key = [el.localName, normalizedText(el)];
    if (el.localName === 'ol')
      key.push(el.getAttribute('start') ?? '1', el.getAttribute('type') ?? '1');
    if (el.localName === 'li') key.push(el.getAttribute('value') ?? '');
    return key;
  });
  return {
    manualInstructionText: html,
    instructionSearchText,
    instructionKey: JSON.stringify([normalizedText(fragment), ...markup]),
  };
}

function isResidual(type: CodeType | undefined): boolean {
  return type === 'RESIDUAL' || type === 'RESIDUAL_AUTO';
}

function ruleDescriptions(code: CodeData, descriptions: string[]): string[] {
  if (isResidual(code.type)) return ['Alle anderen Antworten.'];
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
    const codeModel =
      variable.codeModel ?? (variable.sourceType === 'MANUAL' ? 'MANUAL_ONLY' : undefined);
    return {
      ...coding,
      ...instruction(variable.manualInstruction),
      codes: coding.codes.map((code, codeIndex) => {
        const raw = variable.codes![codeIndex];
        return {
          ...code,
          ...instruction(raw.manualInstruction),
          type: raw.type,
          codeModel,
          description: raw.label,
          ruleSetDescriptions: ruleDescriptions(raw, code.ruleSetDescriptions ?? []),
        };
      }),
    };
  });
}

// Only an instruction specific to one code can replace that code's rules.
// Shared notes must leave the criteria visible even on the first occurrence.
function groupInstructions(coding: ReviewCodingAsText, codes: ReviewCodingAsText['codes']) {
  const commonKey = codes[0]?.instructionKey;
  if (
    commonKey &&
    codes.length > 1 &&
    (!coding.instructionKey || coding.instructionKey === commonKey) &&
    codes.every((code) => code.instructionKey === commonKey)
  ) {
    return {
      manualInstructionText: coding.manualInstructionText ?? codes[0].manualInstructionText,
      instructionSearchText: coding.instructionSearchText ?? codes[0].instructionSearchText,
      codes: codes.map((code) => ({ ...code, manualInstructionText: undefined })),
    };
  }

  const groups = new Map<string, { firstId: string; shared: boolean }>();
  for (const { instructionKey: key, id } of codes) {
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.shared = true;
    else groups.set(key, { firstId: id, shared: key === coding.instructionKey });
  }

  const grouped = codes.map((code) => {
    const group = code.instructionKey && groups.get(code.instructionKey);
    if (!group) return code;
    // An explicit exclusion may take precedence over a later, broader rule.
    if (!group.shared && code.type !== 'NO_CREDIT') return { ...code, ruleSetDescriptions: [] };
    if (group.firstId === code.id) return code;
    return {
      ...code,
      manualInstructionText: undefined,
      instructionReference: `Siehe Anweisung zu Code ${group.firstId}.`,
    };
  });
  return {
    manualInstructionText:
      coding.instructionKey && groups.has(coding.instructionKey)
        ? undefined
        : coding.manualInstructionText,
    codes: grouped,
  };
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
  const candidates =
    hasSolution && !showScores
      ? coding.codes.filter((code) => code.codeModel !== 'RULES_ONLY' || code.id === '0')
      : coding.codes;
  const hasInstructions =
    !!coding.manualInstructionText || candidates.some((code) => code.manualInstructionText);
  const codes = candidates.flatMap((code) => {
    // With instructions, only the generic "all other answers" fallback is redundant.
    const showRules = showScores || (!hasSolution && (!hasInstructions || !isResidual(code.type)));
    const rules = showRules ? code.ruleSetDescriptions : [];
    const manual = code.codeModel
      ? code.codeModel !== 'RULES_ONLY'
      : hasInstructions || !!code.description;
    const keepLabel = manual && (code.label || code.description);
    if (!showScores && !keepLabel && !code.manualInstructionText && !rules.length) return [];
    return [{ ...code, ruleSetDescriptions: rules }];
  });
  return {
    ...coding,
    ...groupInstructions(coding, codes),
    showScores,
    showSolution: hasSolution,
  };
}
