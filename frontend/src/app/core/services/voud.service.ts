import { collectVoudNodeEntries, findVoudIdentifierMatches } from './voud-nodes';
import { Injectable } from '@angular/core';
import { resolveDropListTarget, PlayerDropList } from './voud-drop-lists';

export interface TransformedVariablePage {
  variable_page_always_visible: string[];
  variable_page: number;
  variable_ref: string;
}

export interface PrepareDefinitionOutput {
  unitDefinition: any;
  variablePages: TransformedVariablePage[];
}

export interface PlayerTargetLocation {
  absolutePageIndex: number;
  scrollPageIndex?: number;
  isAlwaysVisiblePage: boolean;
}

export type PlayerTargetIdentifierKind = 'id' | 'alias';
type PlayerTargetLocations = Record<PlayerTargetIdentifierKind, Map<string, PlayerTargetLocation>>;

export interface PlayerResponseTarget {
  responseId: string;
  conditional?: boolean;
  elementType: string;
  isClozeToggle?: boolean;
  identifiers: string[];
  optionCount?: number;
  label?: string;
  options?: Array<{ position: number; label: string }>;
  valueOptions?: Array<{ value: string; label: string }>;
  dropLists?: PlayerDropList[];
}

interface IdentifierBearingNode {
  id?: unknown;
  alias?: unknown;
  type?: unknown;
  options?: unknown;
  label?: unknown;
  text?: unknown;
  prompt?: unknown;
  title?: unknown;
  name?: unknown;
  rowLabel?: unknown;
  columnCount?: unknown;
}

interface IdentifierNodeMatch {
  pageIndex: number;
  conditional: boolean;
  node: IdentifierBearingNode;
  parent?: IdentifierBearingNode;
}

interface ClozeNode {
  type?: string;
  attrs?: { model?: unknown };
  content?: ClozeNode[];
}

// ASPECT binds the answer to ToggleButton.attrs.model inside a cloze document.
// Compare the resolved model itself, since ids and aliases may also occur in references.
function isClozeToggle(
  page: { sections?: { elements?: { type?: string; document?: ClozeNode }[] }[] },
  target: IdentifierBearingNode,
): boolean {
  const containsTarget = (node: ClozeNode): boolean =>
    (node?.type === 'ToggleButton' && node.attrs?.model === target) ||
    (Array.isArray(node?.content) && node.content.some(containsTarget));

  return (
    Array.isArray(page?.sections) &&
    page.sections.some(
      (section) =>
        Array.isArray(section?.elements) &&
        section.elements.some(
          (element) =>
            element?.type === 'cloze' &&
            element.document?.type === 'doc' &&
            containsTarget(element.document),
        ),
    )
  );
}

@Injectable({ providedIn: 'root' })
export class VoudService {
  private locationIndex?: { definition: string; locations: PlayerTargetLocations };
  private readonly conditionalVisibilityDefaults = new Map<string, unknown>([
    ['visibilityRules', []],
    ['visibilityDelay', 0],
    ['animatedVisibility', false],
    ['enableReHide', false],
    ['logicalConnectiveOfRules', 'disjunction'],
    ['activeAfterID', ''],
    ['activeAfterIdDelay', 0],
    ['activeAfter', ''],
  ]);

  private parseDefinition(definition: string): any {
    try {
      return JSON.parse(definition);
    } catch (_e) {
      // Try cleaning the content if it fails (as seen in the original script)
      const cleanedContent = definition.replace(/[\u0000-\u001F\u007F-\u009F]/g, '');
      return JSON.parse(cleanedContent);
    }
  }

