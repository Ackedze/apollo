const test = require('node:test');
const assert = require('node:assert/strict');
const { createExistingDialoguePort } = require("../../src/design-check/dialogue-port");
const input = () => ({ source: 'codex', question: 'Test question', dialogue: [], context: null, signal: new AbortController().signal });
function setup(body = { success: true, result: 'Synthetic transport reply', source: 'codex' }, ok = true) {
  const calls = []; let sessions = 0;
  const port = createExistingDialoguePort({ endpoint: 'http://localhost:3001/analyze', createSessionId: () => `synthetic-session-${++sessions}`,
    request: async (url, request) => { calls.push({ url, request }); return { ok, status: ok ? 200 : 503, json: async () => body }; } });
  return { port, calls };
}
test('uses the existing /analyze request shape without an audit snapshot', async () => {
  const { port, calls } = setup(); await port.send(input()); const body = JSON.parse(calls[0].request.body);
  assert.equal(calls[0].url, 'http://localhost:3001/analyze'); assert.equal(body.action, 'user-question');
  assert.equal(body.component, 'apollo-agent-report'); assert.equal(body.source, 'codex');
  const text = JSON.parse(body.text); assert.equal(text.mode, 'design-dialogue');
  assert.deepEqual(text.context, { selection: null, finding: null, auditReport: null, componentContext: null });
  assert.equal(port.cancelScope, 'client-only');
});
test('session identity is stable within a dialogue and resets explicitly', async () => {
  const { port, calls } = setup(); await port.send(input()); await port.send(input()); port.resetSession(); await port.send(input());
  const ids = calls.map(call => JSON.parse(call.request.body).session_id);
  assert.equal(ids[0], ids[1]); assert.notEqual(ids[1], ids[2]);
});
test('forwards bounded history and the client abort signal', async () => {
  const { port, calls } = setup(), value = input(); value.dialogue = [{ role: 'user', text: 'Previous question' }];
  await port.send(value); assert.equal(calls[0].request.signal, value.signal);
  assert.deepEqual(JSON.parse(calls[0].request.body).dialogue, value.dialogue);
});
test('rejects missing endpoint and unsupported source/context/history before network access', async () => {
  assert.throws(() => createExistingDialoguePort({ endpoint: 'http://localhost:3001/analyze', createSessionId: () => 'test' }));
  assert.throws(() => createExistingDialoguePort({ endpoint: 'http://localhost:3001/v2/contracts/explain', createSessionId: () => 'test', request() {} }));
  const { port, calls } = setup();
  for (const override of [{ source: 'unknown' }, { context: { auditId: 'private' } }, { dialogue: Array(13).fill({ role: 'user', text: 'test' }) }, { question: ' ' }])
    await assert.rejects(port.send(Object.assign(input(), override)), /Unsupported/);
  assert.equal(calls.length, 0);
});
test('rejects transport errors, empty bodies and mismatched source identity', async () => {
  for (const [body, ok] of [[{ success: false, error: 'proxy offline' }, false], [{ success: true, result: '' }, true], [{ success: true, result: 'reply', source: 'langflow' }, true], [{success: true, result: 'reply', source: 'codex', provider: 'unknown'}, true]])
    await assert.rejects(setup(body, ok).port.send(input()));
});
test('health means endpoint availability, separate from rule coverage', async () => {
  const { port, calls } = setup({ ok: true, proxy: { version: 'synthetic' }, codex: { configured: false } });
  assert.deepEqual(await port.status(), { available: true, version: 'synthetic', busy: null });
  assert.equal(calls[0].url, 'http://localhost:3001/health'); assert.equal(calls[0].request.method, 'GET');
});

test('preserves issued Markdown sources and reads a signed document through the Proxy route', async () => {
  const token='a'.repeat(32)+'.'+'b'.repeat(43),calls=[];
  const port=createExistingDialoguePort({endpoint:'http://localhost:3001/analyze',createSessionId:()=> 'source-fixture',request:async(url,options)=>{
    calls.push({url,options});
    if(url.includes('/v1/ask/sources/'))return {ok:true,json:async()=>({success:true,schemaVersion:'apollo.ask-source.v1',source:{path:'patterns/buttons.md',title:'Кнопки',markdown:'# Кнопки\n\nПравило.',sha256:'c'.repeat(64)}})};
    return {ok:true,json:async()=>({success:true,source:'codex',dialogueLibrary:'ab',result:'[Кнопки](patterns/buttons.md)',answerSources:[{kind:'markdown',target:'patterns/buttons.md',title:'Кнопки',token}]})};
  }});
  const answer=await port.send(input());assert.deepEqual(answer.answerSources,[{kind:'markdown',target:'patterns/buttons.md',title:'Кнопки',token}]);
  const source=await port.readSource(token);assert.equal(source.markdown,'# Кнопки\n\nПравило.');
  assert.equal(calls[1].url,'http://localhost:3001/v1/ask/sources/'+encodeURIComponent(token));assert.equal(calls[1].options.method,'GET');
});

test('rejects malformed issued sources and source documents', async () => {
  const token='a'.repeat(32)+'.'+'b'.repeat(43);
  await assert.rejects(setup({success:true,source:'codex',result:'Answer',answerSources:[{kind:'markdown',target:'doc.md',title:'Doc',token:'bad'}]}).port.send(input()),/источники/);
  const port=createExistingDialoguePort({endpoint:'http://localhost:3001/analyze',createSessionId:()=> 'source-invalid',request:async()=>({ok:true,json:async()=>({success:true,schemaVersion:'apollo.ask-source.v1',source:{path:'doc.md',title:'Doc',markdown:'',sha256:'c'.repeat(64)}})})});
  await assert.rejects(port.readSource(token),/некорректный документ/);
});


test('busy health prevents dispatch and preserves cancellation; a racing busy response has a typed friendly error',async()=>{
 for(const stage of ['health','post']){
  let posts=0;
  const port=createExistingDialoguePort({endpoint:'http://localhost:3001/analyze',createSessionId:()=> 'busy-fixture',request:async(url,options)=>{
   if(url.endsWith('/health'))return {ok:true,json:async()=>({ok:true,capabilities:{dialoguePlatformRouting:true},agent:{busy:stage==='health'}})};
   posts++;return {ok:false,status:429,json:async()=>({success:false,code:'APOLLO_AGENT_BUSY',error:'AI-агент уже обрабатывает другой запрос Apollo. Токены: всего 0.'})};
  }});
  await assert.rejects(port.send({...input(),dialoguePlatform:'iOS'}),error=>error.code==='APOLLO_AGENT_BUSY'&&!error.message.includes('Токены'));
  assert.equal(posts,stage==='health'?0:1);
 }
});

test('ABM transport permits thirty messages and still rejects larger histories',async()=>{
 const history=Array.from({length:30},(_,i)=>({role:i%2?'assistant':'user',text:'Synthetic '+i}));
 const port=createExistingDialoguePort({endpoint:'http://localhost:3001/analyze',createSessionId:()=> 'memory-fixture',request:async(_url,options)=>({ok:true,json:async()=>options.method==='GET'?{ok:true,capabilities:{dialoguePlatformRouting:true}}:{success:true,source:'codex',dialogueLibrary:'abm',result:'Reply'}})});
 assert.equal((await port.send({...input(),dialoguePlatform:'iOS',dialogue:history})).text,'Reply');
 await assert.rejects(port.send({...input(),dialoguePlatform:'iOS',dialogue:[...history,history[0]]}),/Unsupported/);
});
