'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { buildSync } = require('esbuild');
const { data } = require('./fixtures/v3-audit-compact-index.cjs');
const routes = require('../src/v3-audit/corporate-core-migrations.json');
const { buildV3Groups } = require('../src/v3-audit/ui-model');

const compiled = buildSync({
  stdin: {
    contents: 'module.exports = Object.assign({}, require("./src/v3-audit/embedded-data.ts"), require("./src/v3-audit/actions/componentMigration.ts"));',
    resolveDir: path.resolve(__dirname, '..'),
  },
  bundle: true, write: false, platform: 'node', format: 'cjs',
  supported: { 'object-rest-spread': false },
}).outputFiles[0].text;
const runtime = { exports: {} };
new Function('module', 'exports', 'require', compiled)(runtime, runtime.exports, require);
const { createOfflineAuditIndex, migrateComponent } = runtime.exports;

test('bundled Corporate routes cover verified variants and leave unlisted variants unavailable', () => {
  const index = createOfflineAuditIndex(data.payload, data.dataId);
  const filterRows = routes.filter(row => row.sourceName.includes('FilterTag'));
  assert.deepEqual(filterRows.map(row => Object.keys(row.variants).length).sort((a, b) => a - b), [24, 24, 24, 24]);
  const desktop = filterRows.find(row => row.platform === 'Desktop' && / FilterTag$/.test(row.sourceName));
  const [from, expected] = Object.entries(desktop.variants)[0];
  const found = index.find(from);
  assert.equal(found.state, 'found');
  const action = index.replacement(from, found.parentKey, 'Desktop');
  assert.equal(action?.key, expected);
  assert.equal(action.migration.bundled, true);
  assert.equal(index.replacement(from, found.parentKey, 'MobileWeb')?.key, expected);
  assert.equal(index.replacement(from, found.parentKey, 'iOS'), null);
  assert.equal(index.replacement('unmapped-variant', found.parentKey, 'Desktop'), null);
  assert(routes.some(row => row.role === 'Part'));
});

test('a Corporate variant without an exact Core pair explains why replacement is unavailable', () => {
  const result = {visibleViews:{themization:[{id:'1:2',kind:'corporateComponent',name:'[D][Corporate] FilterTag',recommendation:'',replacementComponentKey:null}]}};
  const category = buildV3Groups(result, {pickerLabel:'Desktop'}).baseCategories.find(category => category.id === 'corporateComponents');
  assert.equal(category.entries[0].displayName, '[D][Corporate] FilterTag');
  assert.deepEqual(category.entries[0].actions, []);
  assert.deepEqual(category.entries[0].messages, ['Для этого варианта нет подтверждённой замены в Core.']);
});

test('FilterTag cards show their variant and explain why an exact swap is unavailable', () => {
  const variant = {
    View: '❌ Outlined', Size: '48', Shape: 'Rectangular',
    SelectedState: 'False', DisabledState: 'False', ClearButton: 'False',
  };
  const outlined = {
    id: 'outlined', kind: 'corporateComponent', name: '[D][Corporate] FilterTag',
    filterTagVariant: variant, recommendation: '', replacementComponentKey: null,
  };
  const filledVariant = Object.assign({}, variant, {
    View: 'Filled', Size: '40', SelectedState: 'True', DisabledState: 'True',
  });
  const unavailable = Object.assign({}, outlined, {
    id: 'unavailable', name: '[M][Corporate] FilterTag_Inverted', filterTagVariant: filledVariant,
  });
  const action = { id: 'swap', kind: 'swap-component', label: 'Заменить' };
  const available = Object.assign({}, outlined, {
    id: 'available', filterTagVariant: filledVariant,
    recommendation: '[D] FilterTag_Filled', replacementComponentKey: 'target', actions: [action],
  });
  const result = { visibleViews: { themization: [outlined, unavailable, available] } };
  const category = buildV3Groups(result, { pickerLabel: 'Desktop' }).baseCategories
    .find(category => category.id === 'corporateComponents');
  const [outlinedCard, unavailableCard, availableCard] = category.entries;
  assert.deepEqual(outlinedCard.messages, [
    'Вариант Outlined · размер 48 · Rectangular · не выбран · активен · без кнопки очистки',
    'У Outlined нет прямой пары в Core.',
  ]);
  assert.deepEqual(unavailableCard.messages, [
    'Вариант Filled · размер 40 · Rectangular · выбран · отключён · без кнопки очистки',
    'В Core нет подтверждённой пары для выбранного и отключённого Filled без кнопки очистки.',
  ]);
  assert.deepEqual([outlinedCard.actions, unavailableCard.actions], [[], []]);
  assert.deepEqual(availableCard.messages, [
    unavailableCard.messages[0],
    '[D][Corporate] FilterTag → [D] FilterTag_Filled',
  ]);
  assert.deepEqual(availableCard.actions, [action]);
});

