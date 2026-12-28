import type { CheckState } from '../create-check-state';
import type { AuditItem, ThemeAuditEntry, WrongChannelTypographyEntry } from '../types/audit';
import type { AuditTraversalContext } from './auditTraversalContext';
import type { AuditSceneSnapshot } from '../source-observation';
import { untimed, type createComponentTimings } from '../component-timings';
import {
  classifyComponentNode,
  type ComponentClassifierDependencies,
} from './componentClassifier';
import { traverseAuditTree } from './auditTreeTraversal';
import {
  auditLocalComponentDependencies,
  classifyLocalComponentDependency,
  extractInstanceSublayerSourceNodeIds,
  resolveLocalComponentDefinition,
} from './localComponentDependencyAudit';
import {
  collectStyleFindings,
  collectDetachedEntry,
  type ResolveGradientToken,
} from './auditViewBuilder';
import { collectDeprecatedStyleUsages } from './deprecatedStyleAudit';
import { getLibraryComponentFreshnessScope } from './libraryComponentFreshness';
import { buildCorporateThemizationEntry } from './themeAudit';
import {
  isWrongChannelComponent,
  type AuditChannel,
} from './channelAudit';
import { isCoreHelpersLibrary, supportsThemizationForChannel } from '../policies/componentAuditPolicy';
import {
  getShellComponentAuditReason,
  isShellComponentAuditExcluded,
  isShellDetachedEntryExcluded,
} from '../policies/shellComponentAuditPolicy';
import { traceAudit } from '../utils/auditInstrumentation';
import { getDetachedLibraryComponentKey } from './detachedComponentSource';
import { findComponent } from '../reference/library';
import { forEachWithConcurrency } from '../utils/promisePool';

export interface AuditTargetCollectorOptions {
  shellAuditEnabled: boolean;
  dependencyConcurrency: number;
}

type IndexedAudit = {
  snapshot?:AuditSceneSnapshot;
  timings?:ReturnType<typeof createComponentTimings>;
  getMainComponent(node:InstanceNode):Promise<ComponentNode|null>;
  isExcludedKey(key:string):boolean;
  classifyComponent(node:SceneNode, definition:ComponentNode|null):Promise<AuditItem>;
  wrongChannel(item:AuditItem):boolean;
  resolveGradientToken?: ResolveGradientToken;
  wrongChannelTypography?(node:TextNode):Promise<WrongChannelTypographyEntry[]>;
  themization(node:SceneNode,item:AuditItem):ThemeAuditEntry|null;
  referenceByKey: typeof import('../reference/library').findComponent;
};
type AuditTargetCollectorDependencies = Pick<ComponentClassifierDependencies,'getComponentKeyCached'|'buildNodeSegments'|'throwIfCancelled'> & {
  getNodeById(nodeId: string): Promise<BaseNode | null>;
} & ({indexed:IndexedAudit}|(ComponentClassifierDependencies & {indexed?:undefined}));

export interface AuditCategoryAggregationOptions {
  wrongChannel: boolean;
  themizationEntry: ThemeAuditEntry | null;
  preset: boolean;
}

export function aggregateAuditComponent(
  checkState: CheckState,
  item: AuditItem,
  options: AuditCategoryAggregationOptions,
): void {
  checkState.totalItems += 1;
  if (
    item.relevance &&
    !(options.wrongChannel && item.relevance === 'current')
  ) {
    checkState.relevanceBuckets[item.relevance].push(item);
  }
  if (item.forcedCategory) {
    return;
  }
  if (options.themizationEntry) {
    checkState.themizationEntries.push(options.themizationEntry);
  }
  if (item.reference && options.wrongChannel) {
    checkState.wrongChannelEntries.push(item);
  }
  if (options.preset) {
    checkState.presetItems.push(item);
  }
}

