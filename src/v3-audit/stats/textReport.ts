import type {
  ApolloStatsReport,
  ApolloTextAuditReport,
  ApolloTextComponentContext,
  ApolloTextFact,
  ApolloTextScope,
} from './types';
import { createCooperativeYield } from '../utils/promisePool';
import type { AuditSceneSnapshot } from '../source-observation';
const { collectTexts } = require('../ux-writer-original-collector');
const { createCaptureDiagnostics } = require('../capture-failure');

type ResolveComponentKey = (node: SceneNode) => Promise<string | null>;
export type TextFrameScope={scopeNodeId:string;collected:number;included:number;excludedNodeIds:string[];uncertainGeometry:Array<{nodeId:string;reason:string}>};
export type TextReadTimings={dataRequestMs?:number;originalCollectionMs?:number;componentContextMs?:number;totalCaptureMs?:number;operations?:Record<string,{count:number;totalMs:number;maxMs:number;nodeId:string|null}>};

export async function collectApolloTextFacts(
  roots: readonly SceneNode[],
  resolveNodePath: (node: SceneNode) => string,
  resolveComponentKey: ResolveComponentKey,
  throwIfCancelled: () => void = () => {},
  snapshot?:AuditSceneSnapshot,
  scopes?: ApolloTextScope[],
  useOriginalCollector = false,
  frameTextScopes?:TextFrameScope[],
  timings?:TextReadTimings,
): Promise<ApolloTextFact[]> {
  const facts: ApolloTextFact[] = [];
  const checkpoint = createCooperativeYield(throwIfCancelled);
  const reads = createCaptureDiagnostics(timings?(timings.operations??={}):undefined);

  const seen = new Set<string>();
  const identities = new Map<string, Promise<{key: string | null; name: string}>>();
  const duplicateChildNames = new Map<string, Set<string>>();
  function frameBounds(node:SceneNode,scope:TextFrameScope){
    try{
      const box=node.absoluteBoundingBox;
      if(box&&['x','y','width','height'].every(key=>Number.isFinite(box[key as keyof Rect]))&&box.width>0&&box.height>0)return box;
      scope.uncertainGeometry.push({nodeId:node.id,reason:box?'bounds-invalid':'bounds-unavailable'});
    }catch{scope.uncertainGeometry.push({nodeId:node.id,reason:'bounds-read-failed'});}
    return null;
  }

  function readComponentPath(node: TextNode, rootId: string): ApolloTextFact['componentPath'] {
    const path: NonNullable<ApolloTextFact['componentPath']> = [];
    for (let current: BaseNode | null = node; current; current = current.parent) {
      if (current.id === rootId) {
        path.push({ nodeId: current.id, name: current.name, uniqueName: true });
        return path.reverse();
      }
      const parent: (BaseNode & ChildrenMixin) | null = current.parent;
      if (!parent || parent.type === 'DOCUMENT' || parent.type === 'PAGE') return;
      let duplicates = duplicateChildNames.get(parent.id);
      if (!duplicates) {
        duplicates = new Set<string>();
        const names = new Set<string>();
        for (const name of snapshot?.getChildNames(parent) ?? parent.children.map(child => child.name)) {
          if (names.has(name)) duplicates.add(name);
          names.add(name);
        }
        duplicateChildNames.set(parent.id, duplicates);
      }
      path.push({ nodeId: current.id, name: current.name, uniqueName: !duplicates.has(current.name) });
    }
  }

  function identity(node: SceneNode): Promise<{key: string | null; name: string}> {
    if (!scopes) return resolveComponentKey(node).then(key => ({key, name: node.name}));
    let existing = identities.get(node.id);
    if (!existing) {
      existing = (async () => {
        let main:ComponentNode|null=null;
        try {
          main = node.type === 'INSTANCE' ? await reads.readAsync('read-main-component',node.id,()=>snapshot?.getMainComponent(node) ?? node.getMainComponentAsync())
            : node.type === 'COMPONENT' ? node : null;
        } catch(error) {
          throwIfCancelled();
          // The original collector keeps readable text when its main component is unavailable.
          if(!useOriginalCollector)throw error;
        }
        throwIfCancelled();
        return reads.read('read-component-identity',node.id,()=>({key: main?.key ?? null, name: main?.parent?.type === 'COMPONENT_SET' ? main.parent.name : main?.name ?? node.name}));
      })();
      identities.set(node.id, existing);
    }
    return existing;
  }

  async function recordText(node:TextNode,opacity:number,scope?:ApolloTextScope,original?:{layer:string;text:string;x:number;y:number}) {
      const ancestors = await collectComponentContexts(node, identity, useOriginalCollector);
      throwIfCancelled();
      if(original&&scope){
        const root=roots.find(root=>root.id===scope.nodeId);
        if(!root)throw Error('AUDIT_SOURCE_CHANGED');
        snapshot?.observeTextRead?.(node,root,{layer:original.layer,text:original.text,x:original.x,y:original.y,opacity});
      }
      const fact: ApolloTextFact = {
        node: {
          id: node.id,
          name: original ? original.layer : node.name,
          type: node.type,
          pageName: reads.read('read-text-path',node.id,()=>getPageName(node)),
          path: reads.read('read-text-path',node.id,()=>resolveNodePath(node)),
          visible: true,
          ancestorNodeIds: ancestors.map((context) => context.nodeId),
        },
        text: original ? original.text : snapshot?snapshot.getText(node):node.characters,
        owner: ancestors.length ? ancestors[ancestors.length - 1] : null,
        ancestors,
        documentOrder: facts.length,
      };
      if (original && Number.isFinite(original.x) && Number.isFinite(original.y)) {
        fact.x=original.x;
        fact.y=original.y;
      }
      if (scope) {
        fact.scopeNodeId = scope.nodeId;
        fact.effectiveOpacity = opacity;
        if (ancestors.length) fact.componentPath = reads.read('read-component-path',node.id,()=>readComponentPath(node, ancestors[0].nodeId));
        seen.add(node.id);
      }
      facts.push(fact);
  }

  async function visit(node: SceneNode, inheritedVisible: boolean, inheritedOpacity: number, scope?: ApolloTextScope): Promise<void> {
    await checkpoint();
    const visible = inheritedVisible && (snapshot?snapshot.isVisible(node):node.visible!==false);
    if (!visible) return;
    const opacity = inheritedOpacity * ('opacity' in node && typeof node.opacity === 'number' ? node.opacity : 1);
    if (scope && node.id !== scope.nodeId && node.type !== 'TEXT' && /overlay|scrim|затемнен|оверлей/i.test(node.name) && opacity > 0) scope.overlay = true;

    if (node.type === 'TEXT' && (!scope || !seen.has(node.id))) await recordText(node,opacity,scope);

    for (const child of snapshot?.getChildren(node)??('children'in node?node.children:[])) {
      await visit(child, visible, opacity, scope);
    }
  }

  if(useOriginalCollector) {
    if(!scopes || roots.some(root=>!('findAll'in root)||typeof root.findAll!=='function'))throw Error('AUDIT_SELECTION_REQUIRED');
    const selected=new Map(roots.map(root=>[root.id,root]));
    const facades=new WeakMap<BaseNode,any>();
    function facade(node:BaseNode|null):any {
      if(!node)return null;
      const existing=facades.get(node);if(existing)return existing;
      const native:any=node,id=reads.read('read-id',null,()=>node.id);
      // Intercept the original script's reads without editing it or reading extra fields.
      const view={
        get id(){return id;},
        get type(){return reads.read('read-type',id,()=>native.type);},
        get name(){return reads.read('read-name',id,()=>native.name);},
        get parent(){return facade(reads.read('read-parent',id,()=>native.parent));},
        get visible(){return reads.read('read-visible',id,()=>native.visible);},
        get opacity(){return reads.read('read-opacity',id,()=>native.opacity);},
        get width(){return reads.read('read-width',id,()=>native.width);},
        get characters(){return reads.read('read-characters',id,()=>native.characters);},
        get absoluteTransform(){return reads.read('read-absolute-transform',id,()=>native.absoluteTransform);},
        async getMainComponentAsync(){return facade(await reads.readAsync('read-main-component',id,()=>native.getMainComponentAsync()));},
        findAll(predicate:(node:SceneNode)=>boolean){
          throwIfCancelled();
          const observed=(child:SceneNode)=>predicate(facade(child));
          const matches:SceneNode[]=reads.read('find-nodes',id,()=>native.findAll(observed));
          reads.read('observe-query',id,()=>snapshot?.observeTextQuery?.(node as SceneNode,observed,matches));
          throwIfCancelled();return matches.map(child=>facade(child));
        },
      };
      facades.set(node,view);return view;
    }
    throwIfCancelled();
    let result;
    const originalStarted=Date.now();
    try {
      result=JSON.parse(await collectTexts({async getNodeByIdAsync(id:string){
        throwIfCancelled();return facade(selected.get(id)??null);
      }},roots.map(root=>root.id)));
    }catch(error){throw reads.fail(error);}finally{if(timings)timings.originalCollectionMs=Math.max(0,Date.now()-originalStarted);}
    throwIfCancelled();
    const contextStarted=Date.now();
    try{
    for(const screen of result.screens) {
      const root=selected.get(screen.id);
      if(!root||root.name!==screen.name||Math.round(root.width)!==screen.width)throw Error('AUDIT_SOURCE_CHANGED');
      const scope:ApolloTextScope={nodeId:screen.id,name:screen.name,width:screen.width,overlay:screen.overlay};
      scopes.push(scope);
      const filter:TextFrameScope={scopeNodeId:screen.id,collected:screen.texts.length,included:0,excludedNodeIds:[],uncertainGeometry:[]};
      const area=frameBounds(root,filter);
      frameTextScopes?.push(filter);
      for(const row of screen.texts) {
        await checkpoint();
        if(seen.has(row.node))continue;
        const node=await reads.readAsync('resolve-text-node',row.node,()=>figma.getNodeByIdAsync(row.node));
        throwIfCancelled();
        if(!node||node.type!=='TEXT'||node.removed)throw Error('AUDIT_SOURCE_CHANGED');
        const box=area?frameBounds(node,filter):null;
        if(area&&box&&(box.x+box.width<=area.x||box.x>=area.x+area.width||box.y+box.height<=area.y||box.y>=area.y+area.height)){
          filter.excludedNodeIds.push(row.node);continue;
        }
        await reads.readAsync('enrich-text',row.node,()=>recordText(node,row.opacity,scope,row));
        filter.included++;
      }
    }
    throwIfCancelled();
    return facts;
    }finally{if(timings)timings.componentContextMs=Math.max(0,Date.now()-contextStarted);}
  }

  for (const root of roots) {
    let scope: ApolloTextScope | undefined;
    let visible = true;
    let opacity = 1;
    if (scopes) {
      scope = {nodeId: root.id, name: root.name, width: root.width, overlay: false};
      scopes.push(scope);
      for (let parent = root.parent; parent && parent.type !== 'PAGE' && parent.type !== 'DOCUMENT'; parent = parent.parent) {
        if ('visible' in parent && parent.visible === false) visible = false;
        if ('opacity' in parent && typeof parent.opacity === 'number') opacity *= parent.opacity;
      }
    }
    await visit(root, visible, opacity, scope);
  }
  throwIfCancelled();
  return facts;
}

