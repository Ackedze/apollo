const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createPickerCatalog}=require('../../src/skills/reglyph/catalog');
const icons=[
  {key:'solid',name:'Card Solid',baseName:'Карточка',familyId:'card',properties:{Style:'Solid'}},
  {key:'line',name:'Card Line',baseName:'Карточка',searchDescription:'Оплата ёлки',familyId:'card',width:24,height:24,properties:{Style:'Line',Color:'False'}},
  {key:'ten',name:'Test 10',familyId:'ten'},
  {key:'two',name:'Test 2',familyId:'two'},
  {key:'other',name:'Other',familyId:'other'}
];
const catalog={newIcons:icons,iconCategories:[
  {id:'payments',name:'Платежи',familyIds:['card']},
  {id:'shared',name:'Общие',familyIds:['card']},
  {id:'numbers',name:'Номера',familyIds:['ten','two']}
]};
const keys=groups=>groups.map(group=>[group.id,group.items.map(icon=>icon.key)]);
test('search preserves category order, overlapping categories, normalized words and numeric sorting',()=>{
  const index=createPickerCatalog(catalog,'default'),row={oldKey:'old'};
  assert.deepEqual(keys(index.options(row,'ОПЛ ёлк')),[['payments',['line']],['shared',['line']]]);
  assert.deepEqual(keys(index.options(row,'test')),[['numbers',['two','ten']]]);
  assert.deepEqual(keys(index.options(row,'other')),[['uncategorized',['other']]]);
  assert.deepEqual(index.options(row,'absent'),[]);
});
test('source identity and each source override are excluded even across repeated queries',()=>{
  const index=createPickerCatalog(catalog,'default'),row={oldKey:'line',sourceKeys:{a:'two',b:'other'}};
  assert.deepEqual(keys(index.options(row,'')),[['numbers',['ten']]]);
  assert.deepEqual(keys(index.options(row,'test')), [['numbers',['ten']]]);
  assert.deepEqual(keys(index.options({oldKey:'old'},'test')), [['numbers',['two','ten']]]);
});
test('service recommendations retain their names/IDs and do not mix with the remaining options',()=>{
  const index=createPickerCatalog(catalog,'services');
  const row={oldKey:'old',candidates:[{newKey:'two',serviceNames:['Тест ёлки'],serviceIds:['service-1']},{newKey:'ten',serviceNames:['Тест ёлки'],serviceIds:['selected-token']}]};
  assert.deepEqual(keys(index.options(row,'тест ёлк')),[['recommended',['two','ten']]]);
  assert.deepEqual(keys(index.options(row,'selected token')),[['recommended',['ten']]]);
  assert.deepEqual(keys(index.options(row,'other')),[['all',['other']]]);
});

test('Desktop filters by exact slot size before choosing one representative per family',()=>{
  const catalog={newIcons:[
    ...icons,
    {key:'small',name:'Card Line',familyId:'card',width:20,height:20,properties:{Style:'Line',Color:'False'}},
    {key:'rect',name:'Card Rect',familyId:'rect',width:20,height:24}
  ]};
  const index=createPickerCatalog(catalog,'default');
  assert.deepEqual(keys(index.options({oldKey:'old',desktopContent:{targetSize:20}},'card')),[['all',['small']]]);
  assert.deepEqual(keys(index.options({oldKey:'old',desktopContent:{targetSize:24}},'card')),[['all',['line']]]);
  assert.deepEqual(keys(index.options({oldKey:'old'},'card')),[['all',['line','rect']]]);
});

test('Button picker offers only monochrome Line icons of the required size',()=>{
  const catalog={newIcons:[
    {key:'line',name:'Line',width:20,height:20,properties:{Style:'Line',Color:'False'}},
    {key:'solid',name:'Solid',width:20,height:20,properties:{Style:'Default',Color:'False'}},
    {key:'color',name:'Color',width:20,height:20,properties:{Style:'Line',Color:'True'}},
    {key:'large',name:'Large',width:24,height:24,properties:{Style:'Line',Color:'False'}}
  ]};
  const index=createPickerCatalog(catalog,'default');
  assert.deepEqual(keys(index.options({oldKey:'old',desktopContent:{targetSize:20}},'')),[['all',['color','line','solid']]]);
  const desktopContent={targetSize:20,targetStyle:'Line',targetColor:'False'};
  assert.deepEqual(keys(index.options({oldKey:'old',desktopContent},'')),[['all',['line']]]);
});