test('unpaired Tag variants offer active alternatives of their own platform and inversion', () => {
  const payload = structuredClone(data.payload);
  const rows = payload.components.rows;
  const template = rows[payload.theming.pairs[0].sourceKey];
  const family = (id,name,platform,status='active') => {
    rows[id] = Object.assign({},template,{name,library:'Web _ Core',platforms:[platform],status,role:'main'});
  };
  const variant = (key,componentKey,name) => { rows[key] = {type:'variant',componentKey,name}; };
  const axes = 'Size=40, Shape=Rounded, SelectedState=False, DisabledState=False';
  family('tag-corp','[M][Corporate] Tag_Inverted','MobileWeb','scheduled');
  variant('outline','tag-corp','View=❌ Outlined, '+axes);
  family('filled','[M] Tag_Filled_Inverted','MobileWeb');
  variant('fill-40','filled',axes);
  family('transparent','[M] Tag_Transparent_Inverted','MobileWeb');
  variant('transparent-48','transparent',axes.replace('40','48'));
  family('muted','[M] Tag_Muted','MobileWeb');
  variant('muted-40','muted',axes);
  family('inactive','[M] Tag_Muted_Inverted','MobileWeb','scheduled');
  variant('inactive-40','inactive',axes);
  family('foreign','[D] Tag_Transparent_Inverted','Desktop');
  variant('foreign-40','foreign',axes);
  const index = createOfflineAuditIndex(payload,data.dataId);
  assert.deepEqual(index.replacementChoices('outline','Desktop').map(option=>option.key),['fill-40']);
  assert.deepEqual(index.replacementChoices('outline','iOS'),[]);
});

function swapFixture(t, lostProperty) {
  const page = { id: '0:1', type: 'PAGE', children: [], selection: [] };
  const makeProps = (key, value) => ({ [key]: { type: 'TEXT', value } });
  const sourceSet = { key: 'legacy-family', type: 'COMPONENT_SET', componentPropertyDefinitions: {
    '✎ Label#1': { type: 'TEXT', defaultValue: 'Default' },
  } };
  const coreSet = { key: 'core-family', type: 'COMPONENT_SET', componentPropertyDefinitions: {} };
  const source = { id: '1:1', key: 'legacy', type: 'COMPONENT', parent: sourceSet, children: [],
    variantProperties: { View: 'Filled' } };
  const target = { id: '1:2', key: 'core', type: 'COMPONENT', parent: coreSet, children: [],
    variantProperties: { View: 'Filled', Chevron: 'True' } };
  let main = source;
  const node = {
    id: '2:1', name: 'FilterTag', type: 'INSTANCE', parent: page, visible: true, overrides: [], children: [],
    width: 100, height: 40, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG', rotation: 0,
    componentProperties: makeProps('✎ Label#1', 'Пользовательский текст'),
    getMainComponentAsync: async () => main,
    swapComponent(next) {
      main = next;
      this.componentProperties = lostProperty ? {} : makeProps('Label#2', 'Core default');
      this.children = [{ id: '2:2', type: 'FRAME', name: 'Divider', visible: true, children: [] }];
    },
    setProperties(values) {
      Object.entries(values).forEach(([key, value]) => { this.componentProperties[key].value = value; });
    },
  };
  page.children = [node];
  let undo;
  globalThis.figma = {
    currentPage: page, mixed: Symbol('mixed'), skipInvisibleInstanceChildren: false,
    getNodeByIdAsync: async id => id === node.id ? node : id === page.id ? page : null,
    importComponentByKeyAsync: async () => target,
    commitUndo() { undo = { main, props: structuredClone(node.componentProperties), children: node.children.slice() }; },
    triggerUndo() { main = undo.main; node.componentProperties = undo.props; node.children = undo.children; },
  };
  t.after(() => { delete globalThis.figma; });
  return { node, source, target };
}

