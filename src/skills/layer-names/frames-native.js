const p = require('./protocol');
const {MAX_SCOPE} = require('./batch-protocol');
const {pngSize} = require('../task-passport/editorial-native');

function considerHeading(screen, node, row, caption, offsetY) {
  if (!/\p{L}/u.test(caption) || /^(?:(?:шаг|step)\s*\d+|[\d\s.,]+\s*(?:руб\.?|rub)$)/iu.test(caption)) return;
  const frame=screen.bounds, box=node.absoluteBoundingBox;
  if (frame && box && (box.y+box.height<=frame.y || box.y>=frame.y+frame.height ||
    box.x+box.width<=frame.x || box.x>=frame.x+frame.width)) return;
  // Nested instances have their own local origin. Compare all titles in screen coordinates.
  row.headingY=Math.max(0,frame && box ? box.y-frame.y : offsetY);
  // Halve the weight after one screen height, capped for long scrolling pages.
  const span=Math.max(1,Math.min(screen.detail.height,1024));
  const rank=Math.max(1,row.fontSize)/(1+row.headingY/span);
  const marked=row.role==='heading' || /(^|[ /_.-])(h[123]|heading|title|заголовок)([ /_.-]|$)/iu.test(node.name);
  if (rank>screen.rank || (rank===screen.rank && marked && !screen.marked)) {
    screen.detail.heading=caption;
    screen.rank=rank;
    screen.marked=marked;
  }
}

// A section/group can contain screens. Once inside a screen, descendants
// provide evidence only. Never turn a layout frame into a second rename target.
function collectFrames(api, roots, hash, fact) {
  if (!roots.length || roots.length > 100) throw Error('Выдели до 100 фреймов, групп или секций.');
  const facts = [], handles = new Map(), nodes = [], details = [], deadline = Date.now() + 3000;
  const rootIds=roots.map(n=>n.id);
  function visit(node, screen, inControl=false, parentY=0) {
    if (handles.has(node.id)) return '';
    if (handles.size >= MAX_SCOPE || Date.now() > deadline) throw Error('Слишком много слоёв. Выдели меньше фреймов.');
    const row = fact(node, hash, true);
    handles.set(node.id, node);
    facts.push(row);
    if (node.opacity === 0 || node.visible === false || node.locked || ['COMPONENT','COMPONENT_SET','SLOT'].includes(node.type)) return '';
    const role='role' in node ? node.role : null;
    const control = !!screen && (['button','link'].includes(role) || /button|btn|кнопк|action|ссылк|link|cta/iu.test(node.name));
    const offsetY=screen ? parentY+(row.y || 0) : 0;
    if (!screen) {
      if (row.protection) return '';
      if (node.type === 'FRAME') {
        if (nodes.length >= p.MAX_CANDIDATES) throw Error('Выдели не больше 300 фреймов за один раз.');
        nodes.push({nodeId:node.id,type:node.type,parentId:row.parentId,oldName:node.name,path:'',texts:[]});
        const detail={width:node.width,height:node.height,heading:'',actions:[]};
        screen={detail,bounds:node.absoluteBoundingBox,rank:-1,marked:false};
        details.push(detail);
      } else if (!['SECTION','GROUP'].includes(node.type)) return '';
    }
    let caption = '';
    if (screen) {
      row.role = role;
      if (node.type === 'TEXT') {
        const size=typeof node.fontSize==='number' ? node.fontSize : node.characters.length ? node.getRangeFontSize?.(0,1) : 0;
        row.fontSize=typeof size==='number' ? size : 0;
        const text = node.characters.trim().replace(/\s+/gu,' ');
        if (text.length <= 120) caption = text;
        if (!inControl && !control) considerHeading(screen,node,row,caption,offsetY);
      }
    }
    for (const child of node.children || []) {
      const text = visit(child, screen, inControl || control, offsetY);
      if (!caption) caption = text;
    }
    if (control && caption && screen.detail.actions.length < 8 && !screen.detail.actions.includes(caption)) screen.detail.actions.push(caption);
    return caption;
  }
  for (const root of roots) {
    let page = root, blocked = false;
    while (page && page.type !== 'PAGE') {
      if (page.opacity === 0 || page.type === 'SLOT') blocked = true;
      page = page.parent;
    }
    if (page?.id !== api.currentPage.id || root.removed) throw Error('Страница изменилась. Повтори проверку.');
    if (!blocked) visit(root, null);
  }
  if (!nodes.length) throw Error('Нет доступных фреймов. Выдели фрейм, группу или секцию без блокировки.');
  const payload = {schemaVersion:p.SCHEMA,snapshotId:hash(['frames',facts]),pageId:api.currentPage.id,
    rootIds,scopeName:'Фреймы',nodes,observedCount:nodes.length,skippedCount:0};
  if (!p.snapshotValid(payload)) throw Error('Не удалось прочитать фреймы. Проверь длину названий.');
  return {payload,details,facts,handles};
}

// Same budget as Front Review, including room for base64 and text in the 24 MiB request.
async function frameImage(api, capture, {snapshotId,nodeId,count}, checkSelection, protection) {
  const {payload,details,handles}=capture;
  const index=payload.nodes.findIndex(n=>n.nodeId===nodeId);
  if (!details || snapshotId!==payload.snapshotId || index<0 || !Number.isInteger(count) || count<1 || count>details.length)
    throw Error('Снимок недоступен. Повтори проверку фреймов.');
  const node=handles.get(nodeId), {width,height}=details[index];
  function check() {
    checkSelection();
    if (node.removed || node.type!=='FRAME' || protection(node,true) || node.width!==width || node.height!==height ||
      node.name!==payload.nodes[index].oldName || node.parent?.id!==payload.nodes[index].parentId)
      throw Error('Фрейм изменился. Повтори проверку.');
    let parent=node, selected=false;
    while (parent && parent.type!=='PAGE') {
      if (parent.opacity===0 || parent.type==='SLOT') throw Error('Фрейм недоступен. Повтори проверку.');
      if (payload.rootIds.includes(parent.id)) selected=true;
      parent=parent.parent;
    }
    if (!selected || parent?.id!==payload.pageId) throw Error('Выделение изменилось. Повтори проверку.');
  }
  const limit=Math.min(2*1024*1024,Math.floor(17*1024*1024/count));
  let scale=Math.min(1,1600/Math.max(width,height));
  for (let attempt=0;attempt<4;attempt++) {
    check();
    let png;
    try { png=await node.exportAsync({format:'PNG',constraint:{type:'SCALE',value:scale},useAbsoluteBounds:true}); }
    catch (_) { break; }
    check();
    const size=pngSize(png);
    if (!size || png[24]!==8 || ![2,6].includes(png[25]) || png[28]!==0) break;
    const longest=Math.max(size.width,size.height);
    if (longest<=1600 && png.length<=limit)
      return {snapshotId,nodeId,url:'data:image/png;base64,'+api.base64Encode(png)};
    scale*=.9*Math.min(1600/longest,Math.sqrt(limit/png.length));
  }
  throw Error('Не удалось подготовить PNG. Выбери «Только текст» или повтори проверку.');
}
module.exports = {collectFrames,frameImage};