export async function collectAuditTargets(
  selection: readonly SceneNode[],
  checkState: CheckState,
  selectedChannel: AuditChannel,
  traversalContext: AuditTraversalContext,
  options: AuditTargetCollectorOptions,
  dependencies: AuditTargetCollectorDependencies,
): Promise<void> {
  const {
    dependencyConcurrency,
    shellAuditEnabled,
  } = options;
  const {buildNodeSegments,getComponentKeyCached,getNodeById,throwIfCancelled,indexed} = dependencies;
  const {
    componentKeyCache,
    customStyleOptions: customStyleReasonOptions,
    deprecatedStyleOptions,
    libraryComponentFreshnessChecker,
  } = traversalContext;
  const themizationEnabled = supportsThemizationForChannel(selectedChannel);
  const sourceComponentDefinitions = new Map<string, ComponentNode>();
  const sourceComponentFocusNodeIds = new Map<string, Set<string>>();
  const resolvedFlattenedSourceIds = new Set<string>();
  const flattenedOwners = new Map<string, Promise<ComponentNode | null>>();
  const snapshot=indexed?.snapshot;
  const measure=indexed?.timings?.measure??untimed;
  const measureSync=indexed?.timings?.measureSync??untimed;
  const classify = dependencies.indexed
    ? dependencies.indexed.classifyComponent
    : (node:SceneNode,definition:ComponentNode|null)=>classifyComponentNode(node,definition,traversalContext,dependencies);
  const isNodeVisibleSafe = (candidate: SceneNode): boolean => {
    try {
      if(snapshot)return snapshot.isVisible(candidate);
      return 'visible' in candidate
        ? (candidate as SceneNode & { visible: boolean }).visible !== false
        : true;
    } catch (_error) {
      return false;
    }
  };
  const getChildren=(node:SceneNode)=>snapshot?.getChildren(node)??('children'in node?Array.from(node.children):[]);
  const getMainComponent=async(node:SceneNode)=>node.type==='INSTANCE'
    ? await (indexed?indexed.getMainComponent(node):node.getMainComponentAsync())
    : null;
  const isExcludedKey=indexed?.isExcludedKey ?? (key=>isCoreHelpersLibrary(findComponent(key)?.source));
  const skipLegacyShell=!indexed&&!shellAuditEnabled;
  const directKey=(node:SceneNode)=>node.type==='COMPONENT'||node.type==='COMPONENT_SET'
    ? node.key : getDetachedLibraryComponentKey(node);
  type SourceRegistration = {node:SceneNode;owner:ComponentNode|null;flattenedId?:string};
  const deferredSources:SourceRegistration[]=[];
  async function readFlattenedSource(source:SourceRegistration){
    for(const sourceId of extractInstanceSublayerSourceNodeIds(source.node.id)){
      throwIfCancelled();
      let pending=flattenedOwners.get(sourceId);
      if(!pending){
        pending=getNodeById(sourceId).catch(()=>null).then(node=>node?findLocalComponentAncestor(node):null);
        flattenedOwners.set(sourceId,pending);
      }
      const owner=await pending;throwIfCancelled();
      if(owner){source.owner=owner;source.flattenedId=sourceId;return;}
    }
  }
  function registerSource({node,owner,flattenedId}:SourceRegistration){
    if(!owner||flattenedId&&resolvedFlattenedSourceIds.has(flattenedId))return;
    registerComponentDefinition(sourceComponentDefinitions,sourceComponentFocusNodeIds,owner,node.id);
    if(flattenedId){
      resolvedFlattenedSourceIds.add(flattenedId);
      traceAudit('flattened-local-component-source-resolved',{
        renderedNodeId:node.id,renderedNodeName:node.name,sourceNodeId:flattenedId,
        ownerComponentId:owner.id,ownerComponentName:owner.name,
      });
    }
  }

  await measure('renderedTree',()=>traverseAuditTree(selection, {
    throwIfCancelled,
    timings: indexed?.timings,
    prepareNodes:snapshot?.prepareNodes,
    isVisible: isNodeVisibleSafe,
    getChildren,
    visit: async (node) => {
      if(!snapshot?.shouldSkipShared){
        const key=node.type!=='INSTANCE' ? directKey(node)
          : indexed ? (await getMainComponent(node))?.key : componentKeyCache.get(node.id);
        if(key&&isExcludedKey(key))return {skipChildren:true};
      }
      const nodeIsComponent = measureSync('visitNodeRegistration', () => {
        traversalContext.sceneNodeById.set(node.id, node);
        return node.type === 'INSTANCE' || node.type === 'COMPONENT';
      });

      if (nodeIsComponent) {
        const freshnessScope = measureSync('visitFreshnessScope', () => getLibraryComponentFreshnessScope(node));
        const localDefinition = await measure('resolveLocalDefinition',()=>resolveLocalComponentDefinition<
          SceneNode,
          ComponentNode
        >(node, {
          getNodeType: (candidate) => candidate.type,
          getMainComponent,
          isRemoteComponent: (component) => component.remote,
        }));
        if (localDefinition) {
          measureSync('visitLocalDefinitionRegistration', () => {
            const source={node,owner:localDefinition};
            if(snapshot)deferredSources.push(source);else registerSource(source);
          });
        }

        const item = await measure('classifyComponent',()=>classify(node,localDefinition));
        measureSync('visitGuard', throwIfCancelled);

        if (!indexed && isCoreHelpersLibrary(item.reference?.source)) return {skipChildren:true};
        if (item.isLocal) {
          checkState.localLibraryItems.push(item);
        }

        if (
          node.type === 'INSTANCE' &&
          freshnessScope === 'instance-sublayer'
        ) {
          const source={node,owner:null};
          if(snapshot)deferredSources.push(source);
          else{
            await measure('resolveFlattenedSource',()=>readFlattenedSource(source));
            registerSource(source);
          }
        }

        const skipChildren = measureSync('visitComponentGrouping', () => {
          if (skipLegacyShell && isShellComponentAuditExcluded(item)) {
            traceAudit('shell-subtree-skipped', {
              nodeId: node.id,
              nodeName: node.name,
              libraryName: item.librarySource ?? null,
              componentName:
                item.reference?.displayName ?? item.reference?.name ?? item.name,
              categoryDecision: 'skipped-check',
              matchedRule: 'shell-audit-disabled',
              property: null,
              expected: null,
              actual: null,
              reason: getShellComponentAuditReason(item),
            });
            return true;
          }

          const subtreeForcedCategory = item.forcedCategory ?? null;

          const wrongChannel =
            item.reference != null && (indexed ? indexed.wrongChannel(item) : isWrongChannelComponent(item.reference, selectedChannel));
          const themizationEntry =
            !subtreeForcedCategory && item.reference && themizationEnabled
              ? indexed ? indexed.themization(node,item) : buildCorporateThemizationEntry(node, item.reference)
              : null;
          aggregateAuditComponent(checkState, item, {
            wrongChannel,
            themizationEntry,
            preset: !subtreeForcedCategory && isPresetCandidate(item),
          });

          if (subtreeForcedCategory) {
            traceAudit('category-subtree-skipped', {
              nodeId: node.id,
              nodeName: node.name,
              libraryName: item.librarySource ?? null,
              componentName:
                item.reference?.displayName ?? item.reference?.name ?? item.name,
              categoryDecision: subtreeForcedCategory,
              matchedRule: subtreeForcedCategory,
              property: null,
              expected: null,
              actual: null,
              reason:
                item.forcedCategoryReason ??
                'component subtree is excluded from deep audit by policy',
            });
          }
          return Boolean(subtreeForcedCategory);
        });
        if (skipChildren) return { skipChildren: true };
      }

      const skipDetachedChildren = measureSync('visitDetached', () => {
        if (node.type !== 'FRAME' && node.type !== 'GROUP') return false;
        const item = collectDetachedEntry(node,indexed?.referenceByKey);

        if (item) {
          if (skipLegacyShell && isShellDetachedEntryExcluded(item)) {
            traceAudit('shell-detached-subtree-skipped', {
              nodeId: node.id,
              nodeName: node.name,
              libraryName: item.libraryName,
              componentName: item.componentName,
              componentKey: item.componentKey,
              categoryDecision: 'skipped-check',
              matchedRule: 'shell-audit-disabled',
              property: null,
              expected: null,
              actual: null,
              reason: `detached component ${item.componentName ?? item.componentKey} is excluded by Apollo shell settings`,
            });
            return true;
          }

          checkState.detachedEntries.push(item);
        }
        return false;
      });
      if (skipDetachedChildren) return { skipChildren: true };

      if (node.type !== 'SECTION') {
        const { custom, deprecatedGradient, gradientFields } = await measure('customStyles', async () => {
          if (node.type === 'TEXT' && indexed?.wrongChannelTypography) {
            const findings = await indexed.wrongChannelTypography(node);
            checkState.wrongChannelTypographyEntries.push(...findings);
          }
          return collectStyleFindings(node, customStyleReasonOptions, indexed?.resolveGradientToken);
        });
        const deprecatedStyleEntries = await measure('deprecatedStyles',()=>collectDeprecatedStyleUsages(
          node,
          deprecatedStyleOptions,
          gradientFields,
        ));

        measureSync('visitStyleGrouping', () => {
          checkState.customStyleEntries.push(...custom);
          checkState.deprecatedStyleEntries.push(...deprecatedStyleEntries, ...deprecatedGradient);
        });
      }
    },
  }));

  if(snapshot){
    await forEachWithConcurrency(deferredSources.filter(source=>!source.owner),dependencyConcurrency,
      source=>measure('resolveFlattenedSource',()=>readFlattenedSource(source)));
    throwIfCancelled();
    // Parallel completion must not change which occurrence represents a source.
    for(const source of deferredSources)registerSource(source);
  }

  const localDependencyResult = await measure('localDependencies',()=>auditLocalComponentDependencies<
    SceneNode,
    ComponentNode
  >(
    Array.from(sourceComponentDefinitions.values()),
    checkState.relevanceBuckets.current,
    checkState.relevanceBuckets.update,
    {
      getNodeId: (node) => node.id,
      getNodeType: (node) => node.type,
      getChildren:node=>{
        const key=directKey(node);
        return key&&isExcludedKey(key)?[]:getChildren(node);
      },
      getMainComponent:async node=>{
        const main=await getMainComponent(node);
        return main&&isExcludedKey(main.key)?null:main;
      },
      isRemoteComponent: (component) => component.remote,
      isVisible: isNodeVisibleSafe,
      componentFocusNodeIds: sourceComponentFocusNodeIds,
      getComponentIdentity: getComponentDefinitionIdentity,
      classifyDependency: async (
        node,
        owner,
        focusNodeIds,
        observedComponentKeys,
      ) =>
        classifyLocalComponentDependency(
          node as InstanceNode,
          owner,
          {
            componentKeyCache,
            referenceByKey:indexed?.referenceByKey,
            freshnessChecker: libraryComponentFreshnessChecker,
            observedComponentKeys,
            focusNodeIds,
            getComponentKeyCached,
            buildNodeSegments,
            throwIfCancelled,
          },
        ),
      shouldExclude: (item) =>
        skipLegacyShell && isShellComponentAuditExcluded(item),
      freshnessChecker: libraryComponentFreshnessChecker,
      dependencyConcurrency,
      throwIfCancelled,
    },
  ));
  checkState.relevanceBuckets.current = localDependencyResult.currentItems;
  checkState.relevanceBuckets.update = localDependencyResult.updateItems;
}

function getComponentDefinitionIdentity(component: ComponentNode): string {
  const componentKey = component.key.trim();
  return componentKey ? `key:${componentKey}` : `id:${component.id}`;
}

function registerComponentDefinition(
  definitions: Map<string, ComponentNode>,
  focusNodeIds: Map<string, Set<string>>,
  component: ComponentNode,
  focusNodeId: string,
): void {
  const identity = getComponentDefinitionIdentity(component);
  definitions.set(identity, component);
  const occurrences = focusNodeIds.get(identity) ?? new Set<string>();
  occurrences.add(focusNodeId);
  focusNodeIds.set(identity, occurrences);
}

function findLocalComponentAncestor(node: BaseNode): ComponentNode | null {
  let current: BaseNode | null = node.parent;
  while (current) {
    if (current.type === 'COMPONENT') {
      return current.remote ? null : current;
    }
    current = current.parent;
  }
  return null;
}

function isPresetCandidate(item: AuditItem): boolean {
  if (item.nodeType !== 'INSTANCE' || !item.reference) {
    return false;
  }
  if (item.reference.displayName?.includes('🔒')) {
    return true;
  }
  return (item.reference.names ?? []).some((name) => name.includes('🔒'));
}