const splitPublishedRoutes = routes.filter(route => route.publishedSourceKey);
for (const mode of ['retained','reset','ambiguous','foreign']) {
  test('Desktop Button preserves a customized icon through its published addon slot: ' + mode, async t => {
    const { node, source, target } = swapFixture(t, false);
    const placeholder = { id:'3:1', type:'COMPONENT', key:'addon-default' };
    const iconView = { id:'3:2', type:'COMPONENT', key:'icon-view' };
    const glyph = { id:'3:3', type:'COMPONENT', key:'default-glyph' };
    const emoji = { id:'3:4', type:'COMPONENT', key:'custom-emoji' };
    const foreign = { id:'3:5', type:'COMPONENT', key:'foreign-addon' };
    let addonWrites = 0;
    function instance(id, name, main, content = glyph) {
      let current = main;
      const layer = {
        id, name, type:'INSTANCE', visible:true, overrides:[],
        getMainComponentAsync:async () => current,
        swapComponent(next) {
          if (this === liveAddon) addonWrites++;
          current = next;
          this.children = next === iconView ? [instance(id+';4:1','Content',glyph)] : [];
        },
        get componentProperties() {
          return current === iconView
            ? { Type:{type:'VARIANT',value:this.children[0].componentProperties.Type.value} }
            : { Type:{type:'VARIANT',value:current === emoji ? 'Emoji' : 'Icon'} };
        },
      };
      layer.children = main === iconView ? [instance(id+';4:1','Content',content)] : [];
      return layer;
    }
    const addonFrame = (id, ...children) => ({ id, name:'LeftAddon', type:'FRAME', visible:true, children });
    source.children = [addonFrame('5:1',instance('5:2','LeftAddon',placeholder))];
    target.children = [addonFrame('6:1',instance('6:2','LeftAddon',placeholder))];
    if (mode==='ambiguous') target.children[0].children.push(instance('6:3','LeftAddon',placeholder));
    const chosen = instance('I2:1;5:2','IconView',iconView,emoji);
    node.children = [addonFrame('I2:1;5:1',chosen)];
    node.overrides = [{id:chosen.id,overriddenFields:['mainComponent']}];
    let liveAddon;
    const swap = node.swapComponent.bind(node);
    node.swapComponent = next => {
      swap(next);
      liveAddon = instance('I2:1;6:2','LeftAddon',mode==='retained'?iconView:mode==='foreign'?foreign:placeholder,emoji);
      node.children = [addonFrame('I2:1;6:1',liveAddon)];
    };
    const result = await migrateComponent(node, source, target.key, {
      sourceFamilyKey:source.parent.key, targetFamilyKey:target.parent.key, nested:new Map(), bundled:true,
    });
    const success=mode==='retained'||mode==='reset';
    assert.equal(result.ok,success);
    assert.equal(await node.getMainComponentAsync(),success?target:source);
    const addon=node.children[0].children[0];
    assert.equal(await addon.getMainComponentAsync(),iconView);
    assert.equal(await addon.children[0].getMainComponentAsync(),emoji);
    assert.equal(addon.componentProperties.Type.value,'Emoji');
    assert.equal(Object.values(node.componentProperties)[0].value,'Пользовательский текст');
    assert.equal(addonWrites,mode==='reset'?1:0);
  });
}

