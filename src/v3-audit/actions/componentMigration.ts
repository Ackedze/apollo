import type { ComponentSwapDiagnostic, ComponentSwapFailure, ComponentSwapPropertyDiagnostic, MutationControl, VerifiedComponentSwap } from './findingAction';
import { resolveSceneNodeById } from './sceneNodeResolver';
import type { ComponentMigration } from '../embedded-data';
import { getContainingPage } from '../services/themeAudit';
import { variantPropertiesEqual } from '../utils/variantProperties';

const coveredOverrides = new Set(['boundVariables', 'characters', 'componentProperties', 'mainComponent', 'visible']);
const slotFields = ['fills', 'strokes', 'effects', 'opacity', 'width', 'height', 'x', 'y', 'rotation'];
const rootFields = ['layoutSizingHorizontal', 'layoutSizingVertical', 'layoutPositioning', 'scaleFactor', 'rotation'];
const addonNames = new Set(['LeftAddon', 'RightAddon', 'LeftAddons', 'RightAddons']);
const textAxes = ['fontName','fontSize','textStyleId','fills','fillStyleId','letterSpacing',
  'lineHeight','textCase','textDecoration','hyperlink'] as const;

type Property = ComponentProperties[string];
type SwapKeys = {
  resolve(value: string): Promise<void>;
  get(value: string): string | null | undefined;
};
type Snapshot = {
  id: string;
  parentId: string | null;
  name: string;
  type: SceneNode['type'];
  visible: boolean;
  text: string | null;
  main: ComponentNode | null;
  properties: ComponentProperties | null;
  bindings: Bindings;
  overriddenFields: ReadonlySet<string>;
  extra: ReadonlyArray<[string, string]>;
  children: Snapshot[];
};
type SwapTree = { id: string; children?: readonly SwapTree[] };
type Bindings = ReadonlyMap<string, string>;
type BindingPlan = {
  expected: Bindings;
  inherited: ReadonlySet<string>;
  comparable: boolean;
  children: BindingPlan[];
};

function belongsTo(component: ComponentNode, setKey: string): boolean {
  return component.parent?.type === 'COMPONENT_SET' && component.parent.key === setKey;
}

function children(node: SceneNode): readonly SceneNode[] {
  return 'children' in node ? node.children : [];
}

function swapDescendantIds(...trees: SwapTree[]): Set<string> {
  const ids = new Set<string>();
  const pending = trees.flatMap(tree => tree.children ?? []);
  while (pending.length) {
    const child = pending.pop()!;
    ids.add(child.id);
    for (const descendant of child.children ?? []) pending.push(descendant);
  }
  return ids;
}

function fieldValue(node: SceneNode, field: string): string {
  try {
    if (field === 'styledTextSegments' && node.type === 'TEXT') {
      return JSON.stringify(node.getStyledTextSegments([...textAxes]));
    }
    const value = (node as unknown as Record<string, unknown>)[field];
    if (typeof value === 'symbol' || typeof value === 'function') throw Error('UNREADABLE_COMPONENT_OVERRIDE');
    return JSON.stringify(value) ?? '';
  } catch {
    throw new ComponentMigrationError('unreadable-override', node.id, [field], 'read-layer-property');
  }
}

// A font edit can split a single inherited fill across several text ranges.
// The aggregate textRangeFills has no offsets, so compare each axis at every boundary.
function checkTextRanges(node: TextNode, state: Snapshot, original: string, base: SceneNode | null, core?: SceneNode) {
  type Segment = {start: number; end: number; [axis: string]: unknown};
  const fail = (axis: string): never => {
    throw new ComponentMigrationError('readback-mismatch',node.id,['styledTextSegments',axis],'verify-text-ranges');
  };
  const ranges = (raw: string, length: number): Segment[] => {
    const list: Segment[] = JSON.parse(raw);
    let offset = 0;
    for (const item of list) {
      if (item.start !== offset || !Number.isSafeInteger(item.end) || item.end <= offset) fail('characters');
      offset = item.end;
    }
    if (offset !== length) fail('characters');
    return list;
  };
  if (node.characters !== state.text) fail('characters');
  const length = node.characters.length;
  const before = ranges(original,length), live = ranges(fieldValue(node,'styledTextSegments'),length);
  function verifyAliases(list: Segment[], raw?: string) {
    if (!raw) return;
    const used = new Set<string>();
    for (const range of list) {
      if (!Array.isArray(range.fills)) fail('fills');
      for (const paint of range.fills as Paint[]) {
        if (paint.type === 'SOLID' && paint.boundVariables?.color) used.add(paint.boundVariables.color.id);
        if ('gradientStops' in paint) for (const stop of paint.gradientStops) {
          if (stop.boundVariables?.color) used.add(stop.boundVariables.color.id);
        }
      }
    }
    const aliases = JSON.parse(raw);
    if (!Array.isArray(aliases) || aliases.some(alias => !used.has(alias.id))) fail('textRangeFills');
  }
  verifyAliases(before,state.bindings.get('textRangeFills'));
  verifyAliases(live,readBindings(node).get('textRangeFills'));
  function defaults(layer?: SceneNode | null) {
    if (layer?.type !== 'TEXT' || !layer.characters.length) return [];
    const list = ranges(fieldValue(layer,'styledTextSegments'),layer.characters.length);
    if (layer.characters.length === length || list.length === 1) return list;
    return [];
  }
  const from = defaults(base), to = defaults(core);
  const sets = [before,live,from,to];
  const boundaries = new Set(sets.flatMap(list => list.map(item => item.start)));
  const cursors = sets.map(() => 0);
  for (const offset of [...boundaries].sort((a,b) => a-b)) {
    const [old,actual,source,target] = sets.map((list,i) => {
      while (cursors[i]+1 < list.length && list[cursors[i]].end <= offset) cursors[i]++;
      return list[cursors[i]];
    });
    for (const axis of textAxes) {
      const value = JSON.stringify(old[axis]);
      const inherited = source && target && (!state.overriddenFields.has(axis) || before.length > 1) &&
        value === JSON.stringify(source[axis]);
      if (JSON.stringify(actual[axis]) !== (inherited ? JSON.stringify(target[axis]) : value)) fail(axis);
    }
  }
}

