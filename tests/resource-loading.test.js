const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {createResourceLoading, loadUiFonts} = require('../src/resource-loading');
const tick = () => new Promise(resolve => setImmediate(resolve));
const markup = '<section id="apollo-resource-loading" tabindex="-1"><h1 id="apollo-resource-title"></h1><p id="apollo-resource-detail"></p><button id="apollo-resource-indicator" disabled></button><button id="apollo-resource-retry" hidden>Повторить</button><button id="apollo-resource-close">Закрыть</button></section><div id="design-check-root" inert><input value="Черновик"><button id="action">Проверить</button></div>';
function harness() {
  const dom=new JSDOM(markup,{pretendToBeVisual:true}),messages=[];let sequence=0;
  let now=0,serial=0;const timers=new Map();
  Object.defineProperty(dom.window.performance,'now',{value:()=>now});
  dom.window.setTimeout=(callback,delay)=>{const id=++serial;timers.set(id,{at:now+delay,callback});return id;};
  dom.window.clearTimeout=id=>timers.delete(id);
  const advance=async ms=>{const end=now+ms;for(;;){const next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;timers.delete(next[0]);next[1].callback();await tick();}now=end;await tick();};
  const loading=createResourceLoading({document:dom.window.document,send:m=>messages.push(m),createId:()=>String(++sequence),buildId:'a'.repeat(64)});
  const reply=(request=messages.at(-1),extra={})=>loading.accept({type:'apollo-resource-result',requestId:request.requestId,buildId:request.buildId,...extra});
  return {dom,messages,loading,reply,advance,close(){loading.close();dom.window.close();}};
}
test('all local files and the matching main build must finish before any action',async()=>{
  const h=harness(),d=h.dom.window.document;let finishFiles,actions=0;
  const files=new Promise(resolve=>finishFiles=resolve);d.querySelector('#action').onclick=()=>actions++;
  try {
    const work=h.loading.start(report=>{report('fonts.css');return files;});await tick();
    assert.match(d.querySelector('h1').textContent,/Загружаю файлы/);assert.equal(d.querySelector('#apollo-resource-detail').textContent,'fonts.css');
    assert(d.querySelector('#design-check-root').hasAttribute('inert'));
    d.querySelector('#action').click();assert.equal(actions,0);
    const key=new h.dom.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true});d.querySelector('#action').dispatchEvent(key);assert(key.defaultPrevented);
    assert.throws(()=>h.loading.assertReady());assert.equal(h.loading.allowMessage({type:'audit'}),false);
    assert(h.loading.allowMessage({type:'reglyph-context'}));assert(h.loading.allowMessage({type:'glassur-context'}));
    assert.equal(h.loading.allowMessage({type:'reglyph-request'}),false);assert.equal(h.loading.allowMessage({type:'glassur-request'}),false);
    h.reply();await tick();assert.equal(h.loading.ready(),false);
    finishFiles();await tick();await h.advance(2499);assert.equal(h.loading.ready(),false);
    assert(!d.querySelector('#apollo-resource-loading').hidden);
    await h.advance(1);assert.equal(d.querySelector('#apollo-resource-loading').dataset.state,'revealing');
    assert(d.querySelector('#apollo-resource-loading').hidden);
    assert(d.querySelector('#design-check-root').hasAttribute('inert'));d.querySelector('#action').click();assert.equal(actions,0);
    await h.advance(1021);assert.equal(h.loading.ready(),false);
    await h.advance(1);await work;assert(h.loading.ready());assert(d.querySelector('#apollo-resource-loading').hidden);
    assert(!d.querySelector('#design-check-root').hasAttribute('inert'));assert.equal(actions,0);
    d.querySelector('#action').click();assert.equal(actions,1);
  }finally{h.close();}
});
test('native index progress stays in Loading and its failure cannot unlock the interface',async()=>{
 const h=harness(),d=h.dom.window.document;
 try{
  const work=h.loading.start(async()=>{});await tick();h.loading.reportNative('athena-audit.json — 2.5 МБ');
  await h.advance(6000);assert.equal(h.loading.ready(),false);assert.equal(d.querySelector('#apollo-resource-detail').textContent,'athena-audit.json — 2.5 МБ');
  h.reply(undefined,{error:'AUDIT_ATHENA_INDEX_UNAVAILABLE'});await tick();await h.advance(0);await work;
  assert.equal(h.loading.ready(),false);assert(!d.querySelector('#apollo-resource-retry').hidden);assert(!d.querySelector('#apollo-resource-loading').hidden);
 }finally{h.close();}
});
test('failure keeps the draft and block; retry ignores stale or malformed readiness',async()=>{
  const h=harness(),d=h.dom.window.document;let attempts=0;
  try{
    const first=h.loading.start(()=>{if(++attempts===1)throw Error('synthetic missing file');});await tick();await h.advance(2500);await first;
    assert.equal(h.loading.ready(),false);assert(!d.querySelector('#apollo-resource-retry').hidden);
    assert(d.querySelector('[role=alert]'));assert.equal(d.querySelector('input').value,'Черновик');
    const old=h.messages.at(-1);d.querySelector('#apollo-resource-retry').click();await tick();
    h.reply(old);assert.equal(h.loading.ready(),false);
    h.reply(h.messages.at(-1),{untrusted:'extra'});await tick();await h.advance(2500);assert.equal(h.loading.ready(),false);
    d.querySelector('#apollo-resource-retry').click();await tick();h.reply();await tick();
    await h.advance(3522);assert(h.loading.ready());assert.equal(d.querySelector('input').value,'Черновик');
  }finally{h.close();}
});
test('slow files do not add another minimum wait; closing cancels the reveal',async()=>{
 const h=harness();let finish;
 try{
  const work=h.loading.start(()=>new Promise(resolve=>finish=resolve));h.reply();await tick();
  await h.advance(6000);assert.equal(h.loading.ready(),false);
  finish();await tick();assert.equal(h.dom.window.document.querySelector('#apollo-resource-loading').dataset.state,'revealing');
  h.loading.close();await h.advance(4000);await work;assert.equal(h.loading.ready(),false);
 }finally{h.close();}
});
test('reduced motion still holds the screen for 2.5 seconds and skips the fade',async()=>{
 const h=harness();h.dom.window.matchMedia=()=>({matches:true});
 try{const work=h.loading.start(async()=>{});h.reply();await tick();await h.advance(2499);assert.equal(h.loading.ready(),false);await h.advance(1);await work;assert(h.loading.ready());}
 finally{h.close();}
});
test('real animation completion releases the gate; unrelated animation events do not',async()=>{
 const h=harness(),d=h.dom.window.document,panel=d.createElement('div');panel.className='design-check-background';panel.getAnimations=()=>[];d.querySelector('#design-check-root').append(panel);
 try{
  const work=h.loading.start(async()=>{});h.reply();await tick();await h.advance(2500);
  const event=name=>{const e=new h.dom.window.Event('animationend',{bubbles:true});Object.defineProperty(e,'animationName',{value:name});panel.dispatchEvent(e);};
  event('other');await h.advance(1100);assert.equal(h.loading.ready(),false);
  event('apollo-panel-reveal');await work;assert(h.loading.ready());
 }finally{h.close();}
});
test('each required font file must actually load',async()=>{
  let calls=[];await loadUiFonts({fonts:{load:async font=>{calls.push(font);return [{status:'loaded'}];}}});assert.equal(calls.length,3);
  await assert.rejects(loadUiFonts({fonts:{load:async()=>[]}}));
});