test('Desktop inverted routes retain cached source parents and import the current Core sets', () => {
  assert.deepEqual(splitPublishedRoutes.map(route => [route.targetName, Object.keys(route.variants).length]), [
    ['[D] IconButton_Inverted', 40],
    ['[D] Tag_Filled_Inverted', 32],
    ['[D] Tag_Transparent_Inverted', 32],
  ]);
  for (const route of splitPublishedRoutes) {
    assert.notEqual(route.sourceKey, route.publishedSourceKey);
  }
  const transparent = routes.find(route => route.sourceName === '🔄 [D][Corporate] Tag' && route.targetName === '[D] Tag_Transparent');
  assert.equal(Object.keys(transparent.variants).length, 32);
});

for (const mode of ['library', 'cachedSource', 'wrongSource', 'wrongTarget']) {
  test('inverted swap verifies cached and current family membership ' + mode, async t => {
    const index = createOfflineAuditIndex(data.payload, data.dataId);
    for (const route of splitPublishedRoutes) {
      const [sourceKey, targetKey] = Object.entries(route.variants)[0];
      const { node, source, target } = swapFixture(t, false);
      source.key = sourceKey;
      target.key = targetKey;
      source.parent.key = mode === 'cachedSource' ? route.publishedSourceKey : route.sourceKey;
      target.parent.key = route.targetKey;
      if (mode === 'wrongSource') source.parent.key = 'another-source';
      if (mode === 'wrongTarget') target.parent.key = 'another-target';
      const replacement = index.replacement(sourceKey, source.parent.key, 'Desktop');
      assert.equal(replacement?.key, targetKey);
      const result = await migrateComponent(node, source, targetKey, replacement.migration);
      const success = mode === 'library' || mode === 'cachedSource';
      assert.equal(result.ok, success);
      assert.equal((await node.getMainComponentAsync()).key, success ? targetKey : sourceKey);
      assert.equal(Object.values(node.componentProperties)[0].value, 'Пользовательский текст');
    }
  });
}

test('restores fixed width after transferring nested text', async t => {
  const { node, source, target } = swapFixture(t, false);
  Object.assign(node, { width: 233, layoutSizingHorizontal: 'FIXED' });
  node.resize = (width, height) => Object.assign(node, { width, height });
  globalThis.figma.loadFontAsync = async () => {};
  const textLayer = (id, value, overriddenFields = []) => ({
    id, type: 'TEXT', name: 'Tag label', visible: true, characters: value,
    fontName: { family: 'Example', style: 'Regular' }, overrides: [], overriddenFields,
  });
  source.children = [textLayer('default-text', 'Library label')];
  const original = textLayer('source-text', 'Проверка Apollo');
  node.children = [original];
  node.overrides = [{ id: original.id, overriddenFields: ['characters'] }];
  const swap = node.swapComponent.bind(node);
  node.swapComponent = next => {
    swap(next);
    let value = 'Core label';
    const layer = textLayer('core-text', value);
    Object.defineProperty(layer, 'characters', {
      get: () => value,
      set: text => { value = text; node.width = 221; },
    });
    node.children = [layer];
  };
  const migrated = await migrateComponent(node, source, target.key, {
    sourceFamilyKey: source.parent.key, targetFamilyKey: target.parent.key,
    nested: new Map(), bundled: true,
  });
  assert.equal(migrated.ok, true);
  assert.equal(node.children[0].characters, 'Проверка Apollo');
  assert.equal(node.width, 233);
});

