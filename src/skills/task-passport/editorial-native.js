const {boundedRead,parallel} = require('../../document-audit/reads');
const {currentPageTarget} = require('../../canvas-target');
const clean = value => value.replace(/\s+/gu,' ').trim();
const namespace = 'neuroredakciya';
const typeOf = node => node.getSharedPluginData?.(namespace,'type');

function visibleOnPage(node,page) {
  if (!currentPageTarget(node,page.id)) return false;
  for (let current=node;current && current!==page;current=current.parent) {
    if (current.visible===false || current.opacity===0) return false;
  }
  return true;
}

function originalReadApi(api, roots, {reviewer=false,passport,page=api.currentPage,source='selection'}={}) {
  const ids=new Set(roots.map(root=>root.id));
  const wholePage=ids.has(page.id);
  const owned=new Set(['task-passport','text-review-summary','text-review-screen']);
  const inPage=node=>{
    if (!visibleOnPage(node,page)) return false;
    if (wholePage) for (let parent=node;parent && parent!==page;parent=parent.parent) {
      if (owned.has(typeOf(parent))) return false;
    }
    return true;
  };
  const selected=node=>{
    for(let current=node;current && current!==page;current=current.parent) if(ids.has(current.id)) return true;
    return wholePage;
  };
  const passportCandidate=node=>node.type==='FRAME' &&
    (typeOf(node)==='task-passport' || /^Паспорт задачи(?:\s|$)/iu.test(node.name));
  const endpoints=new Set();
  for (const root of roots.filter(node=>!passportCandidate(node))) {
    endpoints.add(root.id);
    for (const node of root.findAll?.(child=>visibleOnPage(child,page)) || []) endpoints.add(node.id);
  }
  const relatedConnector=node=>node.type==='CONNECTOR' &&
    (endpoints.has(node.connectorStart?.endpointNodeId) || endpoints.has(node.connectorEnd?.endpointNodeId));
  const reviewerLink=reviewer && source==='link';
  const cache=new Map();
  const wrap=node=>{
    if(node===page) return view;
    if(!node || (reviewer && !reviewerLink)) return node;
    if(cache.has(node)) return cache.get(node);
    const wrapper=new Proxy(node,{get(target,key) {
      if(key==='parent') return wrap(target.parent);
      if(key==='children' && 'children' in target) return target.children.filter(inPage).map(wrap);
      if(key==='findAll' && 'findAll' in target) return predicate=>target.findAll(child=>
        visibleOnPage(child,page) && predicate(wrap(child))).map(wrap);
      const value=target[key];
      return typeof value==='function' ? value.bind(target) : value;
    }});
    cache.set(node,wrapper);
    return wrapper;
  };
  const view={
    id:page.id,type:'PAGE',name:page.name,parent:null,loadAsync:async()=>{},
    get selection(){return source==='selection' ? roots.map(wrap) : [];},
    children:reviewer ? page.children.filter(node=>visibleOnPage(node,page) && typeOf(node)==='text-review-summary') :
      wholePage ? page.children.filter(inPage).map(wrap) : [],
    findAll:predicate=>page.findAll(node=>
      (relatedConnector(node) || (!reviewerLink && (endpoints.has(node.id) || wholePage)) || (reviewer && passportCandidate(node))) &&
      inPage(node) && predicate(wrap(node))).map(wrap),
  };
  return {
    currentPage:view,root:{children:source==='section-name' ? [view] : []},mixed:api.mixed,
    async getNodeByIdAsync(id) {
      if (wholePage && id===page.id) return view;
      if (passport?.id===id && visibleOnPage(passport,page)) return passport;
      const node=await api.getNodeByIdAsync(id);
      return node && selected(node) && visibleOnPage(node,page) ? wrap(node) : null;
    },
  };
}

async function originalScreens(api,roots,original,page,code,activePage=page) {
  if (!Array.isArray(original.screens) || !original.screens.length ||
      new Set(original.screens.map(screen=>screen.id)).size!==original.screens.length) throw Error(code);
  const scope=new Set(roots.map(root=>root.id));
  const nodes=await Promise.all(original.screens.map(screen=>api.getNodeByIdAsync(screen.id)));
  const inScope=node=>{
    if (!visibleOnPage(node,page)) return false;
    for (let current=node;current && current!==page;current=current.parent) if(scope.has(current.id)) return true;
    return scope.has(page.id);
  };
  if (api.currentPage!==activePage || nodes.some((node,index)=>!inScope(node) || node.id!==original.screens[index].id ||
      !['FRAME','COMPONENT','INSTANCE'].includes(node.type)))
    throw Error(code);
  return nodes;
}

const maxImageSide=1600;
const maxImageBytes=2*1024**2;
const pngSignature=[137,80,78,71,13,10,26,10];
const usableBounds=box=>Number.isFinite(box?.width) && box.width>0 && Number.isFinite(box.height) && box.height>0;