test('missing main readiness becomes an error with Retry instead of permanent Loading',async()=>{
 const h=harness(),d=h.dom.window.document;
 try{
  void h.loading.start(async()=>{});await tick();
  await h.advance(45000);
  assert.match(d.querySelector('h1').textContent,/Не удалось/);
  assert.equal(d.querySelector('#apollo-resource-retry').hidden,false);
  assert.equal(h.loading.ready(),false);
  assert(d.querySelector('#design-check-root').hasAttribute('inert'));
  const stale=h.messages.at(-1);d.querySelector('#apollo-resource-retry').click();await tick();
  h.reply(stale);await h.advance(2500);assert.equal(h.loading.ready(),false);
  h.reply();await tick();await h.advance(1022);assert.equal(h.loading.ready(),true);
 }finally{h.close();}
});

test('only correlated monotonic preparation progress extends the readiness watchdog',async()=>{
 const h=harness(),d=h.dom.window.document;
 try{
  void h.loading.start(async()=>{});await tick();const request=h.messages.at(-1);
  const progress={type:'apollo-resource-progress',requestId:request.requestId,buildId:request.buildId,stage:'athena-verify',sequence:1};
  await h.advance(30000);assert(h.loading.accept(progress));
  assert.match(d.querySelector('#apollo-resource-detail').textContent,/Проверяю athena-audit/);
  await h.advance(30000);assert.equal(d.querySelector('#apollo-resource-retry').hidden,true);
  for(const invalid of [progress,{...progress,requestId:'foreign',sequence:2},{...progress,sequence:2,raw:'forged'},
    {...progress,sequence:2,stage:'unknown'},{...progress,sequence:2,stage:new String('athena-verify')}])h.loading.accept(invalid);
  await h.advance(15000);assert.match(d.querySelector('h1').textContent,/Не удалось/);
 }finally{h.close();}
});