test('preserves Hug sizing when Figma reports its computed width as a text override', async t => {
  const { node, source, target } = swapFixture(t, false);
  node.width = 233;
  node.overrides = [{ id: node.id, overriddenFields: ['componentProperties', 'width', 'height'] }];
  const swap = node.swapComponent.bind(node);
  node.swapComponent = next => {
    swap(next);
    node.width = 221;
  };
  const migrated = await migrateComponent(node, source, target.key, {
    sourceFamilyKey: source.parent.key, targetFamilyKey: target.parent.key,
    nested: new Map(), bundled: true,
  });
  assert.equal(migrated.ok, true);
  assert.equal(node.layoutSizingHorizontal, 'HUG');
  assert.equal(node.width, 221);
  assert.equal(Object.values(node.componentProperties)[0].value, 'Пользовательский текст');
});

for (const lose of [false, true]) {
  test(lose ? 'missing explicit property rolls back the bundled swap' : 'bundled swap accepts mapped axes and preserves text across different structure', async t => {
    const { node, source, target } = swapFixture(t, lose);
    const result = await migrateComponent(node, source, target.key, {
      sourceFamilyKey: source.parent.key,
      targetFamilyKey: target.parent.key,
      nested: new Map(),
      bundled: true,
    });
    assert.equal(result.ok, !lose);
    assert.equal((await node.getMainComponentAsync()).key, lose ? source.key : target.key);
    assert.equal(Object.values(node.componentProperties)[0].value, 'Пользовательский текст');
    assert.equal(node.children.length, lose ? 0 : 1);
  });
}

test('an explicit icon keeps its slot type when Core uses a different default size', async t => {
  const { node, source, target } = swapFixture(t, false);
  function owner(id, type, glyph) {
    const defaults = { 'Icon-16#1': { type: 'INSTANCE_SWAP', value: glyph },
      'Icon 20#2': { type: 'INSTANCE_SWAP', value: 'default20' } };
    return {
      id, type: 'INSTANCE', name: 'LeftAddon', visible: true, children: [], overrides: [],
      componentProperties: Object.assign({ Type: { type: 'VARIANT', value: type } }, defaults),
      getMainComponentAsync: async () => ({ key: type, type: 'COMPONENT', children: [] }),
      setProperties(values) {
        for (const [key, value] of Object.entries(values)) this.componentProperties[key].value = value;
      },
    };
  }
  source.children = [owner('source-owner', 'Icon 16', 'default16')];
  node.children = [owner('source-instance-owner', 'Icon 16', 'user-glyph')];
  const baseSwap = node.swapComponent.bind(node);
  node.swapComponent = next => {
    baseSwap(next);
    node.children = [owner('core-instance-owner', 'Icon 20', 'default16')];
  };
  const result = await migrateComponent(node, source, target.key, {
    sourceFamilyKey: source.parent.key,
    targetFamilyKey: target.parent.key,
    nested: new Map(),
    bundled: true,
  });
  assert.equal(result.ok, true);
  assert.equal(node.children[0].componentProperties.Type.value, 'Icon 16');
  assert.equal(node.children[0].componentProperties['Icon-16#1'].value, 'user-glyph');
});