function pngSize(png) {
  if (!(png instanceof Uint8Array) || png.byteLength<33 || !pngSignature.every((byte,i)=>png[i]===byte)) return null;
  const header=new DataView(png.buffer,png.byteOffset,png.byteLength);
  if (header.getUint32(8)!==13 || header.getUint32(12)!==0x49484452) return null; // IHDR
  const width=header.getUint32(16),height=header.getUint32(20);
  return width>0 && height>0 ? {width,height} : null;
}

async function originalImages(api,nodes,guard,{concurrency=2,timeoutMs=12_000,totalBytes=7*maxImageBytes,
  imageBytes=maxImageBytes}={}) {
  const deadline=Date.now()+timeoutMs, screenshots=new Array(nodes.length);
  await parallel(nodes,concurrency,async (node,index)=>{
    guard();
    try {
      let bounds=node.absoluteRenderBounds;
      if (!usableBounds(bounds)) bounds=node.absoluteBoundingBox;
      if (!usableBounds(bounds)) bounds=node;
      if (typeof node.exportAsync!=='function' || !usableBounds(bounds)) {
        screenshots[index]={reason:'Экспорт этого экрана недоступен.'};
        return;
      }
      const imageDeadline=Math.min(deadline,Date.now()+7000);
      const exportPng=value=>boundedRead(()=>node.exportAsync({format:'PNG',constraint:{type:'SCALE',value}}),
        imageDeadline-Date.now(),guard);
      const scale=Math.min(1,maxImageSide/bounds.width,maxImageSide/bounds.height);
      let png=await exportPng(scale),size=pngSize(png);
      if (size) {
        const longestSide=Math.max(size.width,size.height);
        const shrink=Math.min(longestSide>maxImageSide ? (maxImageSide-1)/longestSide : 1,
          png.byteLength>imageBytes ? Math.sqrt(imageBytes/png.byteLength)*0.95 : 1);
        if (shrink<1) { png=await exportPng(scale*shrink);size=pngSize(png); }
      }
      screenshots[index]=!png?.byteLength ? {reason:'Figma вернула пустое изображение.'} :
        !size ? {reason:'Figma вернула некорректный PNG.'} :
        Math.max(size.width,size.height)>maxImageSide ? {reason:'Сторона снимка превышает 1600 пикселей.'} :
        png.byteLength>imageBytes ? {reason:'Снимок превышает 2 МиБ.'} : {png};
    } catch (error) {
      guard();
      screenshots[index]={reason:error?.message==='NATIVE_READ_TIMEOUT' ? 'Экспорт снимка не завершился вовремя.' :
        'Figma не вернула снимок экрана.'};
    }
  });
  guard();
  let total=0;
  return nodes.map((node,index)=>{
    const {png,reason}=screenshots[index];
    if (!png || total+png.byteLength>totalBytes) return {screenId:node.id,status:'unavailable',image:null,
      reason:reason || 'Достигнут общий лимит размера снимков.'};
    total+=png.byteLength;
    return {screenId:node.id,status:'available',image:'data:image/png;base64,'+api.base64Encode(png),reason:null};
  });
}

async function collectPassport(api, roots, collect) {
  const page = api.currentPage;
  const scope = new Set(roots.map(node => node.id));
  const selected = node => {
    for (let current = node; current && current !== page; current = current.parent) {
      if (scope.has(current.id)) return true;
    }
    return false;
  };
  const currentPage = {
    id:page.id,name:page.name,selection:roots,
    // Multi-selection uses the page as a container. Read only selected notes
    // and the connectors the editorial collector checks against those screens.
    findAll:predicate => page.findAll(node => (node.type === 'CONNECTOR' || selected(node)) && predicate(node)),
  };
  const original = JSON.parse(await collect({
    currentPage,mixed:api.mixed,getNodeByIdAsync:id => api.getNodeByIdAsync(id),
  }));
  if (api.currentPage !== page) throw Error('TASK_PASSPORT_STALE');
  if (!original.screens?.length || new Set(original.screens.map(screen => screen.id)).size !== original.screens.length) throw Error('TASK_PASSPORT_SELECTION_REQUIRED');

  const ids = new Map();
  const screens = original.screens.map((screen,index) => {
    const id = 's'+(index+1);
    ids.set(screen.id,id);
    return {id,name:clean(screen.name).slice(0,240) || 'Экран '+(index+1),box:[screen.x,screen.y,screen.w,screen.h],
      texts:screen.texts.map(text => text.t),buttons:Array.from(new Set(screen.buttons.map(button => button.text))),
      components:[]};
  });
  const links = new Map();
  for (const edge of original.edges) {
    const from = ids.get(edge.from) || null, to = ids.get(edge.to) || null;
    if (from === to || (!from || !to) && edge.source !== 'connector-broken') continue;
    const signal = edge.source === 'connector-broken' ? 'connector' : edge.source;
    links.set([from,to,signal].join(':'),{from,to,signal});
  }
  const name = roots.length === 1 ? clean(original.section.name).slice(0,240) : 'Выделение · '+screens.length+' экранов';
  const notes = original.notes.map(note => note.t).filter(Boolean);
  const overflow = notes.splice(notes.length > 40 ? 33 : notes.length);
  for (let index = 0; index < overflow.length; index += 4) notes.push(overflow.slice(index,index+4).join(' · '));
  const snapshot = {name:name || 'Выбранный флоу',screens,links:Array.from(links.values()),notes};
  const key = original.flowIds.slice().sort().join(',');
  return {page,roots,key,screenIds:Array.from(ids.keys()),snapshot,original,fileKey:api.fileKey || null};
}

