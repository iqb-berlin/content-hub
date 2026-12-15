import { CodingAsText, CodingSchemeTextFactory, ToTextFactory } from '@iqb/responses';
import type {
  CodeData,
  CodeType,
  CodingRule,
  RuleSet,
  VariableCodingData,
} from '@iqbspecs/coding-scheme';
import DOMPurify from 'dompurify';
import { invalidNumericMatch, invalidNumericValue, ruleValues } from './review-rule-values';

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
        compactRules: string[];
        hasRuleWarning?: boolean;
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

// Studio may include cached KaTeX MathML. Angular would flatten the numerator,
// denominator and annotation into one string. Use the same source for display,
// search and comparison regardless of whether that cache is present.
function normalizeFormulas(fragment: DocumentFragment, html: string): string {
  let changed = false;
  for (const formula of fragment.querySelectorAll(formulaSelector)) {
    const latex = formula.getAttribute('data-latex')?.trim();
    if (!latex || (hasVisibleText(formula) && !formula.querySelector('math, .katex'))) continue;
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
  const manualInstructionText = normalizeFormulas(fragment, html);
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

function describeConditions(set: RuleSet, conditions: string[], sorted: boolean): string {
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
    default: {
      if (typeof valueArrayPos !== 'number' || valueArrayPos < 0) return joined;
      // If the position is absent, responses 5.2 evaluates each rule against
      // the entire array. Different rules may match different entries.
      const position = `${valueArrayPos + 1}. Listeneintrag${sorted ? ' nach dem Sortieren' : ''}`;
      const description = `Für den ${position} gilt ${joined}`;
      if (valueArrayPos === 0) return description;
      return conditions.length === 1
        ? `${description}. Fehlt diese Position, genügt ein Treffer an beliebiger Stelle.`
        : `${description}. Fehlt diese Position, können verschiedene Einträge die einzelnen Bedingungen erfüllen.`;
    }
  }
}

// The text renderer in @iqb/responses 5.2 reads only the first MATCH parameter.
// The scorer accepts alternatives both as separate parameters and on separate lines.
function alternatives(rule: CodingRule): string[] | undefined {
  if (!['MATCH', 'MATCH_REGEX', 'NUMERIC_MATCH'].includes(rule.method)) return undefined;
  return ruleValues(rule.parameters);
}

function describeRule(code: CodeData, rule: CodingRule, values: string[] | undefined): string {
  const format = (variant: CodingRule) =>
    ToTextFactory.codeAsText({ ...code, ruleSets: [{ rules: [variant] }] }).ruleSetDescriptions[0];
  if (!values?.length && rule.method === 'NUMERIC_MATCH')
    return 'Ungültige Zahlenalternative (Angabe fehlt)';
  if (!values?.length && rule.method !== 'MATCH') return format(rule);

  // An empty MATCH is a Studio placeholder. An empty regular expression,
  // however, matches every non-empty input. Preserve literal spaces in both.
  const parts: string[] = [];
  for (const value of values ?? []) {
    if (rule.method === 'MATCH' && value === '') continue;
    if (rule.method === 'NUMERIC_MATCH' && invalidNumericValue(value)) {
      parts.push(
        value === ''
          ? 'Ungültige Zahlenalternative (leere Zeile wird als 0 gewertet)'
          : `Ungültige Zahlenalternative „${value}“`,
      );
    } else if (rule.method === 'MATCH_REGEX' && value === '') {
      const fragment =
        typeof rule.fragment === 'number' && rule.fragment >= 0
          ? ` in Fragment ${rule.fragment + 1}`
          : '';
      parts.push(`Jeder nicht leere Text${fragment} passt (leerer regulärer Ausdruck)`);
    } else if (rule.method === 'MATCH' && rule.fragment === undefined) {
      parts.push("'" + value + "'");
    } else {
      parts.push(format({ ...rule, parameters: [value] }));
    }
  }
  return parts.join(' oder ');
}

function ruleDescriptions(code: CodeData, original: string[], sorted: boolean) {
  if (isResidual(code.type)) {
    const rules = ['Alle anderen Antworten.'];
    return { ruleSetDescriptions: rules, compactRules: rules };
  }

  const sets = code.ruleSets ?? [];
  let hasRuleWarning = false;
  const emptyRequirement = () => {
    hasRuleWarning = true;
    return 'Eine Pflichtbedingung ist leer. Die übrigen Bedingungen allein reichen nicht aus.';
  };
  const descriptions = sets.map((set, index) => {
    const rules = set.rules ?? [];
    const requiredSet = code.ruleSetOperatorAnd && sets.length > 1;
    if (!rules.length) return requiredSet ? emptyRequirement() : undefined;
    const values = rules.map(alternatives);
    const invalidNumber = rules.some(invalidNumericMatch);
    if (invalidNumber) hasRuleWarning = true;
    const needsExpansion =
      invalidNumber || values.some((items) => items && (items.length !== 1 || items[0] === ''));
    if (set.valueArrayPos === undefined && !needsExpansion) return original[index];
    const conditions = rules
      .map((rule, i) => {
        const text = describeRule(code, rule, values[i]);
        return (values[i]?.length ?? 0) > 1 && rules.length > 1 && text ? '(' + text + ')' : text;
      })
      .filter(Boolean);
    const requiredRules = set.ruleOperatorAnd || set.valueArrayPos === 'ANY_OPEN';
    if (!conditions.length) {
      return requiredSet || (requiredRules && rules.length > 1) ? emptyRequirement() : undefined;
    }
    const description = describeConditions(set, conditions, sorted);
    if (conditions.length < rules.length) {
      if (requiredRules) return `${emptyRequirement()} Weitere Bedingungen: ${description}`;
      if (set.valueArrayPos === 'ANY') {
        hasRuleWarning = true;
        return `Bei einem Eintrag gilt ${conditions.join(' ODER ')}. Bei mehreren Einträgen ist eine Pflichtbedingung leer. Die übrigen Bedingungen allein reichen nicht aus.`;
      }
    }
    return description;
  });
  // Keep the original diagnostics for placeholder sets in the full view only.
  return {
    hasRuleWarning,
    ruleSetDescriptions: descriptions.map((text, index) => text ?? original[index]),
    compactRules: descriptions.filter((text) => text !== undefined),
  };
}

export function reviewCodingText(variables: VariableCodingData[]): ReviewCodingAsText[] {
  return CodingSchemeTextFactory.asText(variables).map((coding, index) => {
    const variable = variables[index];
    const sorted = variable.processing?.includes('SORT_ARRAY') === true;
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
          ...ruleDescriptions(raw, code.ruleSetDescriptions ?? [], sorted),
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
    const exclusion = code.type === 'NO_CREDIT' || (!isResidual(code.type) && code.score === 0);
    if (!group.shared && !automatic && !exclusion && !code.hasRuleWarning) {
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
  // A matched code and the automatic residual both default to zero. Do not
  // invent scores for status codes or manual instructions without rules.
  if (
    code.id === 'INVALID' ||
    code.id === 'INTENDED_INCOMPLETE' ||
    code.type === 'INTENDED_INCOMPLETE'
  )
    return code.score;
  const scored =
    code.type === 'RESIDUAL_AUTO' || (!isResidual(code.type) && code.compactRules.length > 0);
  return scored ? (code.score ?? 0) : code.score;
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
      ? coding.codes.filter(
          (code) => code.codeModel !== 'RULES_ONLY' || code.id === '0' || code.hasRuleWarning,
        )
      : coding.codes;
  const hasInstructions =
    !!coding.manualInstructionText || candidates.some((code) => code.manualInstructionText);
  const codes = candidates.flatMap((code) => {
    const showRules =
      showScores ||
      code.hasRuleWarning ||
      (!hasSolution && (!hasInstructions || !isResidual(code.type)));
    const rules = showRules ? code.compactRules : [];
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