test('bundled swap bounds identity reads and records both sets of descendants', async t => {
  const { node, source, target } = swapFixture(t, false);
  const glyph = { type: 'INSTANCE_SWAP', value: 'user-icon' };
  source.parent.componentPropertyDefinitions['Icon#1'] = { type: glyph.type, defaultValue: 'default-icon' };
  node.componentProperties['Icon#1'] = glyph;
  const reads = { root: 0, legacy: 0, defaults: 0, core: 0, iconLookups: 0 };
  const main = { type: 'COMPONENT', key: 'nested' };
  const nested = (id, counter) => ({
    id, name: id.at(-1), type: 'INSTANCE', visible: true, children: [], componentProperties: {},
    async getMainComponentAsync() { reads[counter]++; return main; },
  });
  source.children = [nested('default-1', 'defaults'), nested('default-2', 'defaults')];
  node.children = [nested('legacy-1', 'legacy'), nested('legacy-2', 'legacy')];
  const getMain = node.getMainComponentAsync;
  node.getMainComponentAsync = () => { reads.root++; return getMain(); };
  const getNode = globalThis.figma.getNodeByIdAsync;
  globalThis.figma.getNodeByIdAsync = id => { reads.iconLookups++; return getNode(id); };
  const swap = node.swapComponent.bind(node);
  node.swapComponent = next => {
    swap(next);
    node.children.push(nested('core-1', 'core'), nested('core-2', 'core'));
    node.componentProperties['Icon#1'] = glyph;
  };
  let verified;
  const result = await migrateComponent(node, source, target.key, {
    sourceFamilyKey: source.parent.key, targetFamilyKey: target.parent.key, nested: new Map(), bundled: true,
  }, { assertCurrent() {}, beforeWrite() {}, recordComponentSwap(swap) { verified = swap; } });
  assert.equal(result.ok, true);
  assert.deepEqual(reads, { root: 3, legacy: 4, defaults: 0, core: 0, iconLookups: 0 });
  assert.deepEqual(verified.descendantIds, new Set(['legacy-1', 'legacy-2', 'core-1', 'core-2', '2:2']));
  assert.equal(node.componentProperties['Label#2'].value, 'Пользовательский текст');
  assert.equal(node.componentProperties['Icon#1'].value, 'user-icon');
});

test('bundled swap still refuses a nested text edit while Core is loading', async t => {
  const { node, source, target } = swapFixture(t, false);
  const text = { id: '2:2', name: 'Text', type: 'TEXT', visible: false, characters: 'Before' };
  node.children = [text];
  globalThis.figma.importComponentByKeyAsync = async () => { text.characters = 'Edited'; return target; };
  let started = false;
  await assert.rejects(migrateComponent(node, source, target.key, {
    sourceFamilyKey: source.parent.key, targetFamilyKey: target.parent.key, nested: new Map(), bundled: true,
  }, { assertCurrent() {}, beforeWrite() { started = true; } }), /AUDIT_ACTION_SOURCE_CHANGED/);
  assert.equal(started, false);
  assert.equal(await node.getMainComponentAsync(), source);
  assert.equal(node.children[0].characters, 'Edited');
});

for (const ignoreNestedSwap of [false, true]) {
  test(ignoreNestedSwap ? 'unconfirmed mapped nested swap rolls back the root' : 'bundled swap transfers the mapped nested variant', async t => {
    const { node, source, target } = swapFixture(t, false);
    const component = key => ({ type: 'COMPONENT', key });
    const legacyDefault = component('legacy-default');
    const legacyChoice = component('legacy-choice');
    const coreDefault = component('core-default');
    const coreChoice = component('core-choice');
    const nested = (id, main) => ({
      id, name: 'Nested', type: 'INSTANCE', visible: true, children: [], componentProperties: {},
      getMainComponentAsync: async () => main,
      swapComponent(next) { if (!ignoreNestedSwap) main = next; },
    });
    source.children = [nested('definition', legacyDefault)];
    node.children = [nested('before', legacyChoice)];
    const swap = node.swapComponent.bind(node);
    node.swapComponent = next => { swap(next); node.children = [nested('after', coreDefault)]; };
    const imports = [];
    globalThis.figma.importComponentByKeyAsync = async key => {
      imports.push(key);
      return key === target.key ? target : coreChoice;
    };
    const result = await migrateComponent(node, source, target.key, {
      sourceFamilyKey: source.parent.key, targetFamilyKey: target.parent.key,
      nested: new Map([[legacyChoice.key, coreChoice.key]]), bundled: true,
    });
    assert.deepEqual(imports, [target.key, coreChoice.key]);
    assert.equal(result.ok, !ignoreNestedSwap);
    assert.equal(await node.getMainComponentAsync(), ignoreNestedSwap ? source : target);
    assert.equal(await node.children[0].getMainComponentAsync(), ignoreNestedSwap ? legacyChoice : coreChoice);
    assert.equal(Object.values(node.componentProperties)[0].value, 'Пользовательский текст');
  });
}