async function collectOriginalPassport(api,roots,collect,{page=api.currentPage,source='selection'}={}) {
  const activePage=api.currentPage, fileKey=api.fileKey || null;
  const original=JSON.parse(await collect(originalReadApi(api,roots,{page,source}),source==='link' ? roots[0].id : null));
  if (api.currentPage!==activePage || (api.fileKey || null)!==fileKey) throw Error('TASK_PASSPORT_STALE');
  if (!Array.isArray(original.screens)) throw Error('TASK_PASSPORT_SELECTION_REQUIRED');
  const key=roots.map(node=>node.id).sort().join(',');
  if (original.flowIds?.slice().sort().join(',')!==key || original.source!==source) throw Error('TASK_PASSPORT_STALE');
  const nodes=original.screens.length ? await originalScreens(api,roots,original,page,'TASK_PASSPORT_STALE',activePage) : [];
  const name=roots.length===1 ? clean(original.section.name).slice(0,240) : 'Выделение · '+nodes.length+' экранов';
  const snapshot={name:name || 'Выбранный флоу',screens:nodes.map((node,index)=>({id:'s'+(index+1),name:original.screens[index].name}))};
  return {page,fileKey,roots,key,nodes,screenIds:nodes.map(node=>node.id),snapshot,original,source};
}

function passportForRenderer(capture, result) {
  if (result.passport) return result.passport;
  return {
    flowIds:capture.original.flowIds,title:'Паспорт задачи',
    subtitle:[capture.original.page,capture.snapshot.name].filter(Boolean).join(' / '),
    status:'Черновик: дизайнер дополняет и подтверждает',
    sections:result.sections.map(section => ({name:section.title,rows:section.rows.flatMap(row =>
      row.items.map(item => ({label:row.label,source:item.source,
        value:item.value})))})),
  };
}

function fitOriginalPassportHeader(staged) {
  const head=staged.children.find(node=>node.type==='FRAME' && node.name==='Шапка');
  const row=head?.children.find(node=>node.type==='FRAME' && node.name==='Заголовок');
  const title=row?.children.find(node=>node.type==='TEXT');
  const subtitle=head?.children.find(node=>node.type==='TEXT');
  if (!title || !subtitle) return;

  head.layoutSizingHorizontal='FILL';
  row.layoutSizingHorizontal='FILL';
  const lines=[title,subtitle];
  const status=head.children.find(node=>node.type==='FRAME' && node.name==='Статус паспорта');
  const statusText=status?.children.find(node=>node.type==='TEXT');
  if (statusText && status.width>head.width) {
    status.layoutSizingHorizontal='FILL';
    lines.push(statusText);
  }
  for (const line of lines) {
    line.textAutoResize='HEIGHT';
    line.layoutSizingHorizontal='FILL';
  }
}

async function renderPassport(api, capture, result, render, commit) {
  const created = [];
  const {page} = capture;
  const stagePage = {type:'PAGE',children:[],appendChild:node => page.appendChild(node)};
  const roots = new Map(capture.roots.map(node => [node.id,node]));
  const rendererApi = {
    getNodeByIdAsync:async id => {
      const node = roots.get(id);
      if (!node || node.removed) return null;
      if (node===page) return {...stagePage,id:page.id,name:page.name,children:capture.nodes};
      return {id:node.id,type:node.type,name:node.name,absoluteBoundingBox:node.absoluteBoundingBox,parent:stagePage};
    },
    loadFontAsync:font => api.loadFontAsync(font),
    createFrame() {
      const frame = api.createFrame();
      created.push(frame);
      if (created.length === 1) frame.visible = false;
      return frame;
    },
    createText() {
      const text = api.createText();
      created.push(text);
      return text;
    },
  };
  try {
    const output = JSON.parse(await render(rendererApi,passportForRenderer(capture,result)));
    const staged = created[0];
    if (!output.ok || staged?.id !== output.frameId || staged.parent !== page || !staged.children.length) {
      throw Error('TASK_PASSPORT_WRITE_FAILED');
    }
    if (result.passport) fitOriginalPassportHeader(staged);
    return await commit(staged);
  } catch (error) {
    for (const node of created.reverse()) if (!node.removed) node.remove();
    throw error;
  }
}

module.exports = {
  collectPassport,renderPassport,collectOriginalPassport,
  originalReadApi,originalScreens,originalImages,pngSize,visibleOnPage,
};
