import type { StyleCatalog, TokenCatalog } from './reference/libraryTypes';
import { validateAuditPolicyConfig } from './policies/auditPolicyConfig';
import { isSharedShellRootKey } from './policies/shellComponentAuditPolicy';
import { isCoreHelpersCatalog, isCoreHelpersLibrary } from './policies/componentAuditPolicy';
import { validateRemediationConfig } from './remediation/remediationConfig';
import type { LibraryComponent } from './reference/libraryTypes';
import type { AuditChannel } from './services/channelAudit';
import { sha256Hex } from './utils/sha256';
import { parseVariantName, variantPropertiesEqual, type VariantPropertyMap } from './utils/variantProperties';

const platforms = ['Desktop', 'MobileWeb', 'iOS', 'Android'] as const;
const sharedComponentCatalogPaths: ReadonlyMap<string, string> = new Map([
  ['Icons', 'icons/'],
  ['Logotypes', 'logotypes/'],
  ['Сorp _ Image Library', 'images/'], // The Athena catalog uses a Cyrillic С.
]);
type PlatformCoverage = { expected: number; loaded: number; unclassified: number; gaps: readonly unknown[] };
type Parent = {
  type: 'component';
  name: string;
  library: string;
  status: 'active' | 'scheduled' | 'deprecated';
  role: 'main' | 'part';
  platforms: readonly AuditChannel[];
  sources: readonly number[];
  conflicts?: readonly unknown[];
  counterparts?: Partial<Record<AuditChannel,string>>;
};
type Variant = { type: 'variant'; name: string; componentKey: string; platforms?: readonly AuditChannel[]; counterparts?: Partial<Record<AuditChannel,string>> };
type IndexedComponent = Parent | Variant | { type: 'ambiguous' };
type IndexSource = { id: number; catalogPath: string; kind?: string };
type ThemingPair = {
  sourceKey: string;
  targetKey: string;
  platform: AuditChannel;
  state: string;
  mapped: Record<string, {targetKey:string;properties:Record<string,string>}>;
  nested?: Record<string,string>;
};
export type ComponentMigration = {
  sourceFamilyKey: string;
  targetFamilyKey: string;
  publishedSourceKey?: string;
  nested: ReadonlyMap<string, string>;
  bundled?: true;
  expectedVariant?: VariantPropertyMap;
};
type VariantChange = { property: string; from?: string; to?: string };
export type ComponentReplacementChoice = {
  key: string;
  name: string;
  changes: VariantChange[];
  migration: ComponentMigration;
};
type CorporateRoute = {
  platform: 'Desktop' | 'MobileWeb' | 'Desktop + MobileWeb';
  sourceKey: string;
  sourceName: string;
  targetKey: string;
  targetName: string;
  role: 'Main' | 'Part';
  publishedSourceKey?: string;
  variants: Record<string, string>;
};
const corporateRoutes: readonly CorporateRoute[] = require('./corporate-core-migrations.json');
const bundleChannels = new Map<AuditChannel, Map<string, CorporateRoute>>();
const bundleFamilies = new Set(corporateRoutes.map(route => route.sourceKey));
const bundleNested = new Map<AuditChannel, Map<string, string>>();
const bundleFallback = new Map<string, CorporateRoute>();
const tagAxes = new Set(['View','Size','Shape','SelectedState','DisabledState','ClearButton','Chevron','MultipleValue','SingleIcon','Indicator']);
const inactiveTagExtras = { ClearButton:'False', Chevron:'False', MultipleValue:'False', SingleIcon:'False', Indicator:'Hidden' };
const tagChangeCost: Record<string,number> = { DisabledState:20, SelectedState:10 };
for (const channel of ['Desktop', 'MobileWeb'] as const) {
  const index = new Map<string, CorporateRoute>();
  const nested = new Map<string, string>();
  for (const route of corporateRoutes) {
    if (route.platform !== channel && route.platform !== 'Desktop + MobileWeb') continue;
    for (const [key, target] of Object.entries(route.variants)) {
      index.set(key, route);
      nested.set(key, target);
      bundleFallback.set(key, route);
    }
  }
  bundleChannels.set(channel, index);
  bundleNested.set(channel, nested);
}
type ResourceStatus = { status: 'active' | 'deprecated' | 'scheduled' | 'unknown'; closed: boolean;
  observations?: readonly { source: number; name?: string }[];
};
const typographyCatalogChannels: ReadonlyMap<string, readonly AuditChannel[]> = new Map([
  ['102 _ Android Typography.json', ['Android']],
  ['103 _ iOS Typography.json', ['iOS']],
]);
export type OfflineIndexInput = {
  manifest: { schema: string; version: number; coverage: Record<AuditChannel, PlatformCoverage> };
  components: { rows: Record<string, IndexedComponent> };
  sources: { sources: readonly IndexSource[] };
  theming: { pairs: readonly ThemingPair[] };
  resources: { styles: Record<string,ResourceStatus>; tokens: Record<string,ResourceStatus> };
  styleCatalogs: StyleCatalog[];
  tokenCatalogs: TokenCatalog[];
  policy: unknown;
  remediations: unknown;
};

