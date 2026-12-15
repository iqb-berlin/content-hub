import { CodingAsText, CodingSchemeTextFactory, ToTextFactory } from '@iqb/responses';
import type { CodeData, CodeType, RuleSet, VariableCodingData } from '@iqbspecs/coding-scheme';
import DOMPurify from 'dompurify';

interface Instruction {
  hasManualInstruction: boolean;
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
        manualFallbackRules?: string[];
        instructionReference?: string;
      })[];
    showSolution?: boolean;
    showScores?: boolean;
  };

const lineBreak = '\u2028';
const formulaSelector = 'span.iqb-math-formula[data-latex]';

// Ignore outer wrappers and whitespace, but keep boundaries between answers.
function normalizedText(node: Node): string {
  return (node.textContent ?? '')
    .split(lineBreak)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function hasVisibleText(node: Node): boolean {
  return !!node.textContent?.replace(/\p{Default_Ignorable_Code_Point}/gu, '').trim();
}

// Studio can store an inline formula without any rendered child nodes. Angular
// removes data attributes from innerHTML, so supply the formula as text first.
function fillMissingFormulas(fragment: DocumentFragment, html: string): string {
  let changed = false;
  for (const formula of fragment.querySelectorAll(formulaSelector)) {
    const latex = formula.getAttribute('data-latex')?.trim();
    if (!latex || hasVisibleText(formula)) continue;
    formula.textContent = latex;
    changed = true;
  }
  if (!changed) return html;
  const container = document.createElement('div');
  container.append(fragment.cloneNode(true));
  return container.innerHTML;
}

// Compare the structure of lists and formulas independently of text styling.
// Replace inner elements first on a detached fragment to preserve nesting.
function instruction(html?: string): Instruction {
  if (typeof html !== 'string' || !html.trim()) return { hasManualInstruction: false };
  const fragment = DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true });
  const manualInstructionText = fillMissingFormulas(fragment, html);
  const richContent = 'img, audio, video, table, a, math, svg';
  if (!hasVisibleText(fragment) && !fragment.querySelector('img, audio, video, math, svg'))
    return { hasManualInstruction: false };
  fragment.querySelectorAll('br, p, div, li').forEach((el) => {
    el.before(lineBreak);
    el.after(lineBreak);
  });
  // Capture the readable text before replacing list items and formulas with placeholders.
  const instructionSearchText = normalizedText(fragment).replaceAll('\n', ' ');
  const elements = Array.from(
    fragment.querySelectorAll(`${richContent}, sup, sub, del, s, ol, ul, li, ${formulaSelector}`),
  );
  const markup = elements.reverse().map((el) => {
    el.replaceWith('\uFFFC'); // Unicode object replacement character
    if (el.matches(richContent)) return el.outerHTML;
    const key = [el.localName, normalizedText(el)];
    if (el.matches(formulaSelector)) key.push(el.getAttribute('data-latex')?.trim() ?? '');
    if (el.localName === 'ol') {
      key.push(el.getAttribute('start') ?? '1', el.getAttribute('type') ?? '1');
      if (el.hasAttribute('reversed')) key.push('reversed');
    }
    if (el.localName === 'li') key.push(el.getAttribute('value') ?? '');
    return key;
  });
  return {
    hasManualInstruction: true,
    manualInstructionText,
    instructionSearchText,
    instructionKey: JSON.stringify([normalizedText(fragment), ...markup]),
  };
}

function isResidual(type: CodeType | undefined): boolean {
  return type === 'RESIDUAL' || type === 'RESIDUAL_AUTO';
}