function propertyName(key: string, type: Property['type']): string {
  const name = key.replace(/#.+$/, '').trim();
  if (type === 'INSTANCE_SWAP') return name.replace(/^Icon[ -](16|20|24)$/u, 'Icon $1');
  return type === 'TEXT' ? name.replace(/^✎\s*/u, '') : name;
}

function readBindings(node: SceneNode): Bindings {
  try {
    if (!('boundVariables' in node)) return new Map();
    const fields = Object.entries(node.boundVariables ?? {});
    const result = new Map<string, string>();
    for (const [field, raw] of fields) {
      if (raw == null || (typeof raw === 'object' && Object.keys(raw).length === 0)) continue;
      let value: unknown = raw;
      if (field === 'componentProperties' && (node.type === 'INSTANCE' || node.type === 'COMPONENT')) {
        const definitions = node.type === 'INSTANCE' ? node.componentProperties :
          (node.parent?.type === 'COMPONENT_SET' ? node.parent : node).componentPropertyDefinitions;
        const canonical = new Map<string, string>();
        for (const [key, definition] of Object.entries(definitions ?? {})) {
          const name = definition.type + ':' + propertyName(key, definition.type);
          canonical.set(name, canonical.has(name) ? '' : key);
        }
        const names = new Map(Array.from(canonical, ([name, key]) => [key, name]));
        value = Object.fromEntries(Object.entries(raw).map(([key, binding]) => [
          names.has(key) ? 'name:' + names.get(key) : 'id:' + key, binding,
        ]));
      }
      const serialized = JSON.stringify(value, (_key, item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
        return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
      });
      if (serialized !== undefined) result.set(field, serialized);
    }
    return result;
  } catch {
    throw new ComponentMigrationError('unreadable-override', node.id, ['boundVariables'], 'read-variable-bindings');
  }
}

function bindingFields(...maps: Bindings[]): string[] {
  return Array.from(new Set(maps.flatMap(map => Array.from(map.keys())))).sort();
}

function matchingChild(parent: SceneNode | null, siblings: Snapshot[], position: number): SceneNode | null {
  if (!parent) return null;
  const snapshot = siblings[position];
  const sameRole = (child: {type: string; name: string}) => child.type === snapshot.type && child.name === snapshot.name;
  const matches = children(parent).filter(sameRole);
  const roleCount = siblings.filter(sameRole).length;
  const occurrence = siblings.slice(0, position).filter(sameRole).length;
  return matches.length === roleCount ? matches[occurrence] : null;
}

function bindingPlan(state: Snapshot, source: SceneNode | null, target: SceneNode | null): Omit<BindingPlan, 'children'> {
  const expected = new Map(state.bindings);
  const inherited = new Set<string>();
  if (source && target) {
    const sourceDefaults = readBindings(source);
    const targetDefaults = readBindings(target);
    const explicit = (field: string) => state.overriddenFields.has(field) ||
      state.bindings.get(field) !== sourceDefaults.get(field);
    // Figma can mark only the aggregate when an explicit binding uses the same alias as the definition.
    const unlocalizedOverride = state.overriddenFields.has('boundVariables') &&
      !bindingFields(state.bindings, sourceDefaults).some(explicit);
    for (const field of bindingFields(state.bindings, sourceDefaults, targetDefaults)) {
      if (explicit(field) || (unlocalizedOverride && state.bindings.has(field))) continue;
      inherited.add(field);
      const core = targetDefaults.get(field);
      if (core === undefined) expected.delete(field);
      else expected.set(field, core);
    }
  }
  return { expected, inherited, comparable: !!source && !!target };
}

function portableProperties(properties: ComponentProperties | null, inherited: SceneNode | null): ComponentProperties | null {
  if (!properties) return null;
  const defaults = inherited?.type === 'INSTANCE' ? inherited.componentProperties : null;
  return Object.fromEntries(Object.entries(properties).filter(([key, property]) => {
    // The imported main component proves variant state, including exposed child variants.
    if (property.type === 'VARIANT') return false;
    if (!defaults) return true;
    const exact = defaults[key];
    const matches = Object.entries(defaults).filter(([name, value]) =>
      value.type === property.type && propertyName(key, property.type) === propertyName(name, value.type));
    const baseline = exact?.type === property.type ? exact : matches.length === 1 ? matches[0][1] : null;
    return !baseline || propertyDifference(property, baseline) !== null;
  }));
}

async function planMigration(
  state: Snapshot, source: SceneNode | null, target: SceneNode | null, migration: ComponentMigration,
  load: (key: string) => Promise<ComponentNode>, guard: () => void, root = false,
): Promise<{snapshot: Snapshot; bindings: BindingPlan}> {
  let main = state.main;
  let knownSource = source;
  let knownTarget = target;
  let inheritedProperties: SceneNode | null = null;
  if (!root && main && source?.type === 'INSTANCE' && target?.type === 'INSTANCE') {
    const [oldDefault, newDefault] = await Promise.all([readMain(source), readMain(target)]);
    guard();
    if (oldDefault && newDefault && !sameMain(oldDefault, newDefault)) {
      const mappedKey = migration.nested.get(main.key);
      if (sameMain(main, oldDefault)) {
        if (mappedKey && mappedKey !== newDefault.key) {
          throw new ComponentMigrationError('conflicting-nested-default', state.id, ['mainComponent'], 'plan-nested-component');
        }
        main = newDefault;
        inheritedProperties = source;
      } else if (mappedKey) {
        main = await load(mappedKey);
        guard();
        knownSource = state.main;
        knownTarget = main;
      } else if (oldDefault.parent?.type === 'COMPONENT_SET' && belongsTo(main, oldDefault.parent.key)) {
        throw new ComponentMigrationError('unmapped-nested-variant', state.id, ['mainComponent'], 'plan-nested-component');
      } else {
        // A custom nested asset keeps its key and its own definition.
        knownSource = state.main;
        knownTarget = state.main;
      }
    }
  }
  const planned = await Promise.all(state.children.map((child, i) => planMigration(child,
    matchingChild(knownSource, state.children, i), matchingChild(knownTarget, state.children, i), migration, load, guard)));
  guard();
  const snapshot = Object.assign({}, state, {
    main, properties: portableProperties(state.properties, inheritedProperties),
    children: planned.map(child => child.snapshot),
  });
  if (knownSource?.type === 'TEXT' && knownTarget?.type === 'TEXT' &&
      !state.overriddenFields.has('characters') && state.text === knownSource.characters) {
    snapshot.text = knownTarget.characters;
  }
  if (knownSource && knownTarget && !state.overriddenFields.has('visible') && state.visible === knownSource.visible) {
    snapshot.visible = knownTarget.visible;
  }
  return {snapshot, bindings:Object.assign(bindingPlan(state, knownSource, knownTarget), {
    children:planned.map(child => child.bindings),
  })};
}

function variantMatches(source: ComponentNode, target: ComponentNode): boolean {
  const variants = source.variantProperties;
  return !!variants && Object.keys(variants).length > 0 && variantPropertiesEqual(variants, target.variantProperties);
}

function migrationRole(name: string): string {
  return name.replace(/[🔄🔩]/gu, '').replace(/\[Corporate\]/gu, '').trim().replace(/^ResendBlockCenter$/u, 'ResendBlock');
}

function findMigrationChild<T extends { name: string; type: string }>(
  candidates: readonly T[], originals: readonly Snapshot[], index: number,
): T | undefined {
  const original = originals[index];
  const sameRole = (node: { name: string; type: string }) =>
    node.type === original.type && migrationRole(node.name) === migrationRole(original.name);
  const matches = candidates.filter(sameRole);
  return matches.length === originals.filter(sameRole).length
    ? matches[originals.slice(0, index).filter(sameRole).length] : undefined;
}

function propertyOverrides(state: Snapshot, baseline: SceneNode | null, root: boolean) {
  const defaults = baseline?.type === 'INSTANCE' ? baseline.componentProperties : undefined;
  const definitions = baseline?.type === 'COMPONENT'
    ? baseline.parent?.type === 'COMPONENT_SET' ? baseline.parent.componentPropertyDefinitions : baseline.componentPropertyDefinitions : undefined;
  const explicit = state.overriddenFields.has('componentProperties');
  return Object.entries(state.properties ?? {}).filter(([key, value]) => {
    if (value.type === 'SLOT' || (root && value.type === 'VARIANT')) return false;
    const old = defaults?.[key];
    const definition = definitions?.[key];
    if (old) return propertyDifference(value, old) !== null;
    if (definition && definition.type === value.type && value.type !== 'VARIANT') {
      return Boolean(value.boundVariables?.value) || value.value !== definition.defaultValue;
    }
    return explicit || (root && !definitions);
  });
}

async function portableVariantValue(node: InstanceNode, key: string, value: Property) {
  const actual = node.componentProperties[key];
  if (value.value === actual.value) return actual.value;
  if (typeof value.value !== 'string') return value.value;
  const normalize = (s: string) => s.replace(/^(Icon|Spinner)[ -](16|20|24)$/u, '$1 $2');
  if (typeof actual.value === 'string' && normalize(actual.value) === normalize(value.value)) return actual.value;
  const main = await readMain(node);
  const parent = main?.parent;
  const definitions = parent?.type === 'COMPONENT_SET' ? parent.componentPropertyDefinitions : main?.componentPropertyDefinitions;
  return definitions?.[key]?.variantOptions?.find(option => normalize(option) === normalize(value.value as string)) ?? value.value;
}

function hasPortableOverride(state: Snapshot): boolean {
  return state.overriddenFields.size > 0 || state.bindings.has('textRangeFills') || state.children.some(hasPortableOverride);
}

// Register only the affected fields while walking the new tree. A later write
// (especially resize) can undo a successful setProperties on an earlier layer.
type FinalChecks = { reads: Array<() => Promise<void>>; verify: Array<() => void> };

async function transferCustomAddon(
  node: SceneNode, state: Snapshot, index: number, baseline: SceneNode | null, destination: SceneNode,
  migration: ComponentMigration, guard: () => void, keys: SwapKeys, checks: FinalChecks,
): Promise<boolean> {
  const numbered = state.name.endsWith('Addons');
  const count = numbered ? 2 : 1;
  if (node.type !== 'FRAME' || baseline?.type !== 'FRAME' || destination.type !== 'FRAME' ||
      node.children.length !== count || state.children.length !== count ||
      baseline.children.length !== count || destination.children.length !== count) return false;
  const original = state.children[index], before = baseline.children[index];
  const after = destination.children[index], live = node.children[index];
  if (!original.main || migration.nested.has(original.main.key) || before.type !== 'INSTANCE' ||
      after.type !== 'INSTANCE' || live.type !== 'INSTANCE' ||
      before.name !== after.name ||
      (original.name === before.name && !original.overriddenFields.has('mainComponent'))) return false;
  if (numbered) {
    // Input instances can both be named "Addon" after customization. Match
    // the two published roles and their instance paths, never position alone.
    const baseName = state.name.slice(0, -1);
    const roles = [baseName + '1', baseName + '2'];
    function aligned(layers: readonly { id: string; name: string }[], defaults: readonly SceneNode[]) {
      if (!roles.every(role => defaults.some(slot => slot.name === role))) return false;
      return defaults.every((slot, i) => {
        const layer = layers[i], other = defaults[1 - i];
        if (slot.type !== 'INSTANCE' || layer.id.endsWith(';' + other.id)) return false;
        if (roles.includes(layer.name)) return layer.name === slot.name;
        return layer.id.endsWith(';' + slot.id) ||
          (migrationRole(layer.name) === 'Addon' && layers[1 - i].name === other.name);
      });
    }
    if (!aligned(state.children, baseline.children) || !aligned(node.children, destination.children)) {
      throw new ComponentMigrationError('unmatched-override', node.id, ['children'], 'verify-addon-slot');
    }
  } else if (before.name !== state.name) return false;

  // Match the published placeholder before trusting the user-selected asset's name.
  const [sourceDefault, targetDefault, current] = await Promise.all([readMain(before), readMain(after), readMain(live)]);
  guard();
  if (!sourceDefault || !sameMain(sourceDefault, targetDefault)) {
    if (numbered) throw new ComponentMigrationError('unmatched-override', live.id, ['mainComponent'], 'verify-addon-slot');
    return false;
  }
  if (sameMain(sourceDefault, original.main)) return false;
  if (!sameMain(current, original.main)) {
    if (!sameMain(current, targetDefault)) throw new ComponentMigrationError('unmatched-override', live.id, ['mainComponent'], 'verify-addon-slot');
    const originalMain = original.main;
    writeOverride(live, ['mainComponent'], 'swap-addon-component', () => live.swapComponent(originalMain));
  }
  if (original.overriddenFields.has('name') && live.name !== original.name) {
    writeOverride(live, ['name'], 'set-name', () => { live.name = original.name; });
  }
  await restore(live, original, guard, keys, true, true);
  await restoreBindings(live, original, undefined, guard);
  checks.reads.push(async () => {
    const confirmed = await capture(live, original);
    guard();
    checkSnapshot(original, confirmed, original.main ?? undefined, undefined, keys);
  });
  checks.verify.push(() => {
    if (node.children.length !== count || node.children[index].id !== live.id) {
      throw new ComponentMigrationError('unmatched-override', node.id, ['children'], 'verify-addon-slot');
    }
  });
  return true;
}

async function transferBundledOverrides(
  node: SceneNode, state: Snapshot, baseline: SceneNode | null, migration: ComponentMigration,
  guard: () => void, keys: SwapKeys, checks: FinalChecks, root = false, destination?: SceneNode,
): Promise<void> {
  guard();
  function mismatch(field: string): never {
    throw new ComponentMigrationError('readback-mismatch', node.id, [field], 'verify-portable-override');
  }
  if (node.type === 'INSTANCE' && state.main) {
    const mapped = !root ? migration.nested.get(state.main.key) : undefined;
    if (mapped && baseline?.type === 'INSTANCE') {
      const oldDefault = await readMain(baseline);
      guard();
      // Library defaults follow Core. A configured nested variant follows its explicit mapping.
      if (!sameMain(state.main, oldDefault)) {
        const current = await readMain(node);
        guard();
        if (current?.key !== mapped) {
          const destination = await figma.importComponentByKeyAsync(mapped);
          guard();
          if (destination.key !== mapped) throw new ComponentMigrationError('target-mismatch', node.id, ['mainComponent'], 'import-nested');
          writeOverride(node, ['mainComponent'], 'swap-nested-component', () => node.swapComponent(destination));
        }
        checks.reads.push(async () => {
          if ((await readMain(node))?.key !== mapped) mismatch('mainComponent');
        });
      }
    }
    const variants = Object.create(null) as Record<string, string | boolean>;
    const expectedVariants = new Map<string,string | boolean>();
    const properties = Object.create(null) as ComponentProperties;
    const overrides = propertyOverrides(state, baseline, root);
    const iconType = state.properties?.Type;
    const activeIconType = iconType?.type === 'VARIANT' && typeof iconType.value === 'string'
      ? iconType.value.replace('-', ' ') : null;
    if (!root && iconType && activeIconType && /^Icon (?:16|20|24)$/u.test(activeIconType) &&
      overrides.some(([key, p]) => p.type === 'INSTANCE_SWAP' && propertyName(key, p.type) === activeIconType) &&
      !overrides.some(([key]) => key === 'Type')) {
      overrides.unshift(['Type', iconType]);
    }
    for (const [key, value] of overrides) {
      if (value.type !== 'VARIANT') { properties[key] = value; continue; }
      const actual = matchProperty(key, value, node.componentProperties, node.id);
      const desired = await portableVariantValue(node, actual, value);
      guard();
      expectedVariants.set(actual, desired);
      if (desired !== node.componentProperties[actual].value) variants[actual] = desired;
    }
    if (Object.keys(variants).length) writeOverride(node, ['componentProperties'], 'set-nested-variants', () => node.setProperties(variants));
    if (Object.entries(variants).some(([key, value]) => node.componentProperties[key]?.value !== value)) {
      throw new ComponentMigrationError('variant-readback-mismatch', node.id, ['componentProperties'], 'read-nested-variants');
    }
    const savedProperties = Object.entries(properties);
    if (savedProperties.length) await restoreProperties(node, properties, guard, keys);
    for (const [key, value] of savedProperties) {
      const values = node.componentProperties;
      const actual = values[matchProperty(key, value, values, node.id)];
      if (value.type === 'INSTANCE_SWAP' && propertyDifference(value, actual, keys) === 'value-changed' &&
          typeof value.value === 'string' && typeof actual.value === 'string') {
        await Promise.all([keys.resolve(value.value), keys.resolve(actual.value)]);
        guard();
      }
      if (propertyDifference(value, actual, keys)) throw new ComponentMigrationError('readback-mismatch', node.id, ['componentProperties'], 'read-portable-properties');
    }
    if (savedProperties.length || expectedVariants.size) checks.verify.push(() => {
      const current = node.componentProperties;
      for (const [key, value] of expectedVariants) if (current[key]?.value !== value) mismatch('componentProperties');
      for (const [key, value] of savedProperties) {
        if (propertyDifference(value, current[matchProperty(key, value, current, node.id)], keys)) mismatch('componentProperties');
      }
    });
  }
  if (node.type === 'TEXT' && state.text !== null &&
      (state.overriddenFields.has('characters') || (baseline?.type === 'TEXT' && state.text !== baseline.characters))) {
    checks.verify.push(() => { if (node.characters !== state.text) mismatch('characters'); });
    if (node.characters !== state.text) {
      const fonts = node.fontName === figma.mixed ? node.getRangeAllFontNames(0, node.characters.length) : [node.fontName];
      await Promise.all(fonts.map(font => figma.loadFontAsync(font)));
      guard();
      const text = state.text;
      writeOverride(node, ['characters'], 'set-characters', () => { node.characters = text; });
      if (node.characters !== text) throw new ComponentMigrationError('readback-mismatch', node.id, ['characters'], 'read-portable-text');
    }
  }
  if (root || state.overriddenFields.has('visible') || (baseline && state.visible !== baseline.visible)) {
    if (node.visible !== state.visible) writeOverride(node, ['visible'], 'set-visibility', () => { node.visible = state.visible; });
    checks.verify.push(() => { if (node.visible !== state.visible) mismatch('visible'); });
  }
  if (!root && state.extra.length) checks.verify.push(() => {
    for (const [field, expected] of state.extra) {
      if (field !== 'styledTextSegments' && fieldValue(node,field) !== expected) mismatch(field);
    }
  });
  const ranges = state.extra.find(([field]) => field === 'styledTextSegments')?.[1];
  if (node.type === 'TEXT') {
    await restoreTextStyle(node, state, guard);
    if (ranges) checks.verify.push(() => checkTextRanges(node, state, ranges, baseline, destination));
  }
  const oldBindings = baseline ? readBindings(baseline) : new Map<string, string>();
  const fields = bindingFields(state.bindings, oldBindings);
  let bindings = fields.length ? readBindings(node) : oldBindings;
  for (const field of fields) {
    // Mixed ranges own their paints. A layer-wide fill write would overwrite the user's span.
    if (ranges && node.type === 'TEXT' && (field === 'textRangeFills' ||
        field === 'fills' && state.bindings.has('textRangeFills'))) continue;
    const expected = state.bindings.get(field), current = bindings.get(field);
    if (!(baseline && expected !== oldBindings.get(field)) && !state.overriddenFields.has(field)) continue;
    checks.verify.push(() => { if (readBindings(node).get(field) !== expected) mismatch('boundVariables'); });
    if (expected === current) continue;
    await restoreBinding(node, field, expected, current, guard);
    bindings = readBindings(node);
    if (bindings.get(field) !== expected) throw new ComponentMigrationError('readback-mismatch', node.id, ['boundVariables', field], 'read-portable-binding');
  }
  for (let i = 0; i < state.children.length; i++) {
    const child = state.children[i];
    if (!root && destination && addonNames.has(state.name) &&
        await transferCustomAddon(node, state, i, baseline, destination, migration, guard, keys, checks)) continue;
    const next = findMigrationChild(children(node), state.children, i);
    const base = baseline ? findMigrationChild(children(baseline), state.children, i) : null;
    if (next) {
      const intended = destination && findMigrationChild(children(destination), state.children, i);
      const start = checks.verify.length;
      await transferBundledOverrides(next, child, base ?? null, migration, guard, keys, checks, false, intended);
      if (checks.verify.length !== start || hasPortableOverride(child)) checks.verify.push(() => {
        if (next.removed || findMigrationChild(children(node), state.children, i)?.id !== next.id) mismatch('children');
      });
    } else if (hasPortableOverride(child)) throw new ComponentMigrationError('unmatched-override', node.id, ['children'], 'match-portable-override');
  }
  if (root && node.type === 'INSTANCE') restoreRootLayout(node, state, guard);
}

function ownerOverrides(node: SceneNode): Map<string, Set<string>> {
  const fields = new Map<string, Set<string>>();
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type !== 'INSTANCE') continue;
    for (const override of parent.overrides ?? []) {
      fields.set(override.id, new Set([...(fields.get(override.id) ?? []), ...override.overriddenFields]));
    }
  }
  return fields;
}