  /**
   * Processes a response definition (VOUD) to extract and structure variable page information.
   * Based on the logic from coding-box/apps/backend/src/app/utils/voud/transform.ts
   */
  prepareDefinition(definition: string): PrepareDefinitionOutput {
    const unitDefinition = this.parseDefinition(definition);
    const pages = unitDefinition.pages || [];

    const rawVariablePagesData = pages.map((page: any, i: number) => {
      const variable_page_always_visible = this.isPageAlwaysVisible(page) ? ['true'] : [];

      const rawRef = this.getDeepestElements(page, 'id', ['visibilityRules']);
      const variable_ref = this.listSimplify(rawRef);

      return {
        variable_page: i,
        variable_ref,
        variable_page_always_visible,
      };
    });

    const unnestedVariablePages: any[] = rawVariablePagesData.flatMap((pageData: any) =>
      pageData.variable_ref.map((refItem: string) => ({
        variable_page: pageData.variable_page,
        variable_ref_item: refItem,
        grouping_key_always_visible: JSON.stringify(
          pageData.variable_page_always_visible.slice().sort(),
        ),
        original_always_visible: pageData.variable_page_always_visible,
      })),
    );

    const grouped = new Map<string, any[]>();
    unnestedVariablePages.forEach((item) => {
      const groupList = grouped.get(item.grouping_key_always_visible);
      if (groupList) {
        groupList.push(item);
      } else {
        grouped.set(item.grouping_key_always_visible, [item]);
      }
    });

    const mutatedVariablePages: TransformedVariablePage[] = [];
    grouped.forEach((groupItems) => {
      if (groupItems.length === 0) return;

      const minVariablePage = Math.min(...groupItems.map((item) => item.variable_page));

      groupItems.forEach((item) => {
        mutatedVariablePages.push({
          variable_page_always_visible: item.original_always_visible,
          variable_page: item.variable_page - minVariablePage,
          variable_ref: item.variable_ref_item,
        });
      });
    });

    return {
      unitDefinition,
      variablePages: mutatedVariablePages,
    };
  }

  /**
   * Resolves a variable target to the player's page model.
   * `scrollPageIndex` uses the player's filtered `scrollPages` index space and
   * stays undefined for targets on always-visible pages.
   */
  resolvePlayerTargetLocation(
    definition: string,
    variableId: string,
    kind?: PlayerTargetIdentifierKind,
  ): PlayerTargetLocation | undefined {
    const target = String(variableId || '')
      .trim()
      .toLowerCase();
    if (!target) return undefined;
    const locations = this.getPlayerTargetLocations(definition);
    // A public reference keeps the same alias-first lookup as findTargetNode.
    return kind
      ? locations[kind].get(target)
      : (locations.alias.get(target) ?? locations.id.get(target));
  }

  private getPlayerTargetLocations(definition: string): PlayerTargetLocations {
    if (this.locationIndex?.definition === definition) return this.locationIndex.locations;
    const ids = new Map<string, PlayerTargetLocation>();
    const aliases = new Map<string, PlayerTargetLocation>();
    try {
      const pages = this.parseDefinition(definition)?.pages;
      let scrollPageIndex = 0;
      if (Array.isArray(pages)) {
        pages.forEach((page, absolutePageIndex) => {
          const isAlwaysVisiblePage = this.isPageAlwaysVisible(page);
          const location = {
            absolutePageIndex,
            isAlwaysVisiblePage,
            scrollPageIndex: isAlwaysVisiblePage ? undefined : scrollPageIndex,
          };
          if (!isAlwaysVisiblePage) scrollPageIndex++;
          for (const { node } of collectVoudNodeEntries(page)) {
            const id = String(node['id'] || '')
              .trim()
              .toLowerCase();
            const alias = String(node['alias'] || '')
              .trim()
              .toLowerCase();
            if (id && !ids.has(id)) ids.set(id, location);
            if (alias && !aliases.has(alias)) aliases.set(alias, location);
          }
        });
      }
    } catch (e) {
      console.error('Error resolving player target location from VOUD:', e);
    }
    const locations = { id: ids, alias: aliases };
    this.locationIndex = { definition, locations };
    return locations;
  }