function migrationCase(t, before=[], defaults=[], live=[], core=[], lost=false) {
  const {node, source, target} = swapFixture(t, lost);
  const swap = node.swapComponent.bind(node);
  node.children = before;
  source.children = defaults;
  target.children = core;
  node.swapComponent = next => { swap(next); node.children = live; };
  const migration = {sourceFamilyKey: source.parent.key, targetFamilyKey: target.parent.key, nested: new Map(), bundled: true};
  const state = {node, source, target, figma: globalThis.figma, migration};
  const control = {assertCurrent(){}, beforeWrite(){}, recordComponentSwapFailure(failure){ state.failure = failure; }};
  return Object.assign(state, {control, run: () => migrateComponent(node, source, target.key, migration, control)});
}
const addonFrame = (id, opacity) => ({id,type:'FRAME',name:'LeftAddon',visible:true,children:[],opacity});
for (const mode of ['keep','opacity','visibility','property','descendant','axes']) {
  test('final bundled read after resize: '+mode, async t => {
    const child = addonFrame('source', .43), after = addonFrame('live', .43);
    const h = migrationCase(t,[child],[addonFrame('default',1)],[after],[addonFrame('core',1)]);
    h.node.overrides = [{id:child.id, overriddenFields:['opacity','visible']}];
    h.node.layoutSizingHorizontal = 'FIXED';
    const swap = h.node.swapComponent;
    h.node.swapComponent = next => { swap(next); h.node.width = 40; };
    h.node.resize = width => {
      h.node.width = width;
      if(mode==='opacity') after.opacity = 1;
      if(mode==='visibility') after.visible = false;
      if(mode==='property') h.node.componentProperties['Label#2'].value = 'reset';
      if(mode==='descendant') h.node.children = [addonFrame('other', 1)];
      if(mode==='axes') h.target.variantProperties = {View:'Muted'};
    };
    const result = await h.run();
    assert.equal(result.ok, mode==='keep');
    if(!result.ok) assert.equal(h.failure.outcome, 'restored');
  });
}

for(const mode of ['override','parent','position','page']) {
  test('source changed during import: '+mode, async t=>{
    const child = addonFrame('source',1);
    const h = migrationCase(t,[child],[addonFrame('default',1)],[addonFrame('live',1)]);
    h.node.x=5;
    h.figma.importComponentByKeyAsync=async()=>{
      if(mode==='override'){child.opacity=.4;h.node.overrides=[{id:child.id,overriddenFields:['opacity']}];}
      if(mode==='parent')h.node.parent={id:'moved',type:'FRAME',parent:h.node.parent};
      if(mode==='position')h.node.x=6;
      if(mode==='page')h.figma.currentPage={id:'other',type:'PAGE',selection:[]};
      return h.target;
    };
    await assert.rejects(h.run,/AUDIT_ACTION_SOURCE_CHANGED/);
    assert.equal(await h.node.getMainComponentAsync(),h.source);
  });
}
for(const mode of ['position','slot','foreign','page','close']){
  test('never acknowledge unsafe Undo: '+mode, async t=>{
    const slot = {type:'SLOT',id:'slot',name:'Slot',visible:true,children:[addonFrame('inside',.7)]};
    const h = migrationCase(t,[slot],[],[],[],true);
    h.node.x=9;
    let undos=0;
    const undo=h.figma.triggerUndo;
    h.figma.triggerUndo=()=>{
      undos++;undo();
      if(mode==='position')h.node.x=20;
      if(mode==='slot')slot.children[0].id='other';
    };
    if(mode==='foreign'||mode==='close')h.control.canUndoComponentSwap=()=>false;
    if(mode==='page'){
      const swap=h.node.swapComponent;
      h.node.swapComponent=n=>{swap(n);h.figma.currentPage={id:'new',selection:[]};};
    }
    assert.equal((await h.run()).ok,false);
    assert.equal(h.failure.outcome,'unverified');
    assert.equal(undos,['position','slot'].includes(mode)?1:0);
  });
}
function styledLabel(id, color, start=0, size=21, accent='user') {
  const paint = name=>({type:'SOLID',boundVariables:{color:{type:'VARIABLE_ALIAS',id:name}},color:{r:0,g:0,b:0}});
  const fills = [paint(color)];
  return {id, type:'TEXT',name:'Label',visible:true,characters:'ABCD',fills,
    boundVariables:{fills:[fills[0].boundVariables.color],textRangeFills:[...new Set([accent,color])].map(id=>({type:'VARIABLE_ALIAS',id}))},
    getStyledTextSegments:()=>[0,1,2,3].map(i=>({start:i,end:i+1,fontSize:i<2?size:14,fills:i>=start&&i<start+2?[paint(accent)]:fills}))};
}
for(const mode of ['default','explicit','lost','shift','size']){
  test('range formatting: '+mode,async t=>{
    const plain=(id,color)=>{
      const layer=styledLabel(id,color,0,14,color);
      delete layer.boundVariables.textRangeFills;
      return layer;
    };
    const source=styledLabel('text','corp',0,21,mode==='default'?'corp':'user');
    const live=styledLabel('live','core',mode==='shift'?1:0,mode==='size'?14:21,['lost','default'].includes(mode)?'core':'user');
    const h=migrationCase(t,[source],[plain('base','corp')],[live],[plain('core','core')]);
    h.node.overrides=[{id:source.id,overriddenFields:['styledTextSegments']}];
    const result=await h.run();
    assert.equal(result.ok,mode==='default'||mode==='explicit');
    if(!result.ok)assert.equal(h.failure.outcome,'restored');
  });
}