class ComponentMigrationError extends Error {
  constructor(reason: string, readonly nodeId: string, readonly fields: string[], readonly callsite: string,
    readonly properties?: ComponentSwapPropertyDiagnostic[]) {
    super(reason);
  }
}

function nativeSwapReason(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  if (/cannot write to internal and read-only nodes|cannot be overrid{1,2}en on an instance/i.test(error.message)) {
    return 'override-not-editable';
  }
  if (/cannot write to node with unloaded font/i.test(error.message)) return 'font-unavailable';
  return error.message==='AUDIT_SOURCE_CHANGED'?'source-changed':fallback;
}

function swapDiagnostic(error: unknown, nodeId: string, callsite: string): ComponentSwapDiagnostic {
  return error instanceof ComponentMigrationError
    ? { reason: error.message, nodeId: error.nodeId, fields: error.fields.filter(field=>/^[a-z][a-z0-9]{0,79}$/i.test(field)), callsite: error.callsite, properties: error.properties }
    : { reason: nativeSwapReason(error,'native-refused'), nodeId, fields: [], callsite };
}

async function readMain(node: InstanceNode): Promise<ComponentNode | null> {
  try { return await node.getMainComponentAsync(); }
  catch { throw new ComponentMigrationError('instance-read-failed', node.id, ['mainComponent'], 'get-main-component'); }
}