  /**
   * Returns the 0-based player page index within the player's `scrollPages` model.
   * Targets on always-visible pages intentionally return `undefined`.
   */
  getStartPage(definition: string, variableId: string): number | undefined {
    return this.resolvePlayerTargetLocation(definition, variableId)?.scrollPageIndex;
  }

  /**
   * Resolves equivalent identifiers for a target variable by inspecting the VOUD.
   * This helps consumers support players that expose either `id` or `alias` in the DOM.
   */
  getFocusIdentifiers(definition: string, variableId: string): string[] {
    const target = String(variableId || '').trim();
    if (!target) return [];

    try {
      const unitDefinition = this.parseDefinition(definition);
      const pages = Array.isArray(unitDefinition?.pages) ? unitDefinition.pages : [];
      const match = this.findTargetNode(pages, target);
      return match
        ? Array.from(new Set([target, ...this.getNodeIdentifiers(match.node)]))
        : [target];
    } catch (e) {
      console.error('Error resolving focus identifiers from VOUD:', e);
      return [target];
    }
  }

  /**
   * Resolves the identifier and element type expected in Aspect's `elementCodes` data part.
   * Current players use aliases, while ASPECT 2.0–2.5 requires IDs for drop lists.
   */
  resolvePlayerResponseTarget(
    definition: string,
    variableId: string,
    useLegacyDropListIds = false,
  ): PlayerResponseTarget | undefined {
    const target = String(variableId || '').trim();
    if (!target) return undefined;

    try {
      const unitDefinition = this.parseDefinition(definition);
      const pages = Array.isArray(unitDefinition?.pages) ? unitDefinition.pages : [];
      const match = this.findTargetNode(pages, target);
      if (!match) return undefined;

      const identifiers = this.getNodeIdentifiers(match.node);
      const elementType = String(match.node.type || '')
        .trim()
        .toLowerCase();
      const responseId = String(
        (useLegacyDropListIds && elementType === 'drop-list'
          ? match.node.id
          : match.node.alias || match.node.id) || '',
      ).trim();
      if (!responseId) return undefined;
      const isLikertRow = elementType === 'likert-row';
      const optionSource = isLikertRow ? match.parent : match.node;
      const hasValidOptions =
        Array.isArray(optionSource?.options) &&
        (!isLikertRow ||
          (String(match.parent?.type || '').toLowerCase() === 'likert' &&
            (match.node.columnCount === undefined ||
              match.node.columnCount === optionSource.options.length)));
      // Keep malformed rows identifiable so callers fall back to rules instead of
      // treating an unvalidated raw codebook value as a player-independent answer.
      const rawOptions = hasValidOptions ? (optionSource!.options as unknown[]) : undefined;
      const optionCount = rawOptions?.length;
      const label = this.extractDisplayText(
        (isLikertRow ? match.node.rowLabel : undefined) ||
          match.node.label ||
          match.node.prompt ||
          match.node.text ||
          match.node.title ||
          match.node.name,
      );
      const options = rawOptions?.map((option, index) => ({
        position: index + 1,
        label: this.extractDisplayText(option) || `Option ${index + 1}`,
      }));
      const dropListTarget =
        elementType === 'drop-list'
          ? resolveDropListTarget(pages, match.node, (value) => this.extractDisplayText(value), {
              useLegacyIds: useLegacyDropListIds,
              definitionVersion: unitDefinition?.version,
            })
          : undefined;

      return {
        responseId,
        ...(elementType === 'toggle-button' && isClozeToggle(pages[match.pageIndex], match.node)
          ? { isClozeToggle: true }
          : {}),
        ...(match.conditional ? { conditional: true } : {}),
        elementType: String(match.node.type || '').trim(),
        identifiers,
        ...(optionCount !== undefined ? { optionCount } : {}),
        ...(label ? { label } : {}),
        ...(options ? { options } : {}),
        ...(dropListTarget || {}),
      };
    } catch (e) {
      console.error('Error resolving player response target from VOUD:', e);
      return undefined;
    }
  }