for (const mode of ['mixed', 'merged', 'unproven alias', 'late text', 'late stroke']) {
  test('range paint with mixed style and outline: '+mode, async t=>{
    const source=styledLabel('original','corp'),live=styledLabel('after','core');
    const base=styledLabel('base','corp',0,14,'corp'),core=styledLabel('default','core',0,14,'core');
    const h=migrationCase(t,[source],[base],[live],[core]);
    h.node.overrides=[{id:source.id,overriddenFields:['styledTextSegments','textStyleId','fills','strokes','opacity']}];
    for (const layer of [source,live]) Object.assign(layer,{opacity:.52,textStyleId:h.figma.mixed,
      fills:h.figma.mixed,strokes:[{type:'SOLID',color:{r:1,g:0,b:0}}]});
    if(mode==='merged'){
      const [first,,last]=live.getStyledTextSegments();
      live.getStyledTextSegments=()=>[Object.assign({},first,{end:2}),Object.assign({},last,{end:4})];
      live.boundVariables.textRangeFills.reverse();
    }
    if(mode==='unproven alias')live.boundVariables.textRangeFills[0].id='other';
    if(mode==='late text')live.characters='XXXX';
    if(mode==='late stroke')live.strokes=[];
    const result=await h.run();
    assert.equal(result.ok,['mixed','merged'].includes(mode));
    if(!result.ok)assert.equal(h.failure.outcome,'restored');
  });
}
for(const when of ['before','after']){
  test('Stop '+when+' first write',async t=>{
    const h=migrationCase(t);
    let stopped=false,undos=0;
    const swap=h.node.swapComponent,undo=h.figma.triggerUndo;
    h.figma.triggerUndo=()=>{undos++;undo();};
    h.control.assertCurrent=()=>{if(stopped)throw Error('AUDIT_CANCELLED');};
    h.figma.importComponentByKeyAsync=async()=>{stopped=when==='before';return h.target;};
    h.node.swapComponent=next=>{swap(next);stopped=true;};
    if(when==='before')await assert.rejects(h.run,/AUDIT_CANCELLED/);
    else {assert.equal((await h.run()).ok,false);assert.equal(h.failure.outcome,'restored');}
    assert.equal(undos,when==='before'?0:1);
    assert.equal(await h.node.getMainComponentAsync(),h.source);
  });
}