async function capture(
  node: SceneNode,
  expected?: Snapshot,
  inherited?: ReadonlyMap<string, ReadonlySet<string>>,
  inSlot = false,
  ownerFields: ReadonlyMap<string, ReadonlySet<string>> = ownerOverrides(node),
): Promise<Snapshot> {
  const instance = node.type === 'INSTANCE' ? node : null;
  const namedOverrides = new Map(inherited);
  for (const entry of instance?.overrides ?? []) {
    namedOverrides.set(entry.id, new Set([...(namedOverrides.get(entry.id) ?? []), ...entry.overriddenFields]));
  }
  const slot = inSlot || node.type === 'SLOT';
  const overriddenFields = new Set([...(namedOverrides.get(node.id) ?? []), ...(ownerFields.get(node.id) ?? [])]);
  const bindings = readBindings(node);
  const mixedTextAxis = (axis: typeof textAxes[number]) =>
    axis in node && (node as unknown as Record<string,unknown>)[axis] === figma.mixed;
  let fields = expected?.extra.map(([name]) => name);
  if (!fields) {
    const rootInstance = !inherited ? instance : null;
    const fixedWidth = rootInstance?.layoutSizingHorizontal === 'FIXED';
    const fixedHeight = rootInstance?.layoutSizingVertical === 'FIXED';
    fields = [...new Set([
        ...(!inherited ? rootFields : []),
        ...(fixedWidth ? ['width'] : []),
        ...(fixedHeight ? ['height'] : []),
        ...(slot ? slotFields : []),
        ...(node.type === 'TEXT' && (bindings.has('textRangeFills') ||
          textAxes.some(axis => overriddenFields.has(axis) && mixedTextAxis(axis))) ? ['styledTextSegments'] : []),
        // Figma can report computed dimensions as overrides after a text edit.
        ...Array.from(overriddenFields).filter(name => !coveredOverrides.has(name) &&
          name !== 'children' &&
          (!rootInstance || (name !== 'width' || fixedWidth) && (name !== 'height' || fixedHeight))),
    ])].sort();
    if (node.type === 'TEXT' && fields.includes('styledTextSegments')) {
      fields = fields.filter(name => !textAxes.some(axis => axis === name && mixedTextAxis(axis)));
    }
  }
  const extra = fields.map((field): [string, string] => [field, fieldValue(node, field)]);
  const main = instance ? await readMain(instance) : null;
  if (instance && !main) throw new ComponentMigrationError('instance-unavailable', node.id, ['mainComponent'], 'get-main-component');
  let properties: ComponentProperties | null = null;
  if (instance) {
    try { properties = JSON.parse(JSON.stringify(instance.componentProperties ?? {})) as ComponentProperties; }
    catch { throw new ComponentMigrationError('property-read-failed', node.id, ['componentProperties'], 'read-component-properties'); }
  }
  return {
    id: node.id, parentId: node.parent?.id ?? null, name: node.name, type: node.type, visible: node.visible,
    text: node.type === 'TEXT' ? node.characters : null,
    main, properties, bindings, extra,
    overriddenFields,
    children: await Promise.all(children(node).map((child, i) => capture(child, expected?.children[i], namedOverrides, slot, ownerFields))),
  };
}