  /**
   * Returns a preview-safe VOUD definition without conditional visibility rules.
   * This is used by the Item Explorer when conditional rendering should be ignored.
   */
  stripConditionalVisibility(definition: string): string {
    try {
      const unitDefinition = this.parseDefinition(definition);
      const sanitizedDefinition = this.removeConditionalVisibility(unitDefinition);
      return JSON.stringify(sanitizedDefinition);
    } catch (e) {
      console.error('Error stripping conditional visibility from VOUD:', e);
      return definition;
    }
  }

  private findTargetNode(pages: any[], target: string): IdentifierNodeMatch | undefined {
    return findVoudIdentifierMatches(
      pages.flatMap((page, pageIndex) =>
        collectVoudNodeEntries(page).map((entry) => ({ pageIndex, ...entry })),
      ),
      target,
    )[0];
  }

  private isPageAlwaysVisible(page: any): boolean {
    const value = page?.alwaysVisible;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value === 1;
    if (typeof value === 'string') return value.trim().toLowerCase() === 'true';
    return false;
  }

  private getNodeIdentifiers(node: IdentifierBearingNode): string[] {
    return Array.from(
      new Set(
        [node?.id, node?.alias]
          .map((value) => String(value || '').trim())
          .filter((value) => value.length > 0),
      ),
    );
  }

  private extractDisplayText(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return String(value)
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;|&#160;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();
    }
    if (Array.isArray(value)) {
      const german = value.find(
        (entry) =>
          entry &&
          typeof entry === 'object' &&
          String((entry as Record<string, unknown>)['lang'] || '').toLowerCase() === 'de',
      );
      if (german) return this.extractDisplayText(german);
      return value.map((entry) => this.extractDisplayText(entry)).find(Boolean) || '';
    }
    if (typeof value === 'object') {
      const objectValue = value as Record<string, unknown>;
      for (const key of ['de', 'value', 'text', 'label', 'title', 'name']) {
        const text = this.extractDisplayText(objectValue[key]);
        if (text) return text;
      }
    }
    return '';
  }

  private removeConditionalVisibility(node: unknown): unknown {
    if (Array.isArray(node)) {
      return node.map((item) => this.removeConditionalVisibility(item));
    }

    if (typeof node !== 'object' || node === null) {
      return node;
    }

    return Object.entries(node).reduce<Record<string, unknown>>((acc, [key, value]) => {
      if (this.conditionalVisibilityDefaults.has(key)) {
        acc[key] = this.cloneConditionalVisibilityDefault(key);
      } else {
        acc[key] = this.removeConditionalVisibility(value);
      }
      return acc;
    }, {});
  }

  private cloneConditionalVisibilityDefault(key: string): unknown {
    const value = this.conditionalVisibilityDefaults.get(key);
    if (Array.isArray(value)) {
      return [...value];
    }
    return value;
  }

  private getDeepestElements(x: any, label: string, noParent: string[] = []): any[] {
    if (typeof x !== 'object' || x === null) {
      return [];
    }

    let collectedElements: any[] = [];

    if (Object.prototype.hasOwnProperty.call(x, label)) {
      collectedElements.push(x[label]);
    }

    if (Array.isArray(x)) {
      for (const item of x) {
        const deeperElements = this.getDeepestElements(item, label, noParent);
        collectedElements = collectedElements.concat(deeperElements);
      }
    } else {
      for (const nodeName in x) {
        if (Object.prototype.hasOwnProperty.call(x, nodeName)) {
          if (!noParent.includes(nodeName)) {
            const node = x[nodeName];
            const deeperElements = this.getDeepestElements(node, label, noParent);
            collectedElements = collectedElements.concat(deeperElements);
          }
        }
      }
    }
    return collectedElements;
  }

  private listSimplify(arr: any[]): string[] {
    return arr
      .flat(Infinity)
      .filter((item) => typeof item === 'string' || typeof item === 'number')
      .map(String);
  }
}