export function buildApolloTextAuditReport(
  report: Pick<ApolloStatsReport,'reportId'|'generatedAt'|'suggestedFileName'|'user'|'plugin'|'figma'|'scan'>,
  texts: ApolloTextFact[],
): ApolloTextAuditReport {
  return {
    schemaVersion: 1,
    reportKind: 'apollo-text-audit-report',
    reportId: `${report.reportId}:texts`,
    sourceReportId: report.reportId,
    generatedAt: report.generatedAt,
    suggestedFileName: toTextReportFileName(report.suggestedFileName),
    user: report.user,
    plugin: report.plugin,
    figma: report.figma,
    scan: report.scan,
    summary: {
      scannedTextNodes: texts.length,
    },
    facts: { texts },
  };
}

async function collectComponentContexts(
  node: SceneNode,
  resolveIdentity: (node: SceneNode) => Promise<{key: string | null; name: string}>,
  allowUnreadableProperties = false,
): Promise<ApolloTextComponentContext[]> {
  const contextNodes: SceneNode[] = [];
  let cursor: BaseNode | null = node.parent;
  while (cursor && cursor.type !== 'PAGE' && cursor.type !== 'DOCUMENT') {
    if (cursor.type === 'INSTANCE' || cursor.type === 'COMPONENT') {
      contextNodes.unshift(cursor);
    }
    cursor = cursor.parent;
  }

  return Promise.all(contextNodes.map(async contextNode => {
    const component = await resolveIdentity(contextNode);
    return {
      nodeId: contextNode.id,
      name: contextNode.name,
      componentName: component.name,
      componentKey: component.key,
      variantProperties: readVariantProperties(contextNode, allowUnreadableProperties),
    };
  }));
}

function readVariantProperties(node: SceneNode, allowUnreadableProperties: boolean): Record<string, string> | null {
  const result: Record<string, string> = {};
  try {
    if (node.type === 'INSTANCE') {
      for (const [name, property] of Object.entries(node.componentProperties)) {
        result[name] = String(property.value);
      }
    } else if ('variantProperties' in node && node.variantProperties) {
      for (const [name, value] of Object.entries(node.variantProperties)) {
        result[name] = String(value);
      }
    }
    return result;
  } catch (error) {
    if (!allowUnreadableProperties) throw error;
    return null;
  }
}

function getPageName(node: BaseNode): string {
  let cursor: BaseNode | null = node;
  while (cursor && cursor.type !== 'PAGE') cursor = cursor.parent;
  return cursor?.type === 'PAGE' ? cursor.name : '';
}

function toTextReportFileName(value: string): string {
  return value.endsWith('.json')
    ? `${value.slice(0, -5)}_texts.json`
    : `${value}_texts.json`;
}