function sameMain(a: ComponentNode | null, b: ComponentNode | null): boolean {
  return a && b ? (a.key ? a.key === b.key : a.id === b.id) : a === b;
}

function matchProperty(key: string, source: Property, target: ComponentProperties, nodeId: string): string {
  if (target[key]?.type === source.type) return key;
  const matches = Object.keys(target).filter(id => target[id].type === source.type &&
    propertyName(id, source.type) === propertyName(key, source.type));
  if (matches.length !== 1) throw new ComponentMigrationError(matches.length?'ambiguous-property':'missing-property', nodeId, ['componentProperties'], 'match-component-property');
  return matches[0];
}

function propertyDifference(source: Property, target: Property, keys?: SwapKeys): ComponentSwapPropertyDiagnostic['reason'] | null {
  const first = source.boundVariables?.value;
  const second = target.boundVariables?.value;
  if (first?.id !== second?.id || first?.type !== second?.type) return 'binding-changed';
  if ((keys && first) || source.value === target.value) return null;
  if (keys && source.type === 'INSTANCE_SWAP' && typeof source.value === 'string' && typeof target.value === 'string') {
    const expectedKey = keys.get(source.value);
    if (expectedKey && expectedKey === keys.get(target.value)) return null;
  }
  return 'value-changed';
}

function propertyDiagnostic(key: string, property: Property, reason: ComponentSwapPropertyDiagnostic['reason']): ComponentSwapPropertyDiagnostic {
  return {name:propertyName(key, property.type), type:property.type, reason};
}

function swapKeys(guard: () => void): SwapKeys {
  const pending = new Map<string, Promise<void>>();
  const resolved = new Map<string, string | null>();
  return {
    get: value => resolved.get(value),
    resolve(value) {
      const existing = pending.get(value);
      if (existing) return existing;
      const work = figma.getNodeByIdAsync(value).catch(() => null).then(node => {
        guard();
        resolved.set(value, node?.type === 'COMPONENT' && !node.removed && node.key ? node.key : null);
      });
      pending.set(value, work);
      return work;
    },
  };
}

function checkSnapshot(source: Snapshot, target: Snapshot, expectedRoot?: ComponentNode, bindings?: BindingPlan, keys?: SwapKeys, exact = !expectedRoot): void {
  const fields: string[] = [];
  if (exact) {
    if (source.id !== target.id || source.parentId !== target.parentId) fields.push('parent');
    if (source.overriddenFields.size !== target.overriddenFields.size ||
        [...source.overriddenFields].some(field => !target.overriddenFields.has(field))) fields.push('overrides');
    const current = target.properties ?? {};
    if (Object.keys(source.properties ?? {}).length !== Object.keys(current).length ||
        Object.keys(source.properties ?? {}).some(key => !(key in current))) fields.push('componentProperties');
  }
  if (source.type !== target.type) fields.push('type');
  if (!expectedRoot && source.name !== target.name) fields.push('name');
  if (source.visible !== target.visible) fields.push('visible');
  if (source.text !== target.text) fields.push('characters');
  if (!sameMain(expectedRoot ?? source.main, target.main)) fields.push('mainComponent');
  const targetExtras = new Map(target.extra);
  for (const [field, value] of source.extra) if (targetExtras.get(field) !== value) fields.push(field);
  const expectedBindings = bindings?.expected ?? source.bindings;
  const different = bindingFields(expectedBindings, target.bindings)
    .filter(field => expectedBindings.get(field) !== target.bindings.get(field));
  if (different.length) fields.push('boundVariables', ...different);
  const properties: ComponentSwapPropertyDiagnostic[] = [];
  for (const [key, value] of Object.entries(source.properties ?? {})) {
    try {
      const actual = target.properties ?? {};
      const reason = propertyDifference(value, actual[matchProperty(key, value, actual, target.id)], keys);
      if (reason) properties.push(propertyDiagnostic(key, value, reason));
    } catch (error) {
      const reason = error instanceof ComponentMigrationError && error.message === 'ambiguous-property'
        ? 'ambiguous-property' : 'missing-property';
      properties.push(propertyDiagnostic(key, value, reason));
    }
  }
  if (properties.length) fields.push('componentProperties');
  if (source.children.length !== target.children.length) fields.push('children');
  if (fields.length) throw new ComponentMigrationError('readback-mismatch', target.id, fields, 'snapshot-readback', properties);
  source.children.forEach((child, i) => checkSnapshot(child, target.children[i], undefined, bindings?.children[i], keys, exact));
}

async function restoreTextStyle(node: TextNode, state: Snapshot, guard: () => void): Promise<void> {
  const stored = state.extra.find(([field]) => field === 'textStyleId');
  if (!stored || fieldValue(node, stored[0]) === stored[1]) return;
  let callsite = 'read-text-style-id';
  try {
    const styleId = JSON.parse(stored[1]);
    if (typeof styleId !== 'string') throw new ComponentMigrationError('style-id-unavailable', node.id, ['textStyleId'], callsite);
    callsite = 'get-text-style';
    const style = styleId ? await figma.getStyleByIdAsync(styleId) : null;
    guard();
    if (styleId && style?.type !== 'TEXT') throw new ComponentMigrationError('text-style-unavailable', node.id, ['textStyleId'], callsite);
    callsite = 'read-text-fonts';
    const fonts = node.characters.length ? Array.from(node.getRangeAllFontNames(0, node.characters.length))
      : node.fontName === figma.mixed ? [] : [node.fontName];
    if (style?.type === 'TEXT') fonts.push(style.fontName);
    callsite = 'load-font';
    for (const font of fonts) {
      await figma.loadFontAsync(font);
      guard();
    }
    callsite = 'set-text-style';
    await node.setTextStyleIdAsync(styleId);
    guard();
  } catch (error) {
    guard();
    if (error instanceof ComponentMigrationError) throw error;
    throw new ComponentMigrationError(nativeSwapReason(error,'text-style-write-failed'), node.id, ['textStyleId'], callsite);
  }
}

function writeOverride(node: SceneNode, fields: string[], callsite: string, write: () => void): void {
  try {
    write();
  } catch (error) {
    throw new ComponentMigrationError(nativeSwapReason(error,'native-write-failed'), node.id, fields, callsite);
  }
}

