/** Traverse VOUD objects, including Likert rows and embedded cloze models.
 * Visibility-rule references are not player targets.
 */
export interface VoudNodeEntry {
  node: Record<string, unknown>;
  parent?: Record<string, unknown>;
  conditional: boolean;
}

export function collectVoudNodeEntries(
  root: unknown,
  parent?: Record<string, unknown>,
  ancestorConditional = false,
): VoudNodeEntry[] {
  if (!root || typeof root !== 'object') return [];
  if (Array.isArray(root))
    return root.flatMap((value) => collectVoudNodeEntries(value, parent, ancestorConditional));
  const node = root as Record<string, unknown>;
  // A nested target (e.g. a cloze field) inherits its section's visibility.
  const rules = node['visibilityRules'];
  const conditional =
    ancestorConditional ||
    Boolean(
      (Array.isArray(rules) ? rules.length : rules) ||
      node['visibilityDelay'] ||
      node['activeAfterID'] ||
      node['activeAfter'] ||
      node['activeAfterIdDelay'],
    );
  return [
    { node, parent, conditional },
    ...Object.entries(node)
      .filter(([key]) => key !== 'visibilityRules')
      .flatMap(([, value]) => collectVoudNodeEntries(value, node, conditional)),
  ];
}

export function collectVoudNodes(root: unknown): Record<string, unknown>[] {
  return collectVoudNodeEntries(root).map(({ node }) => node);
}

export function findVoudIdentifierMatches<T extends { node: { id?: unknown; alias?: unknown } }>(
  entries: T[],
  target: string,
): T[] {
  const normalized = target.trim().toLowerCase();
  if (!normalized) return [];
  const matches = (key: 'id' | 'alias') =>
    entries.filter(
      (entry) =>
        String(entry.node[key] || '')
          .trim()
          .toLowerCase() === normalized,
    );
  const aliases = matches('alias');
  return aliases.length ? aliases : matches('id');
}
