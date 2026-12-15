import { CodingFactory } from '@iqb/responses';
import type {
  CodingRuleLike,
  CodingVariableLike,
} from '../item-explorer/item-explorer-solution-analysis';

// Keep empty lines until the rule method is known. MATCH, MATCH_REGEX and
// NUMERIC_MATCH have different semantics for the very same empty parameter.
export function ruleValues(parameters: unknown): string[] {
  return Array.isArray(parameters)
    ? parameters.flatMap((value) => String(value).split(/\r?\n/))
    : [];
}

export function invalidNumericValue(value: string): boolean {
  return value === '' || !Number.isFinite(CodingFactory.getValueAsNumber(value));
}

export function invalidNumericMatch(rule: CodingRuleLike): boolean {
  if (rule.method !== 'NUMERIC_MATCH') return false;
  const values = ruleValues(rule.parameters);
  return !values.length || values.some(invalidNumericValue);
}

export function hasInvalidNumericMatch(variable: CodingVariableLike): boolean {
  return !!variable.codes?.some((code) =>
    code.ruleSets?.some((set) => set.rules?.some(invalidNumericMatch)),
  );
}