async function restoreProperties(node: InstanceNode, expected: ComponentProperties, guard: () => void, keys: SwapKeys): Promise<ComponentSwapPropertyDiagnostic[]> {
  let actual: ComponentProperties;
  try { actual = node.componentProperties; }
  catch { throw new ComponentMigrationError('property-read-failed', node.id, ['componentProperties'], 'read-component-properties'); }
  const candidates = Object.entries(expected).map(([key, definition]) => {
    let target: string;
    try { target = matchProperty(key, definition, actual, node.id); }
    catch (error) {
      if (!(error instanceof ComponentMigrationError)) throw error;
      const reason = error.message === 'ambiguous-property' ? 'ambiguous-property' : 'missing-property';
      throw new ComponentMigrationError(reason, node.id, ['componentProperties'], error.callsite, [propertyDiagnostic(key, definition, reason)]);
    }
    return {key, definition, target, previous: actual[target]};
  });
  let comparedIconIds = false;
  for (const {definition, previous} of candidates) {
    if (definition.type !== 'INSTANCE_SWAP' || propertyDifference(definition, previous, keys) !== 'value-changed' ||
        typeof definition.value !== 'string' || typeof previous.value !== 'string') continue;
    comparedIconIds = true;
    await Promise.all([keys.resolve(definition.value), keys.resolve(previous.value)]);
    guard();
  }
  const updates = Object.create(null) as Record<string, string | boolean | VariableAlias>;
  const diagnostics: ComponentSwapPropertyDiagnostic[] = [];
  if (comparedIconIds) actual = node.componentProperties;
  for (const {key,definition,target,previous} of candidates) {
    const property = actual[target];
    if (!property || property.type !== definition.type) {
      throw new ComponentMigrationError('missing-property', node.id, ['componentProperties'], 'verify-component-property-before-write',
        [propertyDiagnostic(key, definition, 'missing-property')]);
    }
    const reason = propertyDifference(definition, property, keys);
    if (!reason) continue;
    const diagnostic = propertyDiagnostic(key, definition, reason);
    if (comparedIconIds && propertyDifference(previous, property)) {
      throw new ComponentMigrationError('component-property-changed', node.id, ['componentProperties'], 'verify-component-property-before-write', [diagnostic]);
    }
    if (definition.type === 'VARIANT' || definition.type === 'SLOT') {
      throw new ComponentMigrationError('unmatched-component-state', node.id, ['componentProperties'], 'match-component-property', [diagnostic]);
    }
    updates[target] = definition.boundVariables?.value ?? definition.value;
    diagnostics.push(diagnostic);
  }
  if (diagnostics.length) {
    guard();
    try { node.setProperties(updates); }
    catch (error) {
      throw new ComponentMigrationError(nativeSwapReason(error,'native-write-failed'),node.id,['componentProperties'],'set-component-properties',diagnostics);
    }
  }
  return diagnostics;
}

async function restore(node: SceneNode, state: Snapshot, guard: () => void, keys: SwapKeys, root = false, exactAsset = false): Promise<void> {
  guard();
  if (node.type !== state.type || (!root && node.type !== 'INSTANCE' && node.name !== state.name)) {
    throw new ComponentMigrationError('unmatched-layer', node.id, [node.type!==state.type?'type':'name'], 'match-layer');
  }
  if (node.type === 'INSTANCE' && state.main && state.properties) {
    if (!root) {
      const current = await readMain(node);
      guard();
      const main = state.main;
      if (!sameMain(current, main)) writeOverride(node, ['mainComponent'], 'swap-nested-component', () => node.swapComponent(main));
      if (node.name !== state.name) writeOverride(node, ['name'], 'set-name', () => { node.name = state.name; });
    }
    // Nested swaps restore variant values that the parent can expose as read-only properties.
    await restoreProperties(node, exactAsset ? portableProperties(state.properties, null)! : state.properties, guard, keys);
  }
  if (node.visible !== state.visible) writeOverride(node, ['visible'], 'set-visibility', () => { node.visible = state.visible; });
  if (node.type === 'TEXT' && state.text !== null && node.characters !== state.text) {
    const text = state.text;
    const font = node.fontName;
    if (font === figma.mixed) throw new ComponentMigrationError('mixed-text-fonts', node.id, ['characters'], 'read-text-fonts');
    try { await figma.loadFontAsync(font); }
    catch { throw new ComponentMigrationError('font-load-failed', node.id, ['characters'], 'load-font'); }
    guard();
    writeOverride(node, ['characters'], 'set-characters', () => { node.characters = text; });
  }
  if (node.type === 'TEXT') await restoreTextStyle(node, state, guard);
  const currentChildren = children(node);
  if (currentChildren.length !== state.children.length) throw new ComponentMigrationError('unmatched-children', node.id, ['children'], 'match-children');
  for (let i = 0; i < currentChildren.length; i++) await restore(currentChildren[i], state.children[i], guard, keys, false, exactAsset);
  if (root && node.type === 'INSTANCE') restoreRootLayout(node, state, guard);
}

function restoreRootLayout(node: InstanceNode, state: Snapshot, guard: () => void) {
  guard();
  const saved = new Map(state.extra);
  const width = Number(saved.get('width') ?? node.width);
  const height = Number(saved.get('height') ?? node.height);
  if ((saved.has('width') || saved.has('height')) && (node.width !== width || node.height !== height)) writeOverride(node, ['width', 'height'], 'resize', () => node.resize(width, height));
  const layoutFields = ['layoutSizingHorizontal', 'layoutSizingVertical', 'layoutPositioning', 'rotation'] as const;
  for (const field of layoutFields) {
    const value = saved.get(field);
    if (value && value !== fieldValue(node, field)) writeOverride(node, [field], 'set-layout', () => Object.assign(node, { [field]: JSON.parse(value) }));
  }
}

function bindingAlias(serialized: string | undefined, paint: boolean): string | null | undefined {
  if (serialized === undefined) return null;
  let value = JSON.parse(serialized);
  if (paint && Array.isArray(value) && value.length === 1) value = value[0];
  return value?.type === 'VARIABLE_ALIAS' && typeof value.id === 'string' ? value.id : undefined;
}

async function restoreBinding(node: SceneNode, field: string, expected: string | undefined, current: string | undefined, guard: () => void) {
  const paint = field === 'fills' || field === 'strokes';
  const expectedId = bindingAlias(expected, paint);
  if (expectedId === undefined || bindingAlias(current, paint) === undefined) return;
  let variable: Variable | null = null;
  try { if (expectedId !== null) variable = await figma.variables.getVariableByIdAsync(expectedId); }
  catch { throw new ComponentMigrationError('binding-variable-unavailable', node.id, ['boundVariables', field], 'read-binding-variable'); }
  guard();
  if (expectedId !== null && variable?.id !== expectedId) return;
  const latest = readBindings(node).get(field);
  if (latest === expected) return;
  if (latest !== current) throw new ComponentMigrationError('binding-changed', node.id, ['boundVariables', field], 'verify-binding-before-write');
  if (paint) {
    const layer = node as SceneNode & { fills?: readonly Paint[]; strokes?: readonly Paint[]; fillStyleId?: string | symbol; strokeStyleId?: string };
    const paints = layer[field];
    if (layer[field === 'fills' ? 'fillStyleId' : 'strokeStyleId'] || !Array.isArray(paints) ||
      paints.length !== 1 || paints[0].type !== 'SOLID') return;
    const solid = paints[0] as SolidPaint;
    writeOverride(node, ['boundVariables', field], 'set-paint-binding', () => {
      layer[field] = [figma.variables.setBoundVariableForPaint(solid, 'color', variable)];
    });
  } else if ('setBoundVariable' in node) {
    writeOverride(node, ['boundVariables', field], 'set-node-binding', () => {
      node.setBoundVariable(field as VariableBindableNodeField | VariableBindableTextField, variable);
    });
  }
}