function own<T>(rows: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(rows, key) ? rows[key] : undefined;
}

export function createOfflineAuditIndex(input: OfflineIndexInput, dataId: string) {
  if (input.manifest.schema !== 'apollo.offline-audit-index.v1' || input.manifest.version !== 1 ||
      !/^[a-f0-9]{64}$/.test(dataId)) throw Error('AUDIT_EMBEDDED_DATA_INVALID');
  const sourceById = new Map(input.sources.sources.map(source => [source.id, source]));
  const rows = input.components.rows;
  const excludedTokens = new Set<string>();
  for (const catalog of input.tokenCatalogs) {
    if (!isCoreHelpersCatalog(catalog.meta)) continue;
    for (const collection of catalog.collections ?? []) {
      for (const variable of collection?.variables ?? []) {
        if (variable.key) excludedTokens.add(variable.key);
      }
    }
  }
  const inventoriesComplete = platforms.every(platform => {
    const item = input.manifest.coverage[platform];
    return item && Number.isSafeInteger(item.expected) && item.expected > 0 &&
      item.loaded === item.expected && item.unclassified === 0 && item.gaps.length === 0;
  });

  function find(key: string | null) {
    if (!key) return { state: 'unknown' as const, reason: 'Ключ компонента недоступен.' };
    const row = own(rows, key);
    if (!row) {
      const verified = bundleFallback.get(key);
      if (verified) {
        const channels = verified.platform === 'Desktop + MobileWeb'
          ? ['Desktop', 'MobileWeb'] as const : [verified.platform];
        const reference: LibraryComponent = {
          key: verified.sourceKey, name: verified.sourceName, names: [verified.sourceName],
          displayName: verified.sourceName, status: 'update', role: verified.role,
        };
        return {state:'found' as const,key,parentKey:verified.sourceKey,reference,channels,variantName:null};
      }
    }
    if (!row) return inventoriesComplete ? { state: 'outside' as const } :
      { state: 'unknown' as const, reason: 'Часть подключённых источников не покрыта индексом.' };
    const parentKey = row.type === 'variant' ? row.componentKey : key;
    const parent = own(rows, parentKey);
    if (!parent || parent.type !== 'component' || parent.conflicts?.length) {
      return { state: 'unknown' as const, reason: 'Неоднозначное соответствие ключа в индексе Athena.' };
    }
    let channels = row.type === 'variant' ? row.platforms ?? parent.platforms : parent.platforms;
    if (!channels.length) {
      const sharedPath = sharedComponentCatalogPaths.get(parent.library);
      if (!sharedPath || parent.sources.length === 0 ||
          !parent.sources.every(id => sourceById.get(id)?.catalogPath.startsWith(sharedPath))) {
        return { state: 'unknown' as const, reason: 'Платформа компонента недоступна.' };
      }
      channels = platforms;
    }
    const reference: LibraryComponent = {
      key: parentKey, name: parent.name, names: [parent.name], displayName: parent.name,
      status: parent.status === 'active' ? 'current' : parent.status === 'scheduled' ? 'update' : 'deprecated',
      role: parent.role === 'part' ? 'Part' : 'Main',
      source: parent.library, sourceFile: sourceById.get(parent.sources[0])?.catalogPath,
    };
    return { state: 'found' as const, key, parentKey, reference, channels, variantName: row.type === 'variant' ? row.name : null };
  }

  const migrationMaps = new Map<ThemingPair, ReadonlyMap<string,string>|null>();
  function replacement(key: string, parentKey: string, platform: AuditChannel) {
    const webRoutes = bundleChannels.get(platform);
    const bundled = webRoutes && (webRoutes.get(key) ?? bundleFallback.get(key));
    if (bundled) {
      const targetKey = own(bundled.variants, key)!;
      const channel = bundled.platform === 'Desktop + MobileWeb' ? platform : bundled.platform;
      const cached = find(targetKey);
      const axes = cached.state === 'found' ? parseVariantName(cached.variantName) : {};
      const reference: LibraryComponent = cached.state === 'found' ? cached.reference : {
        key: bundled.targetKey, name: bundled.targetName, names: [bundled.targetName],
        displayName: bundled.targetName, status: 'current', role: bundled.role,
      };
      return {
        state: 'found' as const, key: targetKey, parentKey: bundled.targetKey,
        reference, channels: [channel], variantName: cached.state === 'found' ? cached.variantName : null,
        migration: {
          sourceFamilyKey: bundled.sourceKey, targetFamilyKey: bundled.targetKey,
          publishedSourceKey: bundled.publishedSourceKey,
          expectedVariant: Object.keys(axes).length ? axes : undefined,
          nested: bundleNested.get(channel)!, bundled: true as const,
        },
      };
    }
    if (webRoutes && bundleFamilies.has(parentKey)) return null;
    const pairs = input.theming.pairs.filter(pair => pair.sourceKey === parentKey && pair.platform === platform);
    if (pairs.length !== 1 || !['verified-family', 'verified-migration-v1'].includes(pairs[0].state)) return null;
    const pair = pairs[0], targetKey = key === parentKey ? null : own(pair.mapped, key)?.targetKey;
    if (!targetKey) return null;
    const target = find(targetKey);
    if (target.state !== 'found' || target.parentKey !== pair.targetKey || !target.channels.includes(platform) ||
      target.reference.status !== 'current') return null;
    if (!migrationMaps.has(pair)) migrationMaps.set(pair, readNestedMigration(pair, platform));
    const nested = migrationMaps.get(pair);
    return nested ? Object.assign(target, {migration:{sourceFamilyKey:pair.sourceKey, targetFamilyKey:pair.targetKey, nested}}) : null;
  }

  let variantsByFamily: Map<string, Array<{key:string; name:string}>> | undefined;
  const tagFamilies = new Map<string, string[]>();
  const choiceCache = new Map<string, ComponentReplacementChoice[]>();
  function replacementChoices(key: string, platform: AuditChannel, reportTie?: (keys: string[]) => void): readonly ComponentReplacementChoice[] {
    if (!bundleChannels.has(platform)) return [];
    const source = find(key);
    if (source.state !== 'found' || !source.variantName || !source.reference.name?.includes('[Corporate]') ||
      source.reference.role !== 'Main' || replacement(key, source.parentKey, platform)) return [];
    const channel = source.channels.includes(platform) ? platform : source.channels.length === 1 ? source.channels[0] : null;
    if (!channel || !bundleNested.has(channel)) return [];
    const cacheKey = channel + ':' + key;
    const cached = choiceCache.get(cacheKey);
    if (cached && !reportTie) return cached;
    const choices: ComponentReplacementChoice[] = [];
    choiceCache.set(cacheKey, choices);

    const sourceProperties = parseVariantName(source.variantName);
    if (!Object.keys(sourceProperties).length) return choices;
    const publishedRoutes = corporateRoutes.filter(route => route.sourceKey === source.parentKey &&
      (route.platform === channel || route.platform === 'Desktop + MobileWeb'));
    const targets = new Set(publishedRoutes.map(route => route.targetKey));
    for (const pair of input.theming.pairs) {
      if (pair.sourceKey === source.parentKey && pair.platform === channel &&
        ['verified-family','verified-migration-v1'].includes(pair.state)) targets.add(pair.targetKey);
    }
    const tag = source.reference.source === 'Web _ Core' && source.reference.name.match(/\[([DM])\]\[Corporate\]\s*(FilterTag|Tag)(_Inverted)?$/u);
    if (!tag && !targets.size) return choices;
    if (!variantsByFamily) {
      variantsByFamily = new Map();
      for (const [variantKey, row] of Object.entries(rows)) {
        if (row.type === 'component' && row.library === 'Web _ Core' && row.status === 'active' &&
          /^\[[DM]\] (FilterTag|Tag)_(Filled|Muted|Transparent)(_Inverted)?$/u.test(row.name)) {
          const keys = tagFamilies.get(row.name) ?? [];
          keys.push(variantKey);
          tagFamilies.set(row.name, keys);
        }
        if (row.type !== 'variant') continue;
        const variants = variantsByFamily.get(row.componentKey) ?? [];
        variants.push({key:variantKey, name:row.name});
        variantsByFamily.set(row.componentKey, variants);
      }
    }
    if (tag) {
      const [, device, family, inverted = ''] = tag;
      const styles = family === 'FilterTag' ? ['Filled','Muted'] : ['Filled','Muted','Transparent'];
      targets.clear();
      for (const style of styles) {
        const keys = tagFamilies.get(`[${device}] ${family}_${style}${inverted}`);
        if (keys?.length === 1) targets.add(keys[0]);
      }
    }
    for (const targetFamilyKey of targets) {
      const target = find(targetFamilyKey);
      if (target.state !== 'found' || target.reference.status !== 'current' || !target.channels.includes(channel) ||
        target.reference.role !== 'Main' || !target.reference.name || target.reference.name.includes('[Corporate]')) continue;
      const targetName = target.reference.name;
      const verified = publishedRoutes.filter(route => route.targetKey === targetFamilyKey);
      // Use the verified Filled keys and prefer the published variant properties when indexed.
      const useVerified = tag && tag[2] === 'FilterTag' && verified.length > 0;
      const candidates = useVerified ? verified.flatMap(route => Object.entries(route.variants).flatMap(([from,to]) => {
        const indexed = own(rows, to);
        if (indexed?.type === 'variant' && indexed.componentKey === targetFamilyKey) {
          return [{key:to, name:indexed.name}];
        }
        const row = own(rows, from);
        return row?.type === 'variant' ? [{key:to, name:row.name}] : [];
      })) : variantsByFamily.get(targetFamilyKey) ?? [];
      let best: {score:number; choice:ComponentReplacementChoice} | undefined;
      let ambiguous = false;
      let tied: string[] | undefined;
      for (const candidate of candidates) {
        const props = parseVariantName(candidate.name);
        const indexed = useVerified ? null : find(candidate.key);
        if (indexed && (indexed.state !== 'found' || !indexed.channels.includes(channel))) continue;
        let changes: VariantChange[] = [];
        if (tag) {
          if (!sourceProperties.Size || props.Size !== sourceProperties.Size) continue;
          const axes = new Set(Object.keys(sourceProperties).concat(Object.keys(props)));
          if ([...axes].some(axis => !tagAxes.has(axis) && sourceProperties[axis] !== props[axis])) continue;
          axes.delete('View'); // The family name identifies the style the user is choosing.
          changes = [...axes].flatMap(property => {
            const from = sourceProperties[property], to = props[property];
            const inactive = own(inactiveTagExtras, property);
            return from === to || (from ?? inactive) === (to ?? inactive) ? [] : [{property,from,to}];
          });
        } else if (!variantPropertiesEqual(sourceProperties, props)) continue;
        // Prefer retaining the selected/disabled states before differences in shape or controls.
        const score = changes.reduce((total, change) => total + (own(tagChangeCost,change.property) ?? 1), 0);
        if (reportTie && best) {
          if (score < best.score) tied = undefined;
          if (score === best.score) (tied ??= [best.choice.key]).push(candidate.key);
        }
        if (!tag && best) { ambiguous = true; break; }
        if (best && (score > best.score || score === best.score && candidate.key >= best.choice.key)) continue;
        if (useVerified) delete props.View;
        best = {score, choice:{key:candidate.key, name:targetName, changes, migration:{
          sourceFamilyKey:source.parentKey, targetFamilyKey, bundled:true,
          nested:bundleNested.get(channel)!, expectedVariant:props,
        }}};
      }
      if (tied) reportTie?.(tied);
      if (best && !ambiguous) choices.push(best.choice);
    }
    return choices.sort((a,b)=>a.name.localeCompare(b.name));
  }

  function readNestedMigration(pair: ThemingPair, platform: AuditChannel): ReadonlyMap<string,string> | null {
    const nested = new Map<string, string>();
    if (pair.nested === undefined) return nested;
    if (!pair.nested || typeof pair.nested !== 'object' || Array.isArray(pair.nested)) return null;
    for (const [from, to] of Object.entries(pair.nested)) {
      const a = find(from), b = typeof to === 'string' ? find(to) : null;
      if (a.state !== 'found' || b?.state !== 'found' || a.reference.role !== 'Part' || b.reference.role !== 'Part' ||
        !a.channels.includes(platform) || !b.channels.includes(platform) || b.reference.status !== 'current') return null;
      nested.set(from, to);
    }
    return nested;
  }


  function counterpart(key: string, channel: AuditChannel) {
    const row = own(rows,key);
    const targetKey = row && row.type !== 'ambiguous' ? row.counterparts?.[channel] : null;
    if (!targetKey) return null;
    const target = find(targetKey);
    return target.state === 'found' && target.channels.includes(channel) && target.reference.status === 'current' ? target : null;
  }
  function componentExclusion(key: string, shellAuditEnabled: boolean) {
    if (!shellAuditEnabled && isSharedShellRootKey(key)) return 'shared';
    const row = own(rows, key);
    const parent = row?.type === 'variant' ? own(rows, row.componentKey) : row;
    if (parent?.type !== 'component' || parent.conflicts?.length) return null;
    if (isCoreHelpersLibrary(parent.library)) return 'core-helpers';
    return !shellAuditEnabled && row?.type === 'variant' && isSharedShellRootKey(row.componentKey)
      ? 'shared' : null;
  }
  const policy = validateAuditPolicyConfig(input.policy);
  const remediations = validateRemediationConfig(input.remediations);
  const typographyChannelCache = new Map<string, readonly AuditChannel[] | undefined>();
  function typographyChannels(kind: 'styles' | 'tokens', key: string) {
    if (kind === 'tokens' && excludedTokens.has(key)) return undefined;
    const id = kind + ':' + key;
    if (typographyChannelCache.has(id)) return typographyChannelCache.get(id);
    const sightings = own(input.resources[kind], key)?.observations;
    const channelSets = Array.isArray(sightings) ? sightings.map(observation => {
      const source = sourceById.get(observation?.source);
      if (source?.kind !== kind || !source.catalogPath?.startsWith(kind + '/')) return undefined;
      const file = source.catalogPath.slice(kind.length + 1);
      if (file === '101 _ Web Typography.json') {
        const name = observation.name;
        if (typeof name !== 'string' || !name.trim()) return undefined;
        return [name.split('/').some(part => /-mobile$/i.test(part.trim())) ? 'MobileWeb' : 'Desktop'] as const;
      }
      return typographyCatalogChannels.get(file);
    }) : [];
    // An unclassified source cannot prove that a resource belongs to another channel.
    const channels = channelSets.length && channelSets.every(Boolean)
      ? platforms.filter(channel => channelSets.some(available => available?.some(platform => platform === channel)))
      : undefined;
    typographyChannelCache.set(id, channels);
    return channels;
  }
  return { dataId, inventoriesComplete, find, replacement, replacementChoices, counterpart, componentExclusion, policy, remediations,
    styleCatalogs: input.styleCatalogs, tokenCatalogs: input.tokenCatalogs,
    typographyChannels,
    styleStatus: (key:string) => own(input.resources.styles,key)?.status,
    tokenStatus: (key:string) => excludedTokens.has(key) ? 'excluded' as const : own(input.resources.tokens,key)?.status,
  };
}