test('a stalled local preparation is bounded even after main is ready',async()=>{
 const h=harness(),d=h.dom.window.document;
 try{
  void h.loading.start(report=>{report('fonts.css');return new Promise(()=>{});});
  await tick();h.reply();await tick();
  h.loading.reportNative('late native progress');
  assert.equal(d.querySelector('#apollo-resource-detail').textContent,'fonts.css');
  await h.advance(45000);
  assert.match(d.querySelector('h1').textContent,/Не удалось/);
  assert.equal(d.querySelector('#apollo-resource-loading').dataset.errorCode,'RESOURCE_PREPARATION_TIMEOUT');
  assert.equal(h.loading.ready(),false);
 }finally{h.close();}
});

test('the actual editorial decoder prepares once and its actions wait for iframe readiness',async()=>{
  const {gzipSync}=require('node:zlib');
  const {createEditorialMvpUi}=require('../src/skills/editorial-mvp/ui');
  const dom=new JSDOM('<button id="opener">Открыть</button>',{pretendToBeVisual:true});
  const previous={window:global.window,document:global.document};global.window=dom.window;global.document=dom.window.document;
  const d=dom.window.document,messages=[];let ready=false;
  const html='<p>Авторский интерфейс</p>',bytes=gzipSync(html),alphabet=Array.from({length:85},(_,i)=>String.fromCharCode(33+i)).join('');let encoded='';
  for(let offset=0;offset<bytes.length;offset+=4){let value=0;for(let i=0;i<4;i++)value=value*256+(bytes[offset+i]||0);const chars=Array(5);for(let i=4;i>=0;i--){chars[i]=alphabet[value%85];value=Math.floor(value/85);}encoded+=chars.join('');}
  const asset=d.createElement('script');asset.id='apollo-editorial-mvp-asset';asset.type='text/plain';asset.dataset.bytes=String(bytes.length);asset.dataset.alphabet=alphabet;asset.textContent=encoded;d.body.append(asset);
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  const ui=createEditorialMvpUi(m=>messages.push(m),()=> 'test-session',()=>ready);
  try{
    await ui.open('task-passport',d.querySelector('#opener'));assert.equal(d.querySelector('dialog'),null);
    const first=ui.prepare();assert.equal(ui.prepare(),first);assert.equal(await first,html);assert.equal(ui.prepare(),first);
    ready=true;await ui.open('task-passport',d.querySelector('#opener'));
    const frame=d.querySelector('iframe');assert(frame.hidden);assert.equal(frame.srcdoc,html);assert.equal(messages.length,0);
    const fromFrame=data=>dom.window.dispatchEvent(new dom.window.MessageEvent('message',{source:frame.contentWindow,data}));
    fromFrame({pluginMessage:{type:'create-passport'}});assert.equal(messages.length,0);
    fromFrame({apolloEditorialReady:true});assert(!frame.hidden);assert.equal(messages.at(-1).type,'editorial-mvp-open');
    d.querySelector('header button').click();
  }finally{dom.window.close();global.window=previous.window;global.document=previous.document;}
});