function describeConditions(set: RuleSet, conditions: string[]): string {
  const { valueArrayPos, ruleOperatorAnd } = set;
  const joined = conditions.join(ruleOperatorAnd ? ' UND ' : ' ODER ');
  // @iqb/responses 5.2 checks every rule on the same member for ANY_OPEN
  // and on each member for ANY. A single-member ANY uses the regular operator.
  switch (valueArrayPos) {
    case 'ANY':
      if (!ruleOperatorAnd && conditions.length > 1) {
        return `Bei einem Eintrag gilt ${joined}. Bei mehreren gilt für jeden Listeneintrag ${conditions.join(' UND ')}.`;
      }
      return `Für jeden Listeneintrag gilt ${joined}`;
    case 'ANY_OPEN':
      return `Für mindestens einen Listeneintrag gilt ${conditions.join(' UND ')}`;
    case 'SUM':
      return `Für die Summe der Listeneinträge gilt ${joined}`;
    case 'LENGTH':
      return `Für die Anzahl der Listeneinträge gilt ${joined}`;
    default:
      return typeof valueArrayPos === 'number' && valueArrayPos >= 0
        ? `Für den ${valueArrayPos + 1}. Listeneintrag gilt ${joined}`
        : joined;
  }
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
    const hasAlternatives = alternatives.some((values) => values && values.length > 1);
    if (!rules.length || (set.valueArrayPos === undefined && !hasAlternatives)) {
      return descriptions[index];
    }
    const conditions = rules.map((rule, i) => {
      const values = alternatives[i];
      if (rule.method === 'MATCH' && values?.length && rule.fragment === undefined) {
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
            ruleSets: [{ rules: [variant] }],
          }).ruleSetDescriptions[0],
      );
      const text = parts.join(' oder ');
      return parts.length > 1 && rules.length > 1 ? '(' + text + ')' : text;
    });
    return describeConditions(set, conditions);
  });
}

// Studio initializes a manual code with an empty MATCH. Keep genuine rules
// for the fallback without displaying diagnostics about placeholder sets.
function manualFallbackRules(code: CodeData, descriptions: string[]): string[] {
  if (isResidual(code.type)) return descriptions;
  return descriptions.filter((_, index) =>
    code.ruleSets?.[index]?.rules?.some(
      (rule) => rule.method !== 'MATCH' || rule.parameters?.some((value) => value !== ''),
    ),
  );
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
        const descriptions = ruleDescriptions(raw, code.ruleSetDescriptions ?? []);
        return {
          ...code,
          ...instruction(raw.manualInstruction),
          type: raw.type,
          codeModel,
          description: raw.label,
          ruleSetDescriptions: descriptions,
          manualFallbackRules:
            codeModel === 'MANUAL_ONLY' ? manualFallbackRules(raw, descriptions) : undefined,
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
    // A note cannot replace an automatic rule or an explicit exclusion.
    const automatic = code.codeModel === 'RULES_ONLY' && !isResidual(code.type);
    if (!group.shared && !automatic && code.type !== 'NO_CREDIT') {
      return { ...code, ruleSetDescriptions: [] };
    }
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

function effectiveScore(code: ReviewCodingAsText['codes'][number]): number {
  // The scorer awards zero when the automatic residual omits its score.
  return code.type === 'RESIDUAL_AUTO' && code.id !== 'INVALID' ? (code.score ?? 0) : code.score;
}

// Project only after resolving item-specific source instructions and the combined
// player solution. Neither the original scheme nor the full view is modified.
export function compactReviewCoding(
  coding: ReviewCodingAsText,
  hasSolution: boolean,
): ReviewCodingAsText {
  const showScores =
    coding.codes.some((code) => code.type === 'PARTIAL_CREDIT') ||
    new Set(coding.codes.map(effectiveScore).filter(Number.isFinite)).size > 2;
  const candidates =
    hasSolution && !showScores
      ? coding.codes.filter((code) => code.codeModel !== 'RULES_ONLY' || code.id === '0')
      : coding.codes;
  const hasInstructions =
    !!coding.manualInstructionText || candidates.some((code) => code.manualInstructionText);
  const codes = candidates.flatMap((code) => {
    const showRules = showScores || (!hasSolution && (!hasInstructions || !isResidual(code.type)));
    const rules = showRules ? (code.manualFallbackRules ?? code.ruleSetDescriptions) : [];
    const manual = code.codeModel
      ? code.codeModel !== 'RULES_ONLY'
      : hasInstructions || !!code.description;
    const keepLabel = manual && (code.label || code.description);
    if (!showScores && !keepLabel && !code.manualInstructionText && !rules.length) return [];
    return [{ ...code, score: effectiveScore(code), ruleSetDescriptions: rules }];
  });
  return {
    ...coding,
    ...groupInstructions(coding, codes),
    showScores,
    showSolution: hasSolution,
  };
}