export type OfflineAuditIndex = ReturnType<typeof createOfflineAuditIndex>;
export type ComponentExclusion = (key: string) => ReturnType<OfflineAuditIndex['componentExclusion']>;

export async function readOfflineAuditIndex(value: unknown, guard: () => void,
  onTiming?: (stage:'parse'|'hash'|'index',durationMs:number) => void,
  hashText?: (text:string) => Promise<string>) {
  let started=Date.now();
  const reply = value as { source?: unknown; text?: unknown } | null;
  if (!reply || (reply.source !== 'proxy' && reply.source !== 'repository') ||
    typeof reply.text !== 'string' || reply.text.length > 32 * 1024 * 1024) throw Error('AUDIT_ATHENA_INDEX_INVALID');
  let data;
  try { data = JSON.parse(reply.text); } catch { throw Error('AUDIT_ATHENA_INDEX_INVALID'); }
  const input = data?.payload as OfflineIndexInput | undefined;
  const map = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value);
  if (data?.schema !== 'apollo.embedded-audit.v1' || typeof data.dataId !== 'string' ||
    !/^[a-f0-9]{64}$/.test(data.dataId) || input?.manifest?.schema !== 'apollo.offline-audit-index.v1' ||
    input.manifest.version !== 1 || !map(input.manifest.coverage) || !map(input.components?.rows) ||
    !Array.isArray(input.sources?.sources) || !Array.isArray(input.theming?.pairs) ||
    !map(input.resources?.styles) || !map(input.resources?.tokens) ||
    !Array.isArray(input.styleCatalogs) || !Array.isArray(input.tokenCatalogs)) throw Error('AUDIT_ATHENA_INDEX_INVALID');
  const coverage = platforms.map(platform => {
    const row = input.manifest.coverage[platform];
    if (!row || ![row.expected,row.loaded,row.unclassified].every(n => Number.isSafeInteger(n) && n >= 0) ||
      row.loaded > row.expected || !Array.isArray(row.gaps)) throw Error('AUDIT_ATHENA_INDEX_INVALID');
    return { platform, loaded:row.loaded, expected:row.expected, unclassified:row.unclassified };
  });
  onTiming?.('parse',Date.now()-started);started=Date.now();
  const canonical=JSON.stringify(input);
  guard();
  if (await (hashText?hashText(canonical):sha256Hex(canonical,guard)) !== data.dataId) throw Error('AUDIT_ATHENA_INDEX_INVALID');
  onTiming?.('hash',Date.now()-started);started=Date.now();
  guard();
  try {
    const index = createOfflineAuditIndex(input, data.dataId);
    onTiming?.('index',Date.now()-started);
    const summary = { source:reply.source, dataId:index.dataId, coverage,
      styleCatalogs:input.styleCatalogs.length, tokenCatalogs:input.tokenCatalogs.length };
    return { index, summary };
  } catch { throw Error('AUDIT_ATHENA_INDEX_INVALID'); }
}
