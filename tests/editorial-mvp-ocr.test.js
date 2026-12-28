const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const { JSDOM } = require('jsdom');
const { createEditorialMvpUi } = require('../src/skills/editorial-mvp/ui');

const endpoint = 'http://localhost:3001';
const raw = gunzipSync(fs.readFileSync(path.join(__dirname,'../src/skills/editorial-mvp/upstream/ui.html.gz'))).toString();
const engine = html => html.match(/id="ocr-engine">([\s\S]*?)<\/script>/)[1];
const hash = data => createHash('sha256').update(data).digest('hex');
const urls = new Map(['rus','eng'].map(lang=>{
  const bytes = Buffer.from(raw.split('var '+lang+'_traineddata_default = __toBinary("')[1].split('"')[0],'base64');
  return [endpoint+'/editorial-mvp/v1/ocr/'+lang+'-'+hash(bytes),bytes];
}));
const asset = fs.readFileSync(path.join(__dirname,'../dist/ui.html'),'utf8').match(/<script id="apollo-editorial-mvp-asset"[^>]*>[^<]+<\/script>/)[0];
function host(t) {
  const dom = new JSDOM('<button>Open</button>'+asset);
  const saved = {document:global.document,window:global.window};
  global.window = dom.window;global.document = dom.window.document;
  t.after(()=>{dom.window.close();Object.assign(global,saved)});
  dom.window.HTMLDialogElement.prototype.showModal = function(){this.open=true};
  dom.window.HTMLDialogElement.prototype.close = function(){this.open=false};
  const sent = [];
  const ui = createEditorialMvpUi(m=>sent.push(m),()=> 'session',()=>true,null,undefined,endpoint,hash);
  return {ui,sent,open:()=>ui.open('ux-writer',document.querySelector('button')),
    close:()=>document.querySelector('dialog button').click(),frame:()=>document.querySelector('iframe')};
}
function success(url,options) {
  assert.equal(options.headers['X-Figma-Reviewer'],'1');
  assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
  assert(!options.body);assert(urls.has(url));
  const bytes=urls.get(url);
  return new Response(bytes,{headers:{'Content-Length':String(bytes.length)}});
}
test('Loading fetches one verified pair. UX uses the byte-exact authored engine after disconnection',async t=>{
  const {ui,open,close,frame}=host(t);
  const calls=[];
  t.mock.method(global,'fetch',async(url,options)=>{calls.push(url);return success(url,options)});
  const first=ui.prepareOcr();
  assert.equal(ui.prepareOcr(),first);
  assert.equal(hash(engine(await first)),hash(engine(raw)));
  assert.deepEqual(calls,[...urls.keys()]);
  global.fetch.mock.mockImplementation(()=>{throw Error('offline')});
  for(let i=0;i<2;i++){
    await open();
    assert.equal(hash(engine(frame().srcdoc)),hash(engine(raw)));
    close();
  }
  assert.equal(global.fetch.mock.callCount(),2);
});
test('missing, truncated, swapped or corrupt languages cannot open UX or post to the host. Reopening retries',async t=>{
  const {ui,open,close,frame,sent}=host(t);
  const [rus,eng]=urls.values();
  const corrupt=Buffer.from(eng);corrupt[101]^=1;
  let mode;
  t.mock.method(global,'fetch',async(url,options)=>{
    if(mode==='offline') throw TypeError('offline');
    if(mode==='old') return new Response(null,{status:404});
    if(urls.get(url)===eng && mode) return new Response(mode,{headers:{'Content-Length':String(eng.length)}});
    return success(url,options);
  });
  for(mode of ['offline','old',eng.subarray(1),rus,corrupt]){
    await open();
    assert.equal(frame().srcdoc,'');assert(frame().hidden);
    assert.match(document.querySelector('[role=status]').textContent,/Apollo Proxy/);
    window.dispatchEvent(new window.MessageEvent('message',{source:frame().contentWindow,data:{apolloEditorialReady:true}}));
    close();assert.deepEqual(sent,[]);
  }
  const n=global.fetch.mock.callCount();
  for(const skill of ['task-passport','text-reviewer']){
    await ui.open(skill,document.querySelector('button'));
    assert(frame().srcdoc.includes('apolloEditorialReady'));close();
  }
  assert.equal(global.fetch.mock.callCount(),n);
  mode=null;await open();
  assert.equal(hash(engine(frame().srcdoc)),hash(engine(raw)));
});
test('dismiss aborts both reads. A fresh open also works with the portable hash fallback',async t=>{
  const {open,close,frame}=host(t);
  const signals=[],both=Promise.withResolvers();
  t.mock.method(global,'fetch',async(url,{signal})=>new Promise((resolve,reject)=>{
    signals.push(signal);signal.addEventListener('abort',()=>reject(Error('abort')),{once:true});
    if(signals.length===2) both.resolve();
  }));
  const started=open();
  await both.promise;
  close();await started;
  assert.equal(signals.length,2);assert(signals.every(s=>s.aborted));assert(!frame());
  global.fetch.mock.mockImplementation(success);
  const descriptor=Object.getOwnPropertyDescriptor(global,'crypto');
  try {
    Object.defineProperty(global,'crypto',{value:{},configurable:true});
    await open();
    assert.equal(hash(engine(frame().srcdoc)),hash(engine(raw)));
  } finally {Object.defineProperty(global,'crypto',descriptor)}
});