async function restoreBindings(
  node: SceneNode, state: Snapshot, plan: BindingPlan | undefined, guard: () => void,
  record?: (nodeId: string, fields: string[], outcome: string) => void,
): Promise<void> {
  guard();
  let observed = readBindings(node);
  const expectedBindings = plan?.expected ?? state.bindings;
  for (const field of bindingFields(state.bindings, expectedBindings, observed)) {
    const expected = expectedBindings.get(field);
    const actual = observed.get(field);
    if (actual === expected) {
      if (expected !== state.bindings.get(field)) record?.(node.id, [field], 'core-default');
      continue;
    }
    if (plan && !plan.comparable) {
      record?.(node.id, [field], 'unmatched-default');
      continue; // The final check still requires identical bindings here.
    }
    record?.(node.id, [field], plan?.inherited.has(field) ? 'restore-core-default' : 'restore-manual-binding');
    await restoreBinding(node, field, expected, actual, guard);
    observed = readBindings(node);
  }
  const currentChildren = children(node);
  for (let i = 0; i < state.children.length; i++) {
    await restoreBindings(currentChildren[i], state.children[i], plan?.children[i], guard, record);
  }
}

async function verifyPropertyWrites(
  node: SceneNode, state: Snapshot, guard: () => void, keys: SwapKeys,
  record: (nodeId: string, properties: ComponentSwapPropertyDiagnostic[]) => void,
): Promise<void> {
  guard();
  if (node.type !== state.type) throw new ComponentMigrationError('unmatched-layer', node.id, ['type'], 'confirm-component-properties');
  if (node.type === 'INSTANCE' && state.properties) {
    const restored = await restoreProperties(node, state.properties, guard, keys);
    if (restored.length) record(node.id, restored);
  }
  const actual = children(node);
  if (actual.length !== state.children.length) throw new ComponentMigrationError('unmatched-children', node.id, ['children'], 'confirm-component-properties');
  for (let i = 0; i < actual.length; i++) await verifyPropertyWrites(actual[i], state.children[i], guard, keys, record);
}

type Selection = { pageId: string; ids: string[] };

function readSelection(): Selection | null {
  try {
    const page = figma.currentPage;
    return { pageId: page.id, ids: page.selection.map(node => node.id) };
  } catch { return null; }
}

function sameSelection(a: Selection | null, b: Selection): boolean {
  return !!a && a.pageId === b.pageId && a.ids.length === b.ids.length && a.ids.every((id, i) => id === b.ids[i]);
}

async function restoreSelection(before: Selection | null, after: Selection | null): Promise<string> {
  if (!before || !after) return 'unavailable';
  if (before.pageId !== after.pageId) return 'page-changed';
  if (sameSelection(before, after)) return 'unchanged';
  if (!sameSelection(readSelection(), after)) return 'new-selection';
  try {
    const nodes: SceneNode[] = [];
    for (const id of before.ids) {
      const node = await resolveSceneNodeById(id);
      if (!sameSelection(readSelection(), after)) return 'new-selection';
      if (!node || node.removed || getContainingPage(node)?.id !== before.pageId) return 'unavailable';
      nodes.push(node);
    }
    if (nodes.some(node => node.removed || getContainingPage(node)?.id !== before.pageId)) return 'unavailable';
    figma.currentPage.selection = nodes;
    return sameSelection(readSelection(), before) ? 'restored' : 'unavailable';
  } catch { return 'unavailable'; }
}

type Result = { ok: true; node: InstanceNode } | { ok: false; message: string };

