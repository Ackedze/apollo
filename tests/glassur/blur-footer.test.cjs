const test=require('node:test'),assert=require('node:assert/strict'),{createGlassyBlurFooter}=require('../../src/skills/glassur/blur-footer.js');
function fixture(lgKeyboard=false){
 const nodes=new Map();let serial=0;
 function node(name,type='FRAME',children=[]){const n={id:'f'+serial++,name,type,children:[],visible:true,opacity:1,layoutPositioning:'AUTO',layoutMode:'VERTICAL',layoutSizingVertical:'HUG',layoutSizingHorizontal:'FIXED',width:393,height:100,x:0,y:0,itemSpacing:0,paddingTop:0,paddingBottom:0,paddingLeft:0,paddingRight:0,fills:[],effects:[],boundVariables:{},getMainComponentAsync:async()=>({key:'keyboard-key'}),insertChild(i,c){if(c.parent)c.parent.children.splice(c.parent.children.indexOf(c),1);this.children.splice(i,0,c);c.parent=this;},remove(){this.parent.children.splice(this.parent.children.indexOf(this),1);this.removed=true;}};nodes.set(n.id,n);children.forEach((c,i)=>n.insertChild(i,c));return n;}
 const figma={getNodeByIdAsync:async id=>nodes.get(id)},catalog={patterns:require('../fixtures/glassur-catalog.json').patterns,sources:[{family:'keyboards',key:'keyboard-key',variants:[]}],targets:lgKeyboard?[{id:'9544:6958',key:'lg-keyboard',variants:[]}]:[]};return{node,recipe:createGlassyBlurFooter(figma,catalog)};
}
for(const mode of ['Light','Dark'])test('footer uses exact '+mode+' fills and keeps content order',async()=>{
 const {node,recipe}=fixture(),button=node('Button','INSTANCE'),keyboard=node('(n)Keyboard','INSTANCE'),footer=node('Button & keyboard','FRAME',[button,keyboard]);node('Screen','FRAME',[footer]);
 const plan=await recipe.plan(footer,{mode});await recipe.apply(footer,plan);
 assert.equal(footer.name,'BlurFooter');assert.deepEqual(footer.children,[button,keyboard]);assert.equal(footer.effects[0].radius,50);assert.equal(footer.fills.length,mode==='Dark'?2:1);
 assert.equal(footer.fills[0].opacity,mode==='Dark'?.9:.75);assert.equal(footer.fills[0].blendMode,mode==='Dark'?'NORMAL':'HARD_LIGHT');
 if(mode==='Dark'){assert.equal(footer.fills[0].color.r,28/255);assert.equal(footer.fills[1].blendMode,'OVERLAY');assert.equal((await recipe.plan(footer)).mode,'Dark');}
 assert.equal((await recipe.plan(footer,{mode})).changed,false);
});
test('nested footer and keyboard wrappers flatten into one frame without losing nodes',async()=>{
 const {node,recipe}=fixture(),extra=node('Extra','INSTANCE'),button=node('Button','INSTANCE'),keyboard=node('(n)Keyboard','INSTANCE'),old=node('BlurFooter','FRAME',[extra,button]),carrier=node('Keyboard container','FRAME',[keyboard]),root=node('Bottom','FRAME',[old,carrier]);node('Screen','FRAME',[root]);
 assert.equal(recipe.candidate(root),true);await recipe.apply(root,await recipe.plan(root,{mode:'Light'}));
 assert.deepEqual(root.children,[extra,button,keyboard]);assert.equal(old.removed,true);assert.equal(carrier.removed,true);
});
test('LG Keyboard restores its native Background without changing keycaps, buttons or properties',async()=>{
  const {node,recipe}=fixture(true),native={type:'SOLID',opacity:.88,boundVariables:{color:{id:'VariableID:2abd745750912eba34f3378bea94d04a4970cbad/8680:681'}}};
  const background=node('Renamed background'),keycap=node('Keycap'),button=node('Button','INSTANCE');background.fills=[];keycap.fills=[{type:'SOLID',color:{r:1,g:1,b:1}}];button.fills=[{type:'SOLID',color:{r:0,g:0,b:0}}];button.getMainComponentAsync=async()=>({key:'button-key'});
  const keyboard=node('(n)Keyboard','INSTANCE',[background,keycap]);keyboard.fills=[{type:'SOLID',opacity:.27}];keyboard.componentProperties={TopBar:false,Language:'ru'};
  const master={key:'lg-keyboard',fills:[],children:[{type:'FRAME',fills:[native]},{type:'FRAME',fills:[]}]};keyboard.getMainComponentAsync=async()=>master;
  const footer=node('BlurFooter','FRAME',[button,keyboard]);node('Screen','FRAME',[footer]);
  await recipe.apply(footer,await recipe.plan(footer,{mode:'Light'}));assert.equal(keyboard.fills.length,0);assert.deepEqual(background.fills,[native]);assert.equal(keycap.fills.length,1);assert.equal(button.fills.length,1);assert.deepEqual(keyboard.componentProperties,{TopBar:false,Language:'ru'});
  assert.equal((await recipe.plan(footer,{mode:'Light'})).changed,false);
});
test('footer clears only an approved ButtonView bottom padding of exactly 44, including its binding',async()=>{
 const {node,recipe}=fixture(),buttons=[44,40,16].map(p=>{const n=node('Renamed button','INSTANCE');n.paddingBottom=p;n.getMainComponentAsync=async()=>({key:'button-key',name:'ButtonView / Primary'});return n;});
 const other=node('ButtonView','INSTANCE');other.paddingBottom=44;other.getMainComponentAsync=async()=>({key:'other-key',name:'Other control'});
 const footer=node('BlurFooter','FRAME',[...buttons,other]);node('Screen','FRAME',[footer]);let unbound=false;buttons[0].boundVariables.paddingBottom={id:'spacing44'};buttons[0].setBoundVariable=(k,v)=>{assert.equal(k,'paddingBottom');assert.equal(v,null);unbound=true;};
 await recipe.apply(footer,await recipe.plan(footer,{mode:'Light'}));assert.deepEqual(buttons.map(n=>n.paddingBottom),[0,40,16]);assert.equal(other.paddingBottom,44);assert.equal(unbound,true);assert.equal((await recipe.plan(footer,{mode:'Light'})).changed,false);
});
test('an adjacent keyboard container joins the existing footer while unrelated screen content stays',async()=>{
 const {node,recipe}=fixture(),button=node('Button','INSTANCE'),keyboard=node('(n)Keyboard','INSTANCE'),footer=node('BlurFooter','FRAME',[button]),carrier=node('Keyboard container','FRAME',[keyboard]),content=node('Content');const screen=node('Screen','FRAME',[content,footer,carrier]);
 assert.equal(recipe.candidate(screen),false);await recipe.apply(footer,await recipe.plan(footer,{mode:'Dark'}));assert.deepEqual(screen.children,[content,footer]);assert.deepEqual(footer.children,[button,keyboard]);
});
test('screens with content and footer are not treated as footer groups; styled carriers stop before mutation',async()=>{
 const {node,recipe}=fixture(),footer=node('BlurFooter'),content=node('Content'),screen=node('Screen','FRAME',[content,footer]);assert.equal(recipe.candidate(screen),false);
 const keyboard=node('(n)Keyboard','INSTANCE'),carrier=node('Keyboard carrier','FRAME',[keyboard]);carrier.fills=[{type:'SOLID'}];const root=node('Button & keyboard','FRAME',[footer,carrier]);node('Canvas','FRAME',[root]);await assert.rejects(()=>recipe.plan(root),e=>e.code==='blur-footer-structure');assert.equal(root.children.length,2);
});
