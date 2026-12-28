'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),zlib=require('node:zlib'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {readDataBytes,delivery}=require('../src/v3-audit/static-data');
const {webcrypto,createHash}=require('node:crypto'),vm=require('node:vm');
const transport=require('../src/v3-audit/transport');
function hashRelay(crypto=webcrypto,hashText=null){
 const modulePath=require.resolve('../src/v3-audit/ui-client'),module={exports:{}};
 vm.runInNewContext(fs.readFileSync(modulePath,'utf8'),{module,exports:module.exports,require:require('node:module').createRequire(modulePath),crypto,TextEncoder,Uint8Array,AbortController,setTimeout,clearTimeout});
 const replies=[],ui=module.exports.createV3UiClient({send:message=>replies.push(message),hashText,request:()=>assert.fail('Hashing must not access the network')});
 const message=text=>({type:'v3-audit-data-request',schemaVersion:transport.VERSION,requestId:'hash-1',ownerRequestId:'athena-preload',operation:'sha256',text});
 return {ui,replies,message};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('browser SHA relay hashes exactly the supplied Unicode bytes and validates its envelope',async t=>{
 const h=hashRelay();t.after(()=>h.ui.close());
 const text='Canonical: Пример 😀\n\ud800',message=h.message(text);
 assert(transport.dataRequest(message));h.ui.accept(message);
 for(let i=0;i<100&&!h.replies.length;i++)await tick();
 assert.equal(h.replies[0]?.result,createHash('sha256').update(text).digest('hex'));
 assert.equal(h.replies[0]?.ownerRequestId,message.ownerRequestId);
 for(const invalid of [Object.assign({},message,{extra:true}),Object.assign({},message,{text:42}),Object.assign({},message,{text:'x'.repeat(32*1024*1024+1)})]){
  assert.equal(transport.dataRequest(invalid),false);h.ui.accept(invalid);
 }
 await tick();assert.equal(h.replies.length,1);
});
test('browser SHA relay fails explicitly when unavailable and enforces UTF-8 byte limits',async t=>{
 const unavailable=hashRelay({});t.after(()=>unavailable.ui.close());unavailable.ui.accept(unavailable.message('abc'));await tick();
 assert.equal(unavailable.replies[0]?.error,'AUDIT_CRYPTO_UNAVAILABLE');
 const h=hashRelay();t.after(()=>h.ui.close());h.ui.accept(h.message('я'.repeat(17*1024*1024)));await tick();
 assert.equal(h.replies[0]?.error,'AUDIT_ATHENA_INDEX_INVALID');
});
test('browser SHA relay ignores completion after correlated cancellation',async t=>{
 let finish;
 const h=hashRelay({subtle:{digest:()=>new Promise(resolve=>finish=resolve)}});t.after(()=>h.ui.close());
 const message=h.message('abc');h.ui.accept(message);assert.equal(typeof finish,'function');
 h.ui.accept({type:'v3-audit-data-cancel',schemaVersion:transport.VERSION,requestId:message.requestId,ownerRequestId:message.ownerRequestId});
 finish(new Uint8Array(32).buffer);await tick();assert.equal(h.replies.length,0);
});
test('UI without WebCrypto reuses the existing cancellable SHA instead of returning the large input to main',async t=>{
 const module={exports:{}},source=require('esbuild').buildSync({entryPoints:[path.join(__dirname,'../src/v3-audit/utils/sha256.ts')],bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text;
 new Function('module','exports','require',source)(module,module.exports,require);
 let checks=0;
 const h=hashRelay({},(text,guard)=>module.exports.sha256Hex(text,()=>{checks++;guard();}));t.after(()=>h.ui.close());
 const text='Пример 😀\n'.repeat(20000);h.ui.accept(h.message(text));
 for(let i=0;i<200&&!h.replies.length;i++)await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(h.replies[0]?.result,createHash('sha256').update(text).digest('hex'));assert(checks>1);
 assert(fs.readFileSync(path.join(__dirname,'../src/ui.js'),'utf8').includes("hashText:require('./v3-audit/utils/sha256').sha256Hex"));
});
test('Supabase gzip reader bounds decompressed bytes, rejects corruption, and honours cancellation',async()=>{
 const bytes=Buffer.from('{"value":"Пример"}');
 assert.deepEqual(Buffer.from(await readDataBytes(new Response(zlib.gzipSync(bytes)),new AbortController().signal,100,'INVALID',()=>{},true)),bytes);
 await assert.rejects(readDataBytes(new Response(zlib.gzipSync(Buffer.alloc(1025))),new AbortController().signal,1024,'INVALID',()=>{},true),/INVALID/);
 await assert.rejects(readDataBytes(new Response('broken gzip'),new AbortController().signal,1024,'INVALID',()=>{},true),/INVALID/);
 const abort=new AbortController();let cancelled=false;
 const pending=readDataBytes(new Response(new ReadableStream({cancel(){cancelled=true;}})),abort.signal,1024,'INVALID');
 abort.abort();await assert.rejects(pending,/AUDIT_CANCELLED/);assert(cancelled);
});
test('publication refuses a mismatched pair before upload; Apollo bundles the pinned pair, only Glassur permits Storage',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'apollo-pair-test-'));
 try{
  fs.writeFileSync(path.join(directory,'athena-audit.json'),JSON.stringify(require('./fixtures/v3-audit-compact-index.cjs').data));
  fs.writeFileSync(path.join(directory,'liquid-glass-registry.json'),JSON.stringify({schemaVersion:'apollo.liquid-glass-pages.v1',registries:{}}));
  await assert.rejects(require('../scripts/publish-audit-data.cjs').preparePair(directory),/PAIR_MISMATCH/);
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
 const manifest=require('../manifest.json');
 const glassur=require('../scripts/glassur-build-profile.cjs').glassurBuildProfile(path.resolve(__dirname,'..'),true).manifest;
 assert.deepEqual(Object.keys(delivery.files).sort(),['athena-audit.json','liquid-glass-registry.json']);
 for(const [name,file] of Object.entries(delivery.files)){
  assert(file.url.includes('/audit/'+delivery.version+'/'));assert(file.url.endsWith('.json.gz'));
  assert(!manifest.networkAccess.allowedDomains.some(domain=>file.url.startsWith(domain)));
  assert(glassur.networkAccess.allowedDomains.some(domain=>file.url.startsWith(domain)));
  const bytes=fs.readFileSync(path.join(__dirname,'../src/v3-audit/public',name+'.gz'));
  assert.equal(bytes.length,file.gzipBytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),file.gzipSha256);
  const plain=zlib.gunzipSync(bytes,{maxOutputLength:file.bytes});
  assert.equal(plain.length,file.bytes);
  assert.equal(createHash('sha256').update(plain).digest('hex'),file.sha256);
 }
});