export async function migrateComponent(
  node: InstanceNode,
  source: ComponentNode,
  targetKey: string,
  migration: ComponentMigration,
  mutation?: MutationControl,
): Promise<Result> {
  const guard = () => mutation?.assertCurrent();
  const failure = (message: string): Result => ({ ok: false, message });
  const nodeId = node.id;
  const pageId = figma.currentPage?.id;
  const parentId = node.parent?.id;
  const positionOf = (node: InstanceNode) => JSON.stringify([node.x, node.y, node.layoutAlign, node.layoutGrow, node.minWidth, node.maxWidth, node.minHeight, node.maxHeight]);
  const originalPosition = positionOf(node);
  const sameContext = () => !node.removed && node.parent?.id === parentId && figma.currentPage?.id === pageId;
  function checkOriginal(restored: InstanceNode) {
    if (restored.removed || restored.parent?.id !== parentId || figma.currentPage?.id !== pageId ||
        positionOf(restored) !== originalPosition) {
      throw new ComponentMigrationError('source-changed',nodeId,['parent','x','y'],'verify-source-context');
    }
  }
  function traceSelection(stage: string, selection: Selection | null, outcome?: string) {
    mutation?.recordComponentSwapCheck?.('component-swap-selection', {
      stage, nodeId, pageId: selection?.pageId, nodeIds: selection?.ids, total: selection?.ids.length,
      outcome: selection ? outcome : 'unavailable',
    });
  }
  let bindingEvents = 0;
  function traceBinding(nodeId: string, fields: string[], outcome: string) {
    if (bindingEvents++ < 12) {
      mutation?.recordComponentSwapCheck?.('component-swap-bindings', { stage: 'restore-overrides', nodeId, fields, outcome });
    }
  }
  const skipInvisible = figma.skipInvisibleInstanceChildren;
  if (skipInvisible) figma.skipInvisibleInstanceChildren = false;
  try {
    let stage = 'read-source';
    let endPhase = mutation?.startComponentSwapPhase?.(stage);
    function finishPhase(outcome: 'success' | 'error') {
      endPhase?.(outcome);
      endPhase = undefined;
    }
    function advance(next: string) {
      finishPhase('success');
      stage = next;
      endPhase = mutation?.startComponentSwapPhase?.(stage);
    }
    function blocked(error: unknown, callsite = stage) {
      finishPhase('error');
      mutation?.recordComponentSwapFailure?.(Object.assign(swapDiagnostic(error,nodeId,callsite),{stage,outcome:'blocked' as const}));
    }
    let original: Snapshot;
    let target: ComponentNode;
    try {
      original = await capture(node);
      guard();
      if (!sameMain(original.main, source)) throw Error('AUDIT_ACTION_SOURCE_CHANGED');
      advance('import-target');
      target = await figma.importComponentByKeyAsync(targetKey);
      guard();
    } catch (error) {
      blocked(error,stage==='import-target'?'import-component':'capture-source');
      guard();
      if (error instanceof Error && error.message === 'AUDIT_ACTION_SOURCE_CHANGED') throw error;
      return failure('Не удалось прочитать настройки исходного компонента или загрузить вариант Core.');
    }
    advance('verify-target');
    let targetAxes: Record<string,string>;
    let targetMatches: boolean;
    try {
      targetAxes = Object.assign({}, target.variantProperties);
      const publishedSource = migration.publishedSourceKey;
      targetMatches = target.key === targetKey && (migration.bundled
        ? (source.key === migration.sourceFamilyKey || belongsTo(source, migration.sourceFamilyKey) ||
          !!publishedSource && belongsTo(source, publishedSource)) &&
          (target.key === migration.targetFamilyKey || belongsTo(target, migration.targetFamilyKey))
        : belongsTo(source, migration.sourceFamilyKey) && variantMatches(source, target) &&
          (target.parent?.type !== 'COMPONENT_SET' || belongsTo(target, migration.targetFamilyKey))) &&
        (!migration.expectedVariant || variantPropertiesEqual(migration.expectedVariant,targetAxes));
    } catch (error) { blocked(error); throw error; }
    if (!targetMatches) {
      blocked(new ComponentMigrationError('target-mismatch',nodeId,['mainComponent'],'verify-target'));
      return failure('Не удалось подтвердить вариант Core.');
    }
    advance('verify-source');
    try {
      await mutation?.verifyBeforeWrite?.();
      guard();
    } catch (error) { blocked(error,'source-guard'); throw error; }
    let beforeSwap: Snapshot;
    try {
      beforeSwap = await capture(node, original);
      checkOriginal(node);
      checkSnapshot(original, beforeSwap);
    } catch (error) {
      blocked(error,'capture-source');
      throw Error('AUDIT_ACTION_SOURCE_CHANGED');
    }
    advance('plan-overrides');
    let plan: Awaited<ReturnType<typeof planMigration>> | undefined;
    try {
      const imports = new Map<string, Promise<ComponentNode>>();
      const load = (key: string) => {
        const cached = imports.get(key);
        if (cached) return cached;
        const pending = figma.importComponentByKeyAsync(key).then(component => {
          guard();
          if (component.key !== key) throw new ComponentMigrationError('target-mismatch', nodeId, ['mainComponent'], 'import-nested-component');
          return component;
        });
        imports.set(key, pending);
        return pending;
      };
      const definitions = source.parent?.type === 'COMPONENT_SET'
        ? source.parent.componentPropertyDefinitions : source.componentPropertyDefinitions;
      // Without the source definition, use the full legacy readback instead of guessing inherited defaults.
      const incompleteDefinition = !definitions && !source.children.length && beforeSwap.children.length > 0;
      if (!migration.bundled || incompleteDefinition) plan = await planMigration(beforeSwap, source, target, migration, load, guard, true);
    } catch (error) {
      blocked(error,'plan-overrides');
      guard();
      return failure('Не удалось подтвердить перенос настроек в Core.');
    }
    try {
      // Only the legacy planner can yield between the fresh source capture and the write.
      if (plan) checkSnapshot(beforeSwap, await capture(node, beforeSwap));
      checkOriginal(node);
      guard();
    } catch (error) { blocked(error,'source-guard'); throw error; }
    advance('prepare-undo');
    try { figma.commitUndo(); }
    catch(error) { blocked(error,'commit-undo'); throw error; }
    try { mutation?.beforeWrite(); }
    catch(error) { blocked(error,'before-write'); throw error; }
    let swapped = false;
    const keys = swapKeys(guard);
    const checks: FinalChecks = { reads: [], verify: [] };
    advance('swap-component');
    function verifiedState(result: SwapTree, targetKey: string, restored?: true,
      beforeUndoDescendantIds?: ReadonlySet<string>): VerifiedComponentSwap | undefined {
      if (!mutation?.recordComponentSwap) return;
      return { rootId: nodeId, targetKey, descendantIds: swapDescendantIds(beforeSwap, result), restored, beforeUndoDescendantIds };
    }
    try {
      traceSelection('before-swap', readSelection());
      writeOverride(node, ['mainComponent'], 'swap-component', () => node.swapComponent(target));
      swapped = true;
      advance('restore-overrides');
      if (plan) {
        await restore(node, plan.snapshot, guard, keys, true);
        await restoreBindings(node, beforeSwap, plan.bindings, guard, traceBinding);
        await verifyPropertyWrites(node, plan.snapshot, guard, keys, (nodeId, properties) => {
          mutation?.recordComponentSwapCheck?.('component-swap-properties', {stage:'restore-overrides', nodeId, properties, outcome:'write-retried'});
        });
      } else {
        await transferBundledOverrides(node, beforeSwap, source, migration, guard, keys, checks, true, target);
      }
      advance('verify-overrides');
      let result: SwapTree = node;
      let confirmedMain: ComponentNode | null;
      if (plan) {
        const captured = await capture(node, original);
        guard();
        checkSnapshot(plan.snapshot, captured, target, plan.bindings, keys);
        result = captured;
        confirmedMain = captured.main;
      } else {
        const [main] = await Promise.all([readMain(node), ...checks.reads.map(read => read())]);
        guard();
        if (beforeSwap.extra.some(([name, value]) => fieldValue(node, name) !== value)) {
          throw new ComponentMigrationError('readback-mismatch', node.id, ['layoutSizingHorizontal','layoutSizingVertical'], 'read-portable-root');
        }
        for (const verify of checks.verify) verify();
        confirmedMain = main;
      }
      if (confirmedMain?.key !== targetKey || !variantPropertiesEqual(targetAxes, confirmedMain.variantProperties) ||
          (migration.bundled && targetKey !== migration.targetFamilyKey && !belongsTo(confirmedMain, migration.targetFamilyKey))) {
        throw new ComponentMigrationError('readback-mismatch',nodeId,['mainComponent','variantProperties'],'read-target');
      }
      if (!sameContext()) throw new ComponentMigrationError('source-changed',nodeId,['parent'],'verify-context');
      const verified = verifiedState(result, targetKey);
      advance('commit-swap');
      figma.commitUndo();
      if (verified) mutation?.recordComponentSwap?.(verified);
      finishPhase('success');
      return { ok: true, node };
    } catch (error) {
      const failedStage = stage;
      const issue = swapDiagnostic(error,nodeId,failedStage==='commit-swap'?'commit-undo':failedStage);
      finishPhase('error');
      const report = (outcome: ComponentSwapFailure['outcome'], rollback?: ComponentSwapDiagnostic) =>
        mutation?.recordComponentSwapFailure?.(Object.assign(issue,{stage:failedStage,outcome}),rollback);
      const unverified = (rollback: ComponentSwapDiagnostic) => {
        finishPhase('error');
        report('unverified',rollback);
        return failure('Не удалось подтвердить восстановление исходного компонента. Проверьте слой в Figma.');
      };
      if (!swapped) {
        advance('inspect-after-swap-error');
        try {
          const current = await capture(node, original);
          if (sameMain(current.main, source)) {
            checkOriginal(node);
            checkSnapshot(original, current);
            const verified = verifiedState(current, source.key, true);
            if (verified) mutation?.recordComponentSwap?.(verified);
            finishPhase('success');
            report('not-applied');
            return failure('Figma не удалось заменить компонент.');
          }
          if (!sameMain(current.main, target)) {
            return unverified({reason:'unexpected-component',nodeId,fields:['mainComponent'],callsite:'inspect-after-swap-error'});
          }
        } catch (readError) {
          return unverified(swapDiagnostic(readError,nodeId,'inspect-after-swap-error'));
        }
      }
      advance('rollback');
      let rollbackCallsite = 'trigger-undo';
      try {
        if (failedStage === 'commit-swap' || !sameContext() || mutation?.canUndoComponentSwap?.() === false) {
          return unverified({reason:'history-uncertain',nodeId,fields:[],callsite:'before-undo'});
        }
        const beforeUndo = readSelection();
        traceSelection('before-undo', beforeUndo);
        let beforeUndoDescendantIds: ReadonlySet<string> | undefined;
        if (mutation?.recordComponentSwap) {
          // This evidence is optional; a failed read must not prevent Undo.
          try { beforeUndoDescendantIds = swapDescendantIds(node); } catch {}
        }
        figma.triggerUndo();
        const afterUndo = readSelection();
        traceSelection('after-undo', afterUndo);
        advance('verify-rollback');
        rollbackCallsite = 'resolve-restored-node';
        const restored = await resolveSceneNodeById(nodeId);
        if (!restored || restored.type !== 'INSTANCE') {
          return unverified({reason:'restored-node-unavailable',nodeId,fields:[],callsite:rollbackCallsite});
        }
        rollbackCallsite = 'verify-restored-node';
        const result = await capture(restored, original);
        checkOriginal(restored);
        checkSnapshot(original, result);
        const verified = verifiedState(result, source.key, true, beforeUndoDescendantIds);
        if (verified) mutation?.recordComponentSwap?.(verified);
        finishPhase('success');
        const selectionOutcome = await restoreSelection(beforeUndo, afterUndo);
        traceSelection('finish-undo-selection', readSelection(), selectionOutcome);
        report('restored');
        return failure('Замена отменена. Исходный компонент восстановлен.');
      } catch (undoError) {
        return unverified(swapDiagnostic(undoError,nodeId,rollbackCallsite));
      }
    }
  } finally {
    if (skipInvisible) figma.skipInvisibleInstanceChildren = skipInvisible;
  }
}