for(const offline of [false,true])test(offline
  ? 'compiled main and UI unlock with the bundled Athena and Liquid Glass pair when all fetches fail'
  : 'compiled Loading reuses the Cancel spinner, keeps Proxy transfer in Loading and does not auto-start a model',async t=>{
  const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
  const {VirtualConsole}=require('jsdom'),root=path.join(__dirname,'..'),errors=[],posts=[],requests=[];
  const virtualConsole=new VirtualConsole();virtualConsole.on('jsdomError',error=>errors.push(error.message));
  const dom=new JSDOM(fs.readFileSync(path.join(root,'dist/ui.html'),'utf8'),{runScripts:'outside-only',pretendToBeVisual:true,url:'https://apollo-loading-fixture.invalid/',virtualConsole});
  const w=dom.window,d=w.document;
  Object.assign(w,{TextEncoder,TextDecoder,Blob,Response,Headers,Request,AbortController,DecompressionStream});
  w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}});
  w.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};w.HTMLElement.prototype.scrollIntoView=function(){};
  Object.defineProperty(d,'fonts',{value:{load:async()=>[{status:'loaded'}],ready:Promise.resolve(),check:()=>true}});
  let stream;
  w.fetch=async url=>{
    requests.push(String(url));
    if(!offline&&String(url)==='http://localhost:3001/v1/audit-data/compact-index')
      return new Response(new ReadableStream({start(controller){stream=controller;}}));
    throw TypeError('ECONNREFUSED');
  };
  w.HTMLImageElement.prototype.decode=async function(){assert.match(this.src,/^data:image\//);};
  const fromMain=message=>w.dispatchEvent(new w.MessageEvent('message',{source:w,data:{pluginMessage:message}}));
  w.postMessage=({pluginMessage:message}={})=>{
    if(!message)return;posts.push(message);
    if(message.type==='design-check-ui-request'&&message.operation==='agent-source-get')queueMicrotask(()=>fromMain({type:'design-check-ui-result',schemaVersion:message.schemaVersion,requestId:message.requestId,operation:message.operation,result:null}));
  };
  const until=async predicate=>{for(let i=0;i<800;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Compiled startup did not reach expected state');};
  try{
    assert(d.querySelector('#design-check-root').hasAttribute('inert'));
    assert(!d.querySelector('#apollo-resource-loading').hidden);assert.match(d.querySelector('#apollo-resource-title').textContent,/Загружаю файлы/);
    const coverStyle=w.getComputedStyle(d.querySelector('#apollo-resource-loading')),panelStyle=w.getComputedStyle(d.querySelector('.apollo-resource-panel'));
    assert.equal(coverStyle.padding,'8px');assert.equal(coverStyle.backgroundColor,'rgb(242, 243, 245)');assert.equal(panelStyle.borderRadius,'36px');
    const mascot=d.querySelector('#apollo-resource-mascot'),spinner=d.querySelector('#apollo-resource-spinner'),indicatorStyle=w.getComputedStyle(d.querySelector('#apollo-resource-indicator'));
    assert.equal(mascot.src,require('../src/skills/shared/assets.json')['mascot-neutral']);assert.equal(mascot.width,162);assert.equal(mascot.height,166);
    assert(spinner.matches('span.chrome-inline-loader'));assert.equal(w.getComputedStyle(spinner).width,'16px');assert.equal(w.getComputedStyle(spinner).height,'16px');
    assert.equal(w.getComputedStyle(spinner).borderTopWidth,'1.5px');assert.equal(indicatorStyle.width,'48px');assert.equal(indicatorStyle.height,'48px');
    assert(!fs.existsSync(path.join(root,'src/design-check/assets/resource-loading-spinner.svg')));
    const titleStyle=w.getComputedStyle(d.querySelector('#apollo-resource-title'));assert.equal(titleStyle.fontSize,'18px');assert.equal(titleStyle.lineHeight,'24px');
    assert.equal(w.getComputedStyle(d.querySelector('.apollo-resource-stage')).gap,'24px');assert.equal(w.getComputedStyle(d.querySelector('.apollo-resource-copy')).gap,'10px');

    w.eval([...d.querySelectorAll('script')].find(script=>script.type!=='text/plain').textContent);
    await until(()=>posts.some(message=>message.type==='apollo-resource-request'));
    let actions=0;const button=d.querySelector('#design-check-root button');assert(button);button.addEventListener('click',()=>actions++);button.click();assert.equal(actions,0);
    const request=posts.find(message=>message.type==='apollo-resource-request');
    assert.equal(request.buildId,createHash('sha256').update(fs.readFileSync(path.join(root,'dist/build-inputs.json'))).digest('hex'));
    fromMain({type:'apollo-resource-result',requestId:'foreign',buildId:request.buildId});await tick();assert(d.querySelector('#design-check-root').hasAttribute('inert'));
    if(offline){
      const listeners=new Map(),received=[];
      const figma={editorType:'figma',root:{name:'Fixture'},currentPage:{id:'1:1',selection:[],children:[],on(){},off(){}},
        clientStorage:{},on:(name,fn)=>listeners.set(name,fn),off:name=>listeners.delete(name),showUI(){},
        ui:{postMessage(message){received.push(message);queueMicrotask(()=>fromMain(message));}}};
      require('node:vm').runInNewContext(fs.readFileSync(path.join(root,'dist/code.js'),'utf8'),{figma,__html__:'',TextEncoder,setTimeout,clearTimeout});
      t.after(()=>listeners.get('close')?.());
      const send=w.postMessage;
      w.postMessage=envelope=>{
        send(envelope);
        const message=envelope.pluginMessage;
        if(message?.type.startsWith('v3-audit-data-'))queueMicrotask(()=>figma.ui.onmessage(message));
      };
      await figma.ui.onmessage(request);
      const reply=()=>received.find(m=>m.type==='apollo-resource-result'&&m.requestId===request.requestId);
      await until(reply);
      assert.equal(reply().error,undefined);
      assert.deepEqual(received.filter(m=>m.type==='v3-audit-data-request').map(m=>m.operation),
        ['compact-index','sha256','legacy-components','liquid-glass-migration']);
      const index=posts.find(m=>m.type==='v3-audit-data-response'&&m.result?.text);
      assert.equal(createHash('sha256').update(index.result.text).digest('hex'),require('../src/v3-audit/static-data.json').files['athena-audit.json'].sha256);
      assert(!requests.some(url=>url.includes('/storage/')));
    }else{
      fromMain({type:'v3-audit-data-request',schemaVersion:'apollo.v3-audit-transport.v1',requestId:'startup-index',ownerRequestId:'athena-preload',operation:'compact-index'});
      const indexBytes=new TextEncoder().encode(JSON.stringify(require('./fixtures/v3-audit-compact-index.cjs').data));
      await until(()=>!!stream);stream.enqueue(indexBytes.slice(0,1));await until(()=>d.querySelector('#apollo-resource-detail').textContent.includes('athena-audit.json'));
      await new Promise(resolve=>setTimeout(resolve,2600));assert(d.querySelector('#design-check-root').hasAttribute('inert'));assert(!d.querySelector('#apollo-resource-loading').hidden);
      assert.match(d.querySelector('#apollo-resource-detail').textContent,/athena-audit\.json/);
      stream.enqueue(indexBytes.slice(1));stream.close();await until(()=>posts.some(message=>message.type==='v3-audit-data-response'));
      assert.equal(posts.find(m=>m.type==='v3-audit-data-response').result.source,'proxy');
      fromMain({type:'apollo-resource-result',requestId:request.requestId,buildId:request.buildId});
    }
    await until(()=>d.querySelector('#apollo-resource-loading').dataset.state==='revealing');
    assert(w.performance.now()-Number(d.querySelector('#apollo-resource-loading').dataset.shownAt)>=2500);
    assert(d.querySelector('#design-check-root').hasAttribute('inert'));
    assert(d.querySelector('#design-check-root').hasAttribute('data-resource-reveal'));
    assert.match(d.querySelector('style').textContent,/apollo-controls-reveal 1\.022s/);
    assert(d.querySelector('#apollo-resource-loading').hidden);
    assert.doesNotMatch(d.querySelector('style').textContent,/#design-check-root\[data-resource-reveal\]\s*\{/);
    await until(()=>!d.querySelector('#design-check-root').hasAttribute('inert'));
    assert(d.querySelector('#apollo-resource-loading').hidden);assert.equal(actions,0);
    assert(!requests.some(url=>/\/analyze|\/run(?:\?|$)|openrouter/.test(url)));assert.deepEqual(errors,[]);
  }finally{w.close();}
});


test('Escape exits preparation without allowing a working action',async()=>{
  const h=harness();try{
    void h.loading.start(()=>new Promise(()=>{}));
    const event=new h.dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});
    h.dom.window.document.querySelector('#apollo-resource-loading').dispatchEvent(event);
    assert.equal(h.messages.at(-1).type,'apollo-resource-close');assert(event.defaultPrevented);assert.equal(h.loading.ready(),false);
  }finally{h.close();}
});
