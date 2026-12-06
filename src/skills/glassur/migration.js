/* Executes only audited recipes. Unknown content is a review case, never a blind swap. */
function createGlassyMigration(figma, catalog, loadTarget, planning = require('./recipe-helpers'), {guard=()=>{}}={}) {
  figma.skipInvisibleInstanceChildren = false;
  const appearance=(typeof createGlassyAppearance==='function'?createGlassyAppearance:require('./appearance.js').createGlassyAppearance)(figma,catalog.appearance);
  const owners=new Map(),families=new Map(catalog.targets.map(s=>[s.id,s])),dependencies=new Map(catalog.dependencies.map(s=>[s.key,s])),loadedFonts=new Map(),masterInstances=new Map();
  for(const s of [...catalog.targets,...catalog.sources,...catalog.dependencies,...catalog.legacyDependencies])for(const v of s.variants)owners.set(v.key,s.key);
  const sheetsDisabled=catalog.features?.sheetMigration===false;
  const K = {
    oldAlphabet: '95ffaa49bddc6d71ca5e1de1de446e68601bafd6', oldNumeric: '61582de5fcbb3d5957921d5b89948f68821782a2',
    oldPunctuation: '1bde21f3f1cc8aad47ae43e8f64c99144fede000', oldTop: 'd44d67ccd8b9dede4c1a88753739342f25de1f40', oldReturn: '1c915c09fdb1a1cfbc5948d617e343549aadd4eb',
    alphabet: 'c2199563feff292a24a2263b9b501761ca2b4ef4', nativeAlphabet:'6a03baf34c847d267a69d34ebbac17bbb93fa280', top: 'd8f5ee5e048fbd524b85ed76e4a563c0574bec84', return: '4a4f181b5ed7203187270e2ffd7897eeae16d619',
    selected: '972bb4d2cb46d8165cb51db9014581d16bb8b5de', option: '2aad30340f93975c14487417fe2bc576a64ba473', segment: '1620e7bc66e08b907f135afe7c5f0e7418509b9f',
    oldNavSegment:'973aff90a5fc1435ba15fd6b967441d91b5ec8c0',alertGroup:'5bbf374361c1d1bf03b416b288b8282a6164d9be',alertField:'0f5c7e87fbf6c63a49242c71723f88a01b3a25e7',fieldContent:'4dd3a90ca4d128af1d4b8b9841554773264550cc',tabs:'3d9cbccb05b61dcdc947894c476258fea9fbcad0',navButtons:'073805588c8cb337545c17845bfa1ea9cee3170b',segments:'c22853a9141da109b05e3192650dc91a5be6f4e4'
  };
  const value = props => Object.fromEntries(Object.entries(props || {}).map(([k,v]) => [k, v && typeof v === 'object' && 'value' in v ? v.value : v]));
  const compositeHeader=(typeof createGlassyNavbarHeader==='function'?createGlassyNavbarHeader:require('./navbar-header.js').createGlassyNavbarHeader)();
  let resultScreen;
  function resultRecipe(){return resultScreen||(resultScreen=(typeof createGlassyResultScreen==='function'?createGlassyResultScreen:require('./result-screen.js').createGlassyResultScreen)(figma,catalog.resultScreen,{identity,fonts,guard,rule:catalog.scope.resultScreen}));}
  const sheetRecipe=()=>{throw Error('Перенос шторок отключён');};
  let footer;const footerRecipe=()=>footer||(footer=require('./blur-footer').createGlassyBlurFooter(figma,catalog,{guard}));
  function fail(code, message) { const e = new Error(message); e.code = code; throw e; }
  function requireThat(ok, code, message) { if (!ok) fail(code, message); }
  function descendants(root) { const all = []; function visit(n) { for (const c of n.children || []) { all.push(c); visit(c); } } visit(root); return all; }
  function visible(n, root) { for (let p = n; p && p !== root; p = p.parent) if (p.visible === false || p.opacity === 0) return false; return true; }
  async function identity(n) { const m = await n.getMainComponentAsync(); guard(); return { mainKey: m?.key || null, setKey: m?.parent?.type === 'COMPONENT_SET' ? m.parent.key : owners.get(m?.key) || m?.key || null }; }
  function typed(root,type){return root.findAllWithCriteria?root.findAllWithCriteria({types:[type]}):descendants(root).filter(n=>n.type===type);}
  async function instances(root) {
    const result = [], nodes=typed(root,'INSTANCE');
    for(let i=0;i<nodes.length;i+=6)result.push(...await Promise.all(nodes.slice(i,i+6).map(async node=>({node,...await identity(node)}))));
    return result;
  }
  async function immutableInstances(main){
    const cached=masterInstances.get(main.key);
    if(cached&&cached.id===main.id){const items=await cached.promise;if(items.every(x=>!x.node.removed))return items;}
    const entry={id:main.id,promise:instances(main)};masterInstances.set(main.key,entry);
    try{return await entry.promise;}catch(e){if(masterInstances.get(main.key)===entry)masterInstances.delete(main.key);throw e;}
  }
  function one(items, key, label) { const matches = items.filter(x => x.setKey === key); requireThat(matches.length === 1, 'nested-identity-unresolved', 'Не удалось однозначно определить ' + label); return matches[0].node; }
  function oneOf(items, keys, label) { const matches=items.filter(x=>keys.includes(x.setKey));requireThat(matches.length===1,'nested-identity-unresolved','Не удалось однозначно определить '+label);return matches[0].node; }
  function pick(familyId, props) {
    const family = families.get(familyId);
    const v = family?.variants.find(v => Object.entries(props).every(([k,x]) => v.properties?.[k] === x));
    requireThat(v, 'target-variant-unavailable', 'В LG нет требуемого сочетания свойств: ' + JSON.stringify(props)); return v;
  }
  async function nestedTarget(key, props) {
    const family = dependencies.get(key)||catalog.targets.find(s=>s.key===key);
    const v = family?.variants.find(v => Object.entries(props).every(([k,x]) => v.properties?.[k] === x));
    requireThat(v, 'nested-target-unavailable', 'Не найден вложенный LG-вариант: ' + JSON.stringify(props)); return loadTarget(v.key);
  }
  function textNodes(root, name) { return typed(root,'TEXT').filter(n => n.name === name); }
  function slotNodes(root, type) {
    if (type === 'clipboard') {
      const groups = descendants(root).filter(n => n.name === 'ContentGroup' && textNodes(n, 'title').length === 1 && textNodes(n, 'value').length === 1);
      requireThat(groups.length === 1, 'keyboard-topbar-text-ambiguous', 'Не определены поля буфера обмена');
      return [textNodes(groups[0], 'title')[0], textNodes(groups[0], 'value')[0]];
    }
    const slots = textNodes(root, 'value');
    requireThat(slots.length === (type === 'suggestions' ? 3 : 2), 'keyboard-topbar-text-ambiguous', 'Не совпало количество полей подсказок');
    return slots;
  }
  async function fonts(node) {
    const names = node.getStyledTextSegments ? node.getStyledTextSegments(['fontName']).map(s => s.fontName) : [];
    if (!names.length && node.fontName && node.fontName !== figma.mixed) names.push(node.fontName);
    for(const name of names){const key=JSON.stringify(name);if(!loadedFonts.has(key))loadedFonts.set(key,figma.loadFontAsync(name).catch(e=>{loadedFonts.delete(key);throw e;}));await loadedFonts.get(key);guard();}
  }
  function placement(n) { return { id: n.id, parentId: n.parent?.id, index: n.parent?.children.indexOf(n), parentLayout:n.parent?.layoutMode||'NONE',positioning: n.layoutPositioning, horizontal: n.layoutSizingHorizontal, vertical: n.layoutSizingVertical, x: n.x, y: n.y, width: n.width, height: n.height, rotation: n.rotation }; }
  function comparable(receipt){const p={...receipt.placement};if(p.parentLayout!=='NONE'&&p.positioning!=='ABSOLUTE'){delete p.x;delete p.y;if(p.horizontal==='FILL')delete p.width;if(p.vertical==='FILL')delete p.height;}return JSON.stringify({...receipt,placement:p});}
  function canRefreshAppearance(previous,current){
    if(JSON.stringify(previous.appearance)===JSON.stringify(current.appearance))return false;
    const withoutAppearance=receipt=>{const copy=JSON.parse(JSON.stringify(receipt));delete copy.appearance;if(copy.recipe==='blur-footer')delete copy.state.mode;return comparable(copy);};
    return withoutAppearance(previous)===withoutAppearance(current);
  }
  function currentReceipt(previous,current,message){requireThat(comparable(previous)===comparable(current)||canRefreshAppearance(previous,current),'source-changed',message);return current;}
  function checkPlacement(n, before) {
    requireThat(n.id === before.id && n.parent?.id === before.parentId && n.parent?.children.indexOf(n) === before.index && n.layoutPositioning === before.positioning, 'placement-changed', 'После замены изменилось положение компонента в структуре');
  }
  function restoreLayout(n, before) {
    if (n.layoutPositioning !== before.positioning) n.layoutPositioning = before.positioning;
    if (n.layoutSizingHorizontal !== before.horizontal) n.layoutSizingHorizontal = before.horizontal;
    if (n.layoutSizingVertical !== before.vertical) n.layoutSizingVertical = before.vertical;
    if (before.positioning === 'ABSOLUTE' || !n.parent?.layoutMode || n.parent.layoutMode === 'NONE') { if(n.x!==before.x)n.x=before.x;if(n.y!==before.y)n.y=before.y; }
    if (n.rotation !== before.rotation) n.rotation = before.rotation;
  }
  async function auditKeyboard(node) {
    const props = value(node.componentProperties), all = await instances(node), warnings = [];
    const layoutKey = props.Type === 'alphabetic' ? K.oldAlphabet : props.Type === 'punctuation' ? K.oldPunctuation : props.Type === 'numeric' ? K.oldNumeric : null;
    requireThat(layoutKey, 'keyboard-type-unknown', 'Неизвестный тип клавиатуры: ' + props.Type);
    const layout = one(all, layoutKey, 'раскладку клавиатуры'), lp = value(layout.componentProperties);
    let type = props.Type, innerType = props.Type === 'punctuation' ? 'punctuation' : 'default';
    if (props.Type === 'alphabetic') {
      requireThat(['default','mail','url'].includes(lp.Type), 'keyboard-layout-unknown', 'Неизвестная буквенная раскладка: ' + lp.Type);
      if (lp.Type === 'mail') { type = 'email'; innerType = 'email'; }
      if (lp.Type === 'url') warnings.push({ code: 'keyboard-url-normalized', from: 'url', to: 'alphabetic' });
    }
    if (props.Type === 'numeric') {
      requireThat(['numeric','decimal','phoneDialing'].includes(lp.Type), 'keyboard-layout-unknown', 'Неизвестная числовая раскладка: ' + lp.Type);
      if (lp.Type !== 'numeric') warnings.push({ code: 'keyboard-numeric-subtype-reset', from: lp.Type, to: 'numeric' });
    } else requireThat(['ru','en'].includes(lp.Language), 'keyboard-language-unknown', 'Не удалось определить язык клавиатуры');
    const top = one(all, K.oldTop, 'панель подсказок'), tp = value(top.componentProperties);
    requireThat(['suggestions','email','clipboard'].includes(tp.Type), 'keyboard-topbar-type-unknown', 'Неизвестный тип панели подсказок');
    const text = slotNodes(top, tp.Type), keys = tp.Type === 'suggestions' ? ['👻 Suggests1#1717:3','👻 Suggests2#1717:7','👻 Suggests3#1717:11'] : tp.Type === 'email' ? ['👻 Email1#1768:0','👻 Email2#1768:4'] : ['👻 BufferApp#45265:4','👻 BufferValue#45265:0'];
    const slots = text.map((t,i) => ({ text: typeof tp[keys[i]] === 'string' ? tp[keys[i]] : t.characters, visible: visible(t, top) }));
    const topVisible = props['👻 TopBar#1887:0'] !== false && visible(top, node);
    const returns = all.filter(x => x.setKey === K.oldReturn && visible(x.node, layout));
    let returnType = null;
    if (type !== 'numeric') {
      requireThat(returns.length === 1, 'keyboard-return-ambiguous', 'Не удалось определить кнопку действия клавиатуры');
      returnType = { enter:'Return', search:'Search', done:'Done', next:'Next' }[value(returns[0].node.componentProperties).Type];
      requireThat(returnType, 'keyboard-return-unknown', 'Неизвестное действие кнопки клавиатуры');
    }
    if (props['👻 FormNavigation#1662:0']) warnings.push({ code:'keyboard-form-navigation-omitted', reason:'Согласовано: встроенная навигация не переносится' });
    return { recipe: 'keyboard', targetDefaults:{'TopBar#9557:0':topVisible}, targetKey: pick('9544:6958', { Type:type }).key, state: { type, innerType, language: lp.Language, topType: tp.Type, topVisible, slots, returnType }, warnings };
  }
  async function auditToggle(node,source) {
    const state=planning.toggleState(source,node.componentProperties);
    requireThat(state, 'switch-state-unknown', 'Не определено состояние '+source.name);
    return { recipe:'toggle', targetDefaults:{'Show AX Label#9085:3':false}, targetKey:pick('9085:2135', { IsSelected:state.selected ? 'True':'False', IsEnabled:state.enabled ? 'True':'False' }).key, state, warnings:[] };
  }
  async function auditSegments(node,manual={}) {
    const options = (await instances(node)).filter(x => x.mainKey === K.selected || x.mainKey === K.option || x.setKey===K.oldNavSegment).filter(x => visible(x.node, node));
    requireThat(options.length >= 2 && options.length <= 5, 'segments-count-unsupported', 'Нужны 2–5 распознанных сегментов');
    const slots = options.map(x => { const texts = descendants(x.node).filter(n=>n.type==='TEXT'&&['_value','_title','_label'].includes(n.name)); requireThat(texts.length === 1, 'segment-label-ambiguous', 'Не определена подпись сегмента'); return { text:texts[0].characters, selected:x.setKey===K.oldNavSegment?value(x.node.componentProperties).isSelected==='true':x.mainKey===K.selected }; });
    const fields=[],sourceSelection=slots.map(s=>s.selected);
    const selectedCount=slots.filter(s=>s.selected).length;
    requireThat(selectedCount===1,'segments-selection-invalid',selectedCount===0?'В SegmentedControl не выбран ни один сегмент, выбери активный в макете':'В SegmentedControl выбрано несколько сегментов. Оставь один выбранный сегмент в исходном макете и повтори проверку.');
    return manualResult({ recipe:'segmented', targetKey:pick('9088:1598',{ Segments:String(slots.length) }).key, state:{slots,sourceSelection}, warnings:[] },manual,fields);
  }
  function hasAncestor(n,root,name){for(let p=n.parent;p&&p!==root;p=p.parent)if(p.name===name)return true;return false;}
  function activeTexts(root){return typed(root,'TEXT').filter(n=>visible(n,root));}
  function choice(fields,manual,id,label,options){const opts=options.map(x=>typeof x==='string'?{value:x,label:x}:x),valid=opts.some(x=>x.value===manual[id]);fields.push({id,label,type:'select',options:opts,value:valid?manual[id]:'',resolved:valid});return valid?manual[id]:null;}
  function input(fields,manual,id,label,automatic){if(typeof automatic==='string')return automatic;const valid=typeof manual[id]==='string';fields.push({id,label,type:'textarea',value:valid?manual[id]:'',resolved:valid});return valid?manual[id]:null;}
  function manualResult(result,manual,fields){return{...result,manual,manualFields:fields,missingFields:fields.filter(f=>!f.resolved).map(f=>f.id)};}
  async function auditAlert(node,source,manual){
    requireThat(source.name.trim()!=='(n)Toast','toast-no-target','Для Toast нет согласованного LG-аналога; требуется доработка макета');
    const p=value(node.componentProperties),fields=[],all=await instances(node);let type=p.ViewType||source.name.replace('(n)',''),body=node;
    if(p.ViewType){const inner=all.filter(x=>catalog.sources.some(s=>s.family==='alerts'&&s.name==='(n)'+type&&s.key===x.setKey)&&visible(x.node,node));requireThat(inner.length===1,'alert-content-ambiguous','Не определён вложенный Alert: проверь структуру компонента');body=inner[0].node;}
    requireThat(['AlertMessage','AlertInput','AlertRating','AlertImage'].includes(type),'alert-type-unknown','Не определён тип Alert');
    if(!p.ViewType)choice(fields,manual,'fullScreen','Отдельное окно: подтвердите замену на полный экран LG',[{value:'lg',label:'Использовать экран LG целиком'}]);
    const bp=value(body.componentProperties),texts=activeTexts(body),titles=texts.filter(t=>t.name==='_title'&&!hasAncestor(t,body,'Action')&&!hasAncestor(t,body,'ActionView')),messages=texts.filter(t=>['_subtitle','Description'].includes(t.name));
    const title=input(fields,manual,'title','Заголовок Alert',titles.length===1?titles[0].characters:null),messageVisible=bp.Message==='False'?false:messages.length>0;
    const message=messageVisible?input(fields,manual,'message','Сообщение Alert',messages.length===1?messages[0].characters:null):'';
    const actions=texts.filter(t=>['_title','_label'].includes(t.name)&&(hasAncestor(t,body,'Action')||hasAncestor(t,body,'ActionView'))).map(t=>t.characters);
    let count=actions.length>=1&&actions.length<=3?actions.length:null;
    if(!count)count=Number(choice(fields,manual,'buttonCount','Количество кнопок LG',['1','2','3']))||null;
    const buttons=Array.from({length:count||0},(_,i)=>input(fields,manual,'button'+i,'Текст кнопки '+(i+1),actions.length===count?actions[i]:null));
    let fieldText=null,fieldState=null;
    if(type==='AlertInput'){const values=texts.filter(t=>t.name==='_value');fieldText=input(fields,manual,'fieldText','Текст поля ввода',values.length===1?values[0].characters:null);fieldState=choice(fields,manual,'fieldState','Состояние поля LG (для старого состояния '+(bp['Placeholder State']||'неизвестно')+')',['Placeholder','Focused','Typing','Value']);}
    return manualResult({recipe:'alert',targetKey:pick('11417:3624',{ViewType:type}).key,state:{type,title,message,messageVisible,buttons,fieldText,fieldState},warnings:type==='AlertImage'?[{code:'alert-image-lg-default',reason:'Переносятся только тексты; изображение стандартное LG'}]:[]},manual,fields);
  }
  async function tabIconSignature(tab,label,preset){
    const targets=catalog.tabbarSignatures?.[preset]||[];
    const candidates=(await instances(tab)).filter(x=>visible(x.node,tab)).map(x=>({label,iconKey:x.mainKey,iconSetKey:x.setKey})).filter(x=>planning.matchTab(x,targets,preset,catalog.tabbarRules?.defaults));
    return candidates.length===1?candidates[0]:null;
  }
  async function selectedLegacyTab(node,preset){
    const stacks=descendants(node).filter(n=>n.name==='TabsStack'&&visible(n,node));
    if(stacks.length!==1)return null;
    const selected=[];
    for(const n of stacks[0].children||[])if(n.type==='INSTANCE'&&visible(n,node)&&(await identity(n)).setKey===catalog.tabbarRules.selectedTabFamilyKey)selected.push(n);
    if(selected.length!==1)return null;
    const tab=selected[0],labels=activeTexts(tab).filter(t=>t.name==='Value');
    if(labels.length!==1)return null;
    return tabIconSignature(tab,labels[0].characters,preset);
  }
  async function nativeTabSignatures(target,preset){
    const tabs=(await immutableInstances(target)).filter(x=>x.setKey===K.tabs&&visible(x.node,target)),result=[];
    for(const {node:tab} of tabs){const labels=activeTexts(tab).filter(t=>t.name==='Label');requireThat(labels.length===1,'tabbar-signature-ambiguous','Не определена подпись вкладки LG');const signature=await tabIconSignature(tab,labels[0].characters,preset);requireThat(signature,'tabbar-signature-ambiguous','Не определена иконка вкладки LG');result.push(signature);}return result;
  }
  async function auditTabbar(node,source,manual){
    const rules=catalog.tabbarRules;
    requireThat(rules,'tabbar-rules-missing','В Proxy отсутствуют правила переноса TabBar');
    const fields=[],p=value(node.componentProperties),direct=rules.presets[p['👻 Type']];
    const preset=direct||choice(fields,manual,'preset','Неправильный таббар: выберите LG-пресет',Object.keys(catalog.tabbarSignatures));
    const indices=(catalog.tabbarSignatures[preset]||[]).map((_,i)=>String(i+1));
    const sourceTab=source.key===rules.legacyFamilyKey?await selectedLegacyTab(node,preset):null,targetTabs=catalog.tabbarSignatures?.[preset]||[];
    const matched=sourceTab&&direct?planning.matchTab(sourceTab,targetTabs,preset,catalog.tabbarRules?.defaults):null;
    const selected=matched||choice(fields,manual,'selectedTab',sourceTab?'Нет однозначного совпадения текста и иконки вкладки «'+sourceTab.label+'» в LG':'Не определена активная вкладка: выберите вкладку LG',indices.map(i=>({value:i,label:targetTabs[Number(i)-1]?.label||'Вкладка '+i})));
    return manualResult({recipe:'tabbar',targetKey:preset?pick(rules.targetFamilyId,{'👻 Type':preset,'👻 Scroll':'False'}).key:null,state:{preset,selected,sourceTab,targetTabs,sourceProperties:p},warnings:[]},manual,fields);
  }
  async function navSegments(node){const items=(await instances(node)).filter(x=>visible(x.node,node)&&(x.setKey===K.oldNavSegment||[K.selected,K.option].includes(x.mainKey)));requireThat(items.length>=2&&items.length<=5,'navbar-segments-ambiguous','Не определены 2–5 сегментов NavigationBar');const slots=items.map(x=>{const labels=activeTexts(x.node).filter(t=>['_label','_value','_title'].includes(t.name));requireThat(labels.length===1,'navbar-segment-label','Не определена подпись сегмента');const p=value(x.node.componentProperties);return{text:labels[0].characters,selected:x.setKey===K.oldNavSegment?p.isSelected==='true':x.mainKey===K.selected};});requireThat(slots.filter(s=>s.selected).length===1,'navbar-segments-selection','Нужен один выбранный сегмент');return{slots};}
  async function navbarIcons(node,expected){
    const glyphs=descendants(node).filter(n=>n.name==='.Accessory / Glyph'&&hasAncestor(n,node,'Glyphs')&&visible(n,node));
    if(glyphs.length!==expected)return Array(expected).fill(null);
    const icons=[];
    for(const glyph of glyphs){
      const roots=typed(glyph,'INSTANCE').filter(n=>{
        if(!visible(n,glyph))return false;
        for(let p=n.parent;p&&p!==glyph;p=p.parent)if(p.type==='INSTANCE')return false;
        return true;
      });
      if(roots.length!==1){icons.push(null);continue;}
      const icon=roots[0];let id;try{id=await identity(icon);}catch(_){icons.push(null);continue;}
      if(!id.mainKey){icons.push(null);continue;}
      icons.push({nodeId:icon.id,key:id.mainKey,properties:value(icon.componentProperties)});
    }
    return icons;
  }
  async function auditNavbar(node,source,manual){
    const p=value(node.componentProperties),fields=[],template=source.name.endsWith('/ Template'),isStories=p.Type==='Stories',modal=source.name.endsWith('/ Modal')||p.Page==='Modal'||isStories;
    requireThat(!source.name.endsWith('/ MapHeader')&&(!template||p.Type==='SegmentControl')&&!['Search','Actions','Searh','Payments','SegmentControl + Search'].includes(p.Type),'navbar-no-direct-target','Прямого LG-аналога нет: требуется ручная доработка макета');
    requireThat(!descendants(node).some(n=>['Search','❌ .Client','Workload'].includes(n.name)&&visible(n,node)),'navbar-custom-content','В NavigationBar включён дополнительный блок без согласованного LG-аналога; требуется доработка макета');
    const text=activeTexts(node),titles=text.filter(t=>t.name==='_title'&&hasAncestor(t,node,'Header')),subtitles=text.filter(t=>t.name==='_subtitle'&&hasAncestor(t,node,'Header'));
    // SegmentControl describes the accessory, not the visible Header content.
    let type=p.Type==='SegmentControl'?(subtitles.length?'TitleSubtitle':titles.length?'Title':'Empty'):p.Type;
    if(type?.startsWith('TitleSubtitle')){
      const sourceSubtitles=typed(node,'TEXT').filter(t=>t.name==='_subtitle'&&hasAncestor(t,node,'Header'));
      if(sourceSubtitles.length&&sourceSubtitles.every(t=>!visible(t,node)))type='Title';
      else if(type.includes('Badge')){const sourceBadges=descendants(node).filter(n=>n.type==='INSTANCE'&&n.name==='badge_s');if(sourceBadges.length&&sourceBadges.every(n=>!visible(n,node)))type='TitleSubtitle';}
    }
    if(isStories)type='Empty';
    const targetFamily=modal?'11270:808':'9035:11864';
    requireThat(type===null||families.get(targetFamily).variants.some(v=>v.properties.Type===type),'navbar-type-unsupported','Для этого типа NavigationBar нет прямого соответствия');
    const title=type&&type!=='Empty'?input(fields,manual,'title','Заголовок NavigationBar',titles.length===1?titles[0].characters:null):'',subtitle=type?.startsWith('TitleSubtitle')?input(fields,manual,'subtitle','Подзаголовок NavigationBar',subtitles.length===1?subtitles[0].characters:null):'';
    let badge=null;
    if(type?.includes('Badge')){
      const badges=descendants(node).filter(n=>n.type==='INSTANCE'&&n.name==='badge_s'&&visible(n,node));
      requireThat(badges.length===1&&(await identity(badges[0])).mainKey==='deafb31762209ffc9abb376ab8da6c02fc74ae06','navbar-badge-ambiguous','Не определён индикатор Navbar');
      const dots=descendants(badges[0]).filter(n=>n.type==='ELLIPSE');
      requireThat(dots.length===1,'navbar-badge-ambiguous','Не определена заливка индикатора Navbar');
      badge={fills:dots[0].fills,strokes:dots[0].strokes,opacity:dots[0].opacity};
    }
    let segments=p.Type==='SegmentControl'?await navSegments(node):null,externalSegmentsId=null;
    if(!modal&&node.parent?.type==='FRAME'&&node.parent.name==='Header'){
      const siblings=[];
      for(const child of node.parent.children)if(child!==node&&child.type==='INSTANCE'&&visible(child,node.parent)){
        const id=await identity(child);
        if(catalog.sources.some(s=>s.family==='segmented'&&(s.key===id.setKey||s.variants.some(v=>v.key===id.mainKey))))siblings.push(child);
      }
      requireThat(siblings.length<=1&&!(segments&&siblings.length),'navbar-segments-ambiguous','В Header несколько независимых блоков сегментов');
      if(siblings.length){
        for(let p=node.parent;p;p=p.parent)requireThat(p.type!=='INSTANCE','navbar-segment-placement','Нельзя удалить отдельные сегменты внутри экземпляра');
        const result=await auditSegments(siblings[0]);requireThat(!result.missingFields.length,'navbar-segments-selection','Не определён выбранный сегмент Header');
        segments=result.state;externalSegmentsId=siblings[0].id;
      }
    }
    if(modal&&segments)requireThat(node.parent?.type!=='INSTANCE'&&(!node.parent?.layoutMode||['NONE','VERTICAL'].includes(node.parent.layoutMode)),'modal-segment-placement','Для отдельного LG SegmentedControl нужен редактируемый вертикальный или свободный контейнер');
    let actions=isStories?'Empty':p.Actions||'Empty';
    if(p.Type==='SegmentControl'&&!p.Actions){
      const glyphs=descendants(node).filter(n=>n.name==='.Accessory / Glyph'&&hasAncestor(n,node,'Glyphs')&&visible(n,node));
      const actionLabels=text.filter(t=>t.name==='_label'&&hasAncestor(t,node,'❌Action'));
      requireThat(glyphs.length<=2&&!(glyphs.length&&actionLabels.length)&&actionLabels.length<=1,'navbar-actions-ambiguous','Не определены действия NavigationBar с сегментами');
      actions=glyphs.length?(glyphs.length===2?'2 Icons':'1 Icon'):actionLabels.length?'TextAction':'Empty';
    }
    if(!modal&&['1 Icon','2 Icons'].includes(actions)){
      const groups=descendants(node).filter(n=>n.name==='Glyphs');
      if(groups.length&&!groups.some(g=>visible(g,node)&&(g.children||[]).some(c=>visible(c,node))))actions='Empty';
    }
    let iconMode=null,icons=[];if(!modal&&['1 Icon','2 Icons'].includes(actions)){
      const expected=actions==='2 Icons'?2:1;
      icons=await navbarIcons(node,expected);
      iconMode='source';
    }
    const labels=text.filter(t=>t.name==='_label'&&hasAncestor(t,node,'❌Action'));
    let sourceActionState=null;if(actions==='TextAction'&&labels.length===1){for(let p=labels[0].parent;p&&p!==node;p=p.parent)if(p.type==='INSTANCE'&&p.name==='❌Action'){sourceActionState=value(p.componentProperties).State;break;}if(sourceActionState&&sourceActionState!=='Enabled')choice(fields,manual,'actionState','Состояние действия '+sourceActionState+': прямое соответствие не задано',[{value:'lg',label:'Использовать активную кнопку в стандартном стиле LG'}]);}
    const actionText=actions==='TextAction'?input(fields,manual,'actionText','Текст действия',labels.length===1?labels[0].characters:null):'';
    const left=descendants(node).filter(n=>n.name==='.Accessory / Glyph'&&visible(n,node)&&!hasAncestor(n,node,'Glyphs'));
    const accessories=modal?descendants(node).filter(n=>n.name==='.Accessory / Glyph'&&visible(n,node)):left;
    // Native LG accessory: back on Default, right-side close on Modal.
    // Its internal frame is named BackButton in both native families.
    const leftVisible=isStories||accessories.length>0;
    // A single-child Header wrapper can own the absolute positioning instead
    // of its Navbar. Keep that wrapper intact and use the scrolling LG style.
    let positioned=node,absolute=false;
    while(positioned){
      if(positioned.layoutPositioning==='ABSOLUTE'){absolute=true;break;}
      const parent=positioned.parent;
      if(!parent||!['FRAME','GROUP'].includes(parent.type)||parent.children?.filter(c=>c.id!==externalSegmentsId).length!==1)break;
      positioned=parent;
    }
    const headerGroup=!modal?compositeHeader.plan(node,externalSegmentsId):null;
    const scroll=headerGroup?.sharedBackground?'False':absolute?'True':'False';
    const headerContainerId=absolute&&positioned!==node&&positioned.type==='FRAME'&&positioned.name==='Header'?positioned.id:null;
    const props={Type:type,'👻 Scroll':scroll,...(!modal?{LongTitle:'False','👻 SegmentedControl':segments?'True':'False'}:{})};
    const missingIconCount=icons.filter(icon=>!icon).length;
    return manualResult({recipe:'navbar',targetKey:type?pick(targetFamily,props).key:null,targetDefaults:modal?{}:{'Buttons#9035:0':actions!=='Empty'},needsIconReplacement:missingIconCount>0,missingIconCount,state:{type,modal,title,subtitle,badge,actions,sourceActionState,actionText,iconMode,icons,leftVisible,segments,externalSegmentsId,scroll,headerContainerId:headerGroup?.sharedBackground?null:headerContainerId,...(headerGroup?{headerGroup}:{})},warnings:isStories?[{code:'stories-simplified',reason:'Согласовано: Modal Empty с крестиком справа, без прогресса и дополнительных действий'}]:[]},manual,fields);
  }
  async function audit(node, source, knownIdentity, manual={}) {
    guard();
    requireThat(!(sheetsDisabled&&source.family==='sheets'),'sheet-migration-disabled','Перенос SexyOverlay в LG Sheet отключён в этой сборке');
    for(let p=node.parent;p;p=p.parent)if(p.type==='INSTANCE'){const id=await identity(p);requireThat(id.setKey!==catalog.scope.resultScreen.familyKey,'result-screen-separate','ResultScreen обрабатывается отдельно');}
    if(source.family==='blur-footers'){
      const mode=await appearance.capture(node),state=await footerRecipe().plan(node,mode);
      return{recipe:'blur-footer',targetKey:footerRecipe().targetKey,state,appearance:mode,placement:placement(node),manual:{},manualFields:[],missingFields:[],warnings:[]};
    }
    let result;
    if(source.family==='result-screens')result=await resultRecipe().audit(node);
    else if (source.family === 'keyboards') result = await auditKeyboard(node);
    else if (source.family === 'toggle') result = await auditToggle(node,source);
    else if (source.family === 'segmented') result = await auditSegments(node,manual);
    else if (source.family === 'alerts') result = await auditAlert(node,source,manual);
    else if (source.family === 'tabbars') result = await auditTabbar(node,source,manual);
    else if (source.family === 'navigation-bars') result = await auditNavbar(node,source,manual);
    else if (source.family === 'sheets') result = await sheetRecipe().audit(node);
    else fail('recipe-not-implemented', 'Рецепт переноса этого компонента ещё не подключён');
    if(manual.targetKey&&result.targetKey){const family=catalog.targets.find(f=>f.variants.some(v=>v.key===result.targetKey)),selected=family?.variants.find(v=>v.key===manual.targetKey),base=family?.variants.find(v=>v.key===result.targetKey);if(selected&&['navbar','tabbar'].includes(result.recipe)&&selected.properties.Type===base.properties.Type&&selected.properties['👻 Type']===base.properties['👻 Type']&&selected.properties['👻 SegmentedControl']===base.properties['👻 SegmentedControl']&&!(result.recipe==='navbar'&&result.state.scroll==='True'&&selected.properties['👻 Scroll']!=='True')&&!(result.state.headerGroup?.sharedBackground&&selected.properties['👻 Scroll']!=='False'))result.targetKey=manual.targetKey;}
    return { ...result, sourceIdentity:knownIdentity||await identity(node), placement:placement(node),appearance:await appearance.capture(node) };
  }
  async function resetNested(node, key, props) { const target = await nestedTarget(key,props); guard(); node.removeOverrides(); node.swapComponent(target); node.setProperties(props); return target; }
  async function applyKeyboard(node, state) {
    // Reset the target layout before applying language/action, so old text/colors cannot leak.
    const all = await instances(node),top = oneOf(all,[K.top,K.oldTop],'LG-панель подсказок');
    if (state.type !== 'numeric') {
      const layout = oneOf(all,[K.alphabet,K.nativeAlphabet,K.oldAlphabet,K.oldPunctuation],'LG-раскладку');
      const layoutMain=await resetNested(layout,K.alphabet,{ Type:state.innerType, Language:state.language });
      const returns=(await instances(layout)).filter(x=>[K.return,K.oldReturn].includes(x.setKey));
      const expected=(await immutableInstances(layoutMain)).filter(x=>x.setKey===K.return).length;
      requireThat(expected>0&&returns.length===expected,'keyboard-return-ambiguous','Количество кнопок действия отличается от LG');
      for(const ret of returns)await resetNested(ret.node,K.return,{ Type:state.returnType, Style:'Action' });
    }
    const targetTop = await resetNested(top,K.top,{Type:state.topType});
    const rootProps = node.componentProperties;
    requireThat('TopBar#9557:0' in rootProps, 'target-topbar-property-missing', 'В LG изменилась настройка видимости подсказок');
    node.setProperties({'TopBar#9557:0':state.topVisible});
    const slots = slotNodes(top,state.topType), mainSlots = slotNodes(targetTop,state.topType);
    for (let i=0;i<slots.length;i++) { await fonts(slots[i]); slots[i].characters=state.slots[i].text; slots[i].visible=state.slots[i].visible; requireThat(slots[i].textAlignHorizontal === mainSlots[i].textAlignHorizontal, 'keyboard-topbar-alignment', 'Выравнивание подсказок отличается от LG'); }
  }
  function configureToggle(node) {
    node.setProperties({'Show AX Label#9085:3':false});
    const all = descendants(node), unique = (name, parent) => { const a=(parent?descendants(parent):all).filter(n=>n.name===name); requireThat(a.length===1,'toggle-structure-changed','Изменилась структура LG Toggle: '+name);return a[0]; };
    const item=unique('Item_Statable'), bg=unique('BackgroundShape',item), group=unique('🎨 ContentGroup',item), knob=unique('KnobShape',group), ax=unique('AXLabel',group);
    for(const n of [item,group,knob]) { n.layoutSizingHorizontal='FIXED'; n.layoutSizingVertical='FIXED'; }
    node.resize(64,28); bg.resize(64,bg.height); bg.layoutSizingHorizontal='FIXED'; bg.layoutSizingVertical='HUG';
    item.layoutMode='HORIZONTAL';item.primaryAxisAlignItems='MIN';item.counterAxisAlignItems='CENTER';
    item.layoutSizingHorizontal='HUG';item.layoutSizingVertical='HUG';item.layoutAlign='INHERIT';item.layoutGrow=0;
    group.layoutSizingHorizontal='FILL';group.layoutSizingVertical='HUG';group.primaryAxisAlignItems='MIN';group.counterAxisAlignItems='CENTER';group.layoutAlign='INHERIT';group.layoutGrow=1;
    knob.layoutSizingHorizontal='FILL';knob.layoutSizingVertical='HUG';knob.primaryAxisAlignItems='MAX';knob.counterAxisAlignItems='CENTER';knob.layoutAlign='INHERIT';knob.layoutGrow=1;
    ax.layoutSizingHorizontal='FIXED';ax.layoutSizingVertical='HUG';ax.layoutAlign='INHERIT';ax.layoutGrow=0;
    for(const parent of [bg,knob]) {const content=unique('🎨 Content_Statable',parent);content.layoutSizingHorizontal='FILL';content.layoutSizingVertical='FILL';content.layoutAlign='STRETCH';content.layoutGrow=1;}
    node.layoutMode='HORIZONTAL';node.primaryAxisAlignItems='SPACE_BETWEEN';node.counterAxisAlignItems='CENTER';node.layoutAlign='INHERIT';node.layoutGrow=0;node.layoutSizingHorizontal='HUG';node.layoutSizingVertical='HUG';
    requireThat(Math.abs(node.width-64)<.1 && Math.abs(node.height-28)<.1,'toggle-size-invalid','Размер LG Toggle отличается от 64 × 28');
  }
  async function applySegments(node,state) {
    const options=(await instances(node)).filter(x=>x.setKey===K.segment);
    requireThat(options.length===state.slots.length,'segment-count-changed','Не совпало число сегментов в LG');
    for(let i=0;i<options.length;i++) { const expected=state.slots[i].selected?'True':'False';await resetNested(options[i].node,K.segment,{'Property 1':expected});const labels=textNodes(options[i].node,'Label');requireThat(labels.length===1,'segment-label-ambiguous','Не определена подпись LG-сегмента');await fonts(labels[0]);labels[0].characters=state.slots[i].text;requireThat(value(options[i].node.componentProperties)['Property 1']===expected&&labels[0].characters===state.slots[i].text,'segment-state-validation','Не сохранилась подпись или выбранное состояние сегмента'); }
  }
  function alertHead(root){const groups=descendants(root).filter(n=>n.name==='Title and Subtitle');requireThat(groups.length===1,'alert-target-title','Не определены заголовок и сообщение LG Alert');const texts=textNodes(groups[0],'Title');requireThat(texts.length===2,'alert-target-title','В LG Alert ожидались два текстовых поля');return texts;}
  async function writeText(node,text){await fonts(node);node.characters=text;requireThat(node.characters===text,'text-validation-failed','Не подтвердился перенесённый текст');}
  async function applyAlert(node,s){
    node.setProperties({'Message#11537:39':s.messageVisible});const head=alertHead(node);await writeText(head[0],s.title);await writeText(head[1],s.message);
    const group=one(await instances(node),K.alertGroup,'кнопки LG Alert');await resetNested(group,K.alertGroup,{Buttons:s.buttons.length+' Button'});
    const labels=textNodes(group,'Label').filter(t=>visible(t,group));requireThat(labels.length===s.buttons.length,'alert-button-count','Количество кнопок LG отличается от исходного');
    for(let i=0;i<labels.length;i++)await writeText(labels[i],s.buttons[i]);
    if(s.type==='AlertInput'){const field=one(await instances(node),K.alertField,'поле LG Alert');await resetNested(field,K.alertField,{Fields:'Single'});const content=one(await instances(field),K.fieldContent,'содержимое поля LG');await resetNested(content,K.fieldContent,{State:s.fieldState});const values=textNodes(content,'Value');requireThat(values.length===1,'alert-field-ambiguous','Не определён текст поля LG');await writeText(values[0],s.fieldText);}
    if(s.type==='AlertRating'){const stars=textNodes(node,'Clear').filter(t=>hasAncestor(t,node,'Rating'));requireThat(stars.length===5,'alert-rating-default','В LG Rating ожидались пять незаполненных звёзд');}
  }
  async function applyTabbar(node,s,target){
    const tabs=(await instances(node)).filter(x=>x.setKey===K.tabs&&visible(x.node,node)),expectedTabs=(await immutableInstances(target)).filter(x=>x.setKey===K.tabs&&visible(x.node,target));requireThat(tabs.length===expectedTabs.length&&tabs.length>0&&Number(s.selected)>=1&&Number(s.selected)<=tabs.length,'tabbar-tab-count','Количество вкладок или выбранная вкладка не соответствует LG-пресету');
    for(let i=0;i<tabs.length;i++)tabs[i].node.setProperties({Selected:String(i+1)===s.selected?'True':'False'});
    requireThat(tabs.every((t,i)=>value(t.node.componentProperties).Selected===(String(i+1)===s.selected?'True':'False')),'tabbar-selection','Не сохранилась выбранная вкладка');
    const expected=activeTexts(target).filter(t=>t.name==='Label').map(t=>t.characters),actual=activeTexts(node).filter(t=>t.name==='Label').map(t=>t.characters);requireThat(JSON.stringify(actual)===JSON.stringify(expected),'tabbar-standard-content','Содержимое отличается от стандартного LG-пресета');
  }
  function navbarButtonProperties(actions){
    return {
      Type:actions==='2 Icons'?'Separate':'Single',
      Action:actions==='TextAction'?'Text':'SingleAction',
      Style:'Default'
    };
  }
  async function prepareNavbar(target,s){
    if(s.type!=='Empty'){
      const edited=typed(target,'TEXT').filter(t=>hasAncestor(t,target,'Header')&&
        (t.name==='Title'||(s.type.startsWith('TitleSubtitle')&&t.name==='Subtitle')));
      for(const t of edited)await fonts(t);
    }
    if(!s.modal&&s.actions!=='Empty'){
      const buttons=await nestedTarget(K.navButtons,navbarButtonProperties(s.actions));
      for(const t of textNodes(buttons,'Title'))await fonts(t);
    }
    if(s.segments){
      await loadTarget(pick('9088:1598',{Segments:String(s.segments.slots.length)}).key);
      for(const seg of s.segments.slots){
        const main=await nestedTarget(K.segment,{'Property 1':seg.selected?'True':'False'});
        for(const t of textNodes(main,'Label'))await fonts(t);
      }
    }
  }
  async function applyNavbar(node,s,sourceIcons){
    const headers=descendants(node).filter(n=>n.name==='Header');requireThat(headers.length===1,'navbar-header','Не определён Header LG');const header=headers[0];
    if(s.type!=='Empty'){const title=textNodes(header,'Title');requireThat(title.length===1,'navbar-title','Не определён заголовок LG');await writeText(title[0],s.title);}
    if(s.type.startsWith('TitleSubtitle')){const subtitle=textNodes(header,'Subtitle');requireThat(subtitle.length===1,'navbar-subtitle','Не определён подзаголовок LG');await writeText(subtitle[0],s.subtitle);}
    if(s.badge){
      const badges=descendants(header).filter(n=>n.type==='INSTANCE'&&n.name==='badge_s');
      requireThat(badges.length===1&&(await identity(badges[0])).mainKey==='deafb31762209ffc9abb376ab8da6c02fc74ae06','navbar-badge-target','Не определён индикатор LG Navbar');
      const dots=descendants(badges[0]).filter(n=>n.type==='ELLIPSE');requireThat(dots.length===1,'navbar-badge-target','Не определена заливка индикатора LG Navbar');
      const dot=dots[0];dot.fills=JSON.parse(JSON.stringify(s.badge.fills));dot.strokes=JSON.parse(JSON.stringify(s.badge.strokes));dot.opacity=s.badge.opacity;
      requireThat(JSON.stringify(dot.fills)===JSON.stringify(s.badge.fills)&&JSON.stringify(dot.strokes)===JSON.stringify(s.badge.strokes)&&dot.opacity===s.badge.opacity,'navbar-badge-validation','Не сохранился цвет индикатора Navbar');
    }
    const back=descendants(node).filter(n=>n.name==='BackButton');requireThat(back.length===1,'navbar-back','Не определена левая кнопка LG');back[0].visible=s.leftVisible;
    if(!s.modal){node.setProperties({'Buttons#9035:0':s.actions!=='Empty'});if(s.actions!=='Empty'){const buttons=one(await instances(node),K.navButtons,'действия LG NavBar');await resetNested(buttons,K.navButtons,navbarButtonProperties(s.actions));if(s.actions==='TextAction'){const titles=textNodes(buttons,'Title');requireThat(titles.length===1,'navbar-action-label','Не определён текст действия LG');await writeText(titles[0],s.actionText);}}
      if(s.iconMode==='source'){
        const buttons=one(await instances(node),K.navButtons,'действия LG NavBar');
        const slots=typed(buttons,'INSTANCE').filter(n=>visible(n,buttons)&&n.name==='diamonds');
        requireThat(slots.length===s.icons.length,'navbar-icon-slots','Не совпало количество слотов иконок LG');
        for(let i=0;i<slots.length;i++){const slot=slots[i];if(!s.icons[i]){slot.visible=false;continue;}const w=slot.width,h=slot.height;slot.removeOverrides();slot.swapComponent(sourceIcons[i]);if(Object.keys(s.icons[i].properties).length)slot.setProperties(s.icons[i].properties);slot.resize(w,h);requireThat((await identity(slot)).mainKey===s.icons[i].key,'navbar-icon-validation','Не сохранилась исходная иконка');}
      }
      if(s.segments){const segments=one(await instances(node),K.segments,'сегменты LG NavBar');await resetNested(segments,K.segments,{Segments:String(s.segments.slots.length)});await applySegments(segments,s.segments);}
    }
    const created=[];
    if(s.modal&&s.segments){const main=await loadTarget(pick('9088:1598',{Segments:String(s.segments.slots.length)}).key),seg=main.createInstance();created.push(seg.id);node.parent.insertChild(node.parent.children.indexOf(node)+1,seg);if(node.parent.layoutMode==='VERTICAL'&&node.layoutPositioning!=='ABSOLUTE'){seg.layoutSizingHorizontal='FILL';seg.layoutSizingVertical='HUG';}else{seg.x=node.x;seg.y=node.y+node.height;}await applySegments(seg,s.segments);}
    return created;
  }
  async function finalizeNavbar(node,s,sourceIcons,booleans){
    if(s.modal)return null;
    const titles=textNodes(node,'Title').filter(t=>hasAncestor(t,node,'Header')&&visible(t,node));
    const back=descendants(node).filter(n=>n.name==='BackButton'&&visible(n,node));
    let minimumGap=null;
    if(s.type!=='Empty'&&titles.length===1&&titles[0].characters.trim()&&back.length===1){
      const titleBox=titles[0].absoluteBoundingBox,backBox=back[0].absoluteBoundingBox;
      if(titleBox&&backBox)minimumGap=titleBox.x-backBox.x-backBox.width;
    }
    const LongTitle=minimumGap!==null&&minimumGap<12?'True':'False';
    if(LongTitle==='True'){
      node.setProperties({LongTitle});
      await applyNavbar(node,s,sourceIcons);
      if(Object.keys(booleans).length)node.setProperties(booleans);
    }
    requireThat(value(node.componentProperties).LongTitle===LongTitle,'navbar-long-title-validation','Не подтвердился LongTitle NavigationBar');
    return{LongTitle,minimumGap};
  }
  async function execute(node, source, previous, selectedKey, targetProperties = {}) {
    guard();
    requireThat(!(sheetsDisabled&&source.family==='sheets'),'sheet-migration-disabled','Перенос SexyOverlay в LG Sheet отключён в этой сборке');
    if(source.family==='result-screens'){
      requireThat(previous&&selectedKey===previous.targetKey,'recipe-target-mismatch','Выбранный LG-вариант не соответствует ResultScreen');
      const target=await loadTarget(selectedKey),prepared=await resultRecipe().prepare(target,previous.state);
      const fresh=currentReceipt(previous,await audit(node,source),'ResultScreen изменился после проверки. Выполни новую проверку');
      try{
        guard(); const result=await resultRecipe().apply(node,previous.state,target,prepared);
        if(previous.placement.horizontal==='FIXED'||previous.placement.vertical==='FIXED')node.resize(previous.placement.horizontal==='FIXED'?previous.placement.width:node.width,previous.placement.vertical==='FIXED'?previous.placement.height:node.height);
        restoreLayout(node,previous.placement);checkPlacement(node,previous.placement);
        requireThat(Math.abs(node.width-previous.placement.width)<.1&&Math.abs(node.height-previous.placement.height)<.1,'result-screen-size-validation','Изменились размеры ResultScreen');
        const appliedAppearance=await appearance.apply(node,fresh.appearance);
        return{status:'replaced',recipe:'result-screen',nodeId:node.id,targetKey:selectedKey,validation:'passed',resultScreen:result,appearance:appliedAppearance};
      }catch(e){e.mutated=true;e.nodeId=node.id;throw e;}
    }
    if(source.family==='blur-footers'){
      let fresh=await audit(node,source);
      requireThat(selectedKey===fresh.targetKey,'recipe-target-mismatch','Не определён рецепт BlurFooter');
      for(const key of ['children','expected','outside','unwrap'])requireThat(JSON.stringify(previous.state[key])===JSON.stringify(fresh.state[key]),'source-changed','Изменилось содержимое BlurFooter. Повтори проверку');
      await footerRecipe().prepare();
      fresh=currentReceipt(fresh,await audit(node,source),'BlurFooter изменился во время подготовки. Повтори проверку');
      try{
        const result=await footerRecipe().apply(node,fresh.state);
        return{status:'replaced',recipe:'blur-footer',nodeId:node.id,targetKey:selectedKey,validation:'passed',blurFooter:result};
      }catch(e){e.nodeId=node.id;throw e;}
    }
    // Resolve imports from the recorded plan, then audit once immediately before mutation.
    let fresh = previous;
    requireThat(!fresh.missingFields?.length,'manual-input-required','Исходный компонент не соответствует согласованному сценарию переноса');
    requireThat(selectedKey===fresh.targetKey,'recipe-target-mismatch','Выбранный LG-вариант не соответствует состоянию исходного компонента');
    const target = await loadTarget(selectedKey);
    if(fresh.recipe==='tabbar')requireThat(JSON.stringify(await nativeTabSignatures(target,fresh.state.preset))===JSON.stringify(fresh.state.targetTabs),'tabbar-preset-changed','Подписи, иконки или порядок LG-пресета изменились: нужно обновить соответствия');
    let headerBackground=null;
    if(fresh.recipe==='navbar'&&fresh.state.headerGroup?.sharedBackground){const props=families.get('9035:11864').variants.find(v=>v.key===selectedKey).properties;headerBackground=compositeHeader.surface(await loadTarget(pick('9035:11864',{...props,'👻 Scroll':'True'}).key));}
    const sourceIcons=[];
    for(const icon of fresh.state.icons||[]){if(!icon){sourceIcons.push(null);continue;}const n=await figma.getNodeByIdAsync(icon.nodeId),main=n?.type==='INSTANCE'?await n.getMainComponentAsync():null;requireThat(main?.key===icon.key,'source-changed','Иконка изменилась после проверки');sourceIcons.push(main);}
    // Preflight all dependency imports and fonts before the first mutation.
    if(fresh.recipe==='keyboard') {
      const s=fresh.state, top=await nestedTarget(K.top,{Type:s.topType});
      for(const t of slotNodes(top,s.topType)) await fonts(t);
      if(s.type!=='numeric') {await nestedTarget(K.alphabet,{Type:s.innerType,Language:s.language});await nestedTarget(K.return,{Type:s.returnType,Style:'Action'});}
    }
    if(fresh.recipe==='segmented') for(const s of fresh.state.slots) {const main=await nestedTarget(K.segment,{'Property 1':s.selected?'True':'False'});for(const t of textNodes(main,'Label'))await fonts(t);}
    if(fresh.recipe==='alert'){for(const t of alertHead(target))await fonts(t);const buttons=await nestedTarget(K.alertGroup,{Buttons:fresh.state.buttons.length+' Button'});for(const t of textNodes(buttons,'Label'))await fonts(t);if(fresh.state.type==='AlertInput'){await nestedTarget(K.alertField,{Fields:'Single'});const field=await nestedTarget(K.fieldContent,{State:fresh.state.fieldState});for(const t of textNodes(field,'Value'))await fonts(t);}}
    if(fresh.recipe==='navbar'){
      await prepareNavbar(target,fresh.state);
      if(!fresh.state.modal&&fresh.state.type!=='Empty'){
        const props=families.get('9035:11864').variants.find(v=>v.key===selectedKey).properties;
        for(const LongTitle of ['False','True'])await prepareNavbar(await loadTarget(pick('9035:11864',{...props,LongTitle}).key),fresh.state);
      }
    }
    if(fresh.recipe==='sheet')await sheetRecipe().prepare(fresh.state);
    fresh=currentReceipt(fresh,await audit(node,source,undefined,fresh.manual||{}),'Компонент изменился после проверки. Выполни новую проверку');
    let mutated=false;
    try {
      let createdNodeIds=[],sheetSpacing=null;
      // Capture content before resetting legacy overrides; the copy survives swap.
      let sheetContent=null;
      if(fresh.recipe==='sheet'&&fresh.state.content){mutated=true;sheetContent=await sheetRecipe().capture(fresh.state);}
      // Reset the legacy instance first: doing this after a nested swap reverts the swap itself.
      guard(); node.removeOverrides();mutated=true;
      node.swapComponent(target);mutated=true;
      if(fresh.recipe==='navbar'&&!fresh.state.modal)node.setProperties({LongTitle:'False'});
      if(fresh.recipe==='keyboard') await applyKeyboard(node,fresh.state);
      if(fresh.recipe==='toggle') configureToggle(node);
      if(fresh.recipe==='segmented') await applySegments(node,fresh.state);
      if(fresh.recipe==='alert')await applyAlert(node,fresh.state);
      if(fresh.recipe==='tabbar')await applyTabbar(node,fresh.state,target);
      if(fresh.recipe==='navbar')createdNodeIds=await applyNavbar(node,fresh.state,sourceIcons);
      if(fresh.recipe==='sheet')sheetSpacing=await sheetRecipe().apply(node,fresh.state,sheetContent);
      // Variant selection follows the audited recipe; boolean refinements are explicit.
      const allowed = catalog.targets.find(t=>t.variants.some(v=>v.key===selectedKey));
      const booleans = Object.fromEntries(Object.entries(targetProperties).filter(([k,v])=>allowed?.definitions[k]?.type==='BOOLEAN' && typeof v==='boolean'));
      if(fresh.recipe==='keyboard') booleans['TopBar#9557:0']=fresh.state.topVisible;
      if(fresh.recipe==='toggle') booleans['Show AX Label#9085:3']=false;
      if(Object.keys(booleans).length)node.setProperties(booleans);
      if(fresh.recipe!=='toggle')restoreLayout(node,fresh.placement);
      const sheetWidth=fresh.recipe==='sheet'?sheetRecipe().fitWidth(node,fresh.state):null;
      const sheetHeader=fresh.recipe==='sheet'?await sheetRecipe().finalize(node,fresh.state):null;
      const navbarHeader=fresh.recipe==='navbar'?await finalizeNavbar(node,fresh.state,sourceIcons,booleans):null;
      if(navbarHeader)restoreLayout(node,fresh.placement);
      if(fresh.recipe==='navbar'&&fresh.state.headerContainerId){
        const headerContainer=await figma.getNodeByIdAsync(fresh.state.headerContainerId);
        requireThat(headerContainer?.type==='FRAME'&&headerContainer.name==='Header'&&headerContainer.layoutPositioning==='ABSOLUTE','navbar-header-container-changed','Контейнер Header изменился после проверки');
        headerContainer.fills=[];
      }
      checkPlacement(node,fresh.placement);
      const appliedAppearance=await appearance.apply(node,fresh.appearance);
      for(const id of createdNodeIds)await appearance.apply(await figma.getNodeByIdAsync(id),fresh.appearance);
      const finalKey=navbarHeader?pick('9035:11864',{...families.get('9035:11864').variants.find(v=>v.key===selectedKey).properties,LongTitle:navbarHeader.LongTitle}).key:selectedKey;
      requireThat((await identity(node)).mainKey===finalKey,'target-validation-failed','Не подтвердился целевой LG-компонент');
      if(fresh.recipe==='keyboard') {
        const all=await instances(node),s=fresh.state;
        if(s.type!=='numeric') {const lp=value(one(all,K.alphabet,'LG-раскладку').componentProperties),returns=all.filter(x=>x.setKey===K.return);requireThat(lp.Type===s.innerType&&lp.Language===s.language&&returns.length>0&&returns.every(x=>{const p=value(x.node.componentProperties);return p.Type===s.returnType&&p.Style==='Action';}),'keyboard-state-validation','Не подтвердилось состояние клавиатуры');}
        const top=one(all,K.top,'LG-подсказки');requireThat(value(top.componentProperties).Type===s.topType,'keyboard-topbar-type','Не подтвердился тип подсказок');
        slotNodes(top,s.topType).forEach((t,i)=>requireThat(t.characters===s.slots[i].text&&visible(t,top)===s.slots[i].visible,'keyboard-text-validation','Не сохранился текст или видимость подсказки'));
      }
      const absorbedSegmentsId=fresh.state.externalSegmentsId;
      if(absorbedSegmentsId){const old=await figma.getNodeByIdAsync(absorbedSegmentsId);requireThat(old?.parent===node.parent,'navbar-segment-placement','Отдельные сегменты Header изменились');old.remove();}
      let headerGroup=null;
      if(fresh.recipe==='navbar'&&fresh.state.headerGroup){headerGroup=await compositeHeader.apply(node.parent,fresh.state.headerGroup,headerBackground,absorbedSegmentsId);if(headerGroup.sharedBackground)await appearance.apply(node.parent,fresh.appearance);}
      return {status:'replaced',nodeId:node.id,targetKey:finalKey,recipe:fresh.recipe,needsIconReplacement:!!fresh.needsIconReplacement,missingIconCount:fresh.missingIconCount||0,warnings:fresh.warnings,validation:'passed',...(absorbedSegmentsId?{absorbedSegmentsId}:{}),...(appliedAppearance?{appearance:appliedAppearance}:{}),...(sheetHeader?{sheetHeader}:{}),...(sheetSpacing?{sheetSpacing}:{}),...(sheetWidth?{sheetWidth}:{}),...(navbarHeader?{navbarHeader}:{}),...(headerGroup?{headerGroup}:{}),...(createdNodeIds.length?{createdNodeIds}:{})};
    } catch(e) {e.mutated=mutated;e.nodeId=node.id;throw e;}
  }
  return { audit, execute, identity,captureAppearance:appearance.capture,sameAudit:(a,b)=>comparable(a)===comparable(b),canRefreshAppearance,clearNodeCaches:()=>{masterInstances.clear();footer?.clearNodeCaches();} };
}
if (typeof module !== 'undefined') module.exports = { createGlassyMigration };
