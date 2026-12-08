const test = require('node:test'), assert = require('node:assert/strict');
const { assessCompatibility, compare, createCompatibilityClient } = require('../src/compatibility');
const { createDesignCheckController } = require('../src/design-check/controller');
const requirements = require('../src/compatibility-requirements.json');
const health = () => ({ ok: true, proxy: { version: '1.4.24' }, compatibility: { protocolVersion: 1,
  data: { state: 'ready', version: 'a'.repeat(64), schemaVersion: 'apollo.proxy-data-release.v1',
    profileVersion: '0.4.1', deliveryProfile: 'checking-ask-figma-mcp', generatedAt: requirements.minDataGeneratedAt } } });

test('UX launch requires negotiated per-screen capability; existing other skills retain their compatibility path',async()=>{
 const current=health(),client=createCompatibilityClient({endpoint:'/health',request:async()=>({ok:true,json:async()=>current})});
 await client.ensure();await assert.rejects(client.ensureUxWriter(),{code:'APOLLO_COMPATIBILITY_REQUIRED'});
 current.editorialNativeReadVersion='apollo.editorial-native-read.v1';current.editorialNativeReadKinds=['ux-screen-images'];
 await assert.rejects(client.ensureUxWriter(),{code:'APOLLO_COMPATIBILITY_REQUIRED'});
 current.editorialNativeReadKinds.push('ux-screen-texts');await client.ensureUxWriter();
 const copy=client.editorialNativeReadKinds();copy.length=0;assert(client.editorialNativeReadKinds().includes('ux-screen-texts'));
 delete current.editorialNativeReadVersion;await assert.rejects(client.ensureUxWriter(),{code:'APOLLO_COMPATIBILITY_REQUIRED'});
});

test('the previous data release without lifecycle declarations requires an update', () => {
  const previous = health(); previous.compatibility.data.generatedAt = '2026-11-09T11:22:12.210Z';
  assert.equal(assessCompatibility(previous).state, 'update-data');
  const boundary = health(); boundary.compatibility.data.generatedAt = new Date(Date.parse(requirements.minDataGeneratedAt) - 1).toISOString();
  assert.equal(assessCompatibility(boundary).state, 'update-data');
  assert.equal(assessCompatibility(health()).state, 'compatible');
});

for (const proxyVersion of ['1.4.24', '1.4.25', '1.5.0', '1.10.0']) test('compatible stable Proxy ' + proxyVersion, () => {
  const value = health(); value.proxy.version = proxyVersion;
  assert.equal(assessCompatibility(value).state, 'compatible');
});
test('Proxy suffixes use the base version for the supported range', () => {
  const value = health();
  for (const proxyVersion of ['1.4.72-local.editorial-originals.20261204.1', '1.4.24-rc.1+build.001', '1.4.24+ci.003']) {
    value.proxy.version = proxyVersion;
    assert.equal(assessCompatibility(value).state, 'compatible', proxyVersion);
  }
  value.proxy.version = '1.4.23-rc.1+new';
  assert.equal(assessCompatibility(value).state, 'update-proxy');
  assert.match(assessCompatibility(value).message, /1\.4\.23-rc\.1\+new/);
  value.proxy.version = '2.0.0-rc.1';
  assert.equal(assessCompatibility(value).state, 'update-apollo');
});

test('malformed or unsafe Proxy versions still fail version detection', () => {
  const value = health();
  for (const proxyVersion of ['v1.4.72', '01.4.72', '1.4.72-', '1.4.72+build..1', '1.4.72-rc.01',
    '1.4.72-local_build', '1.4.72+ci\n', '1.9007199254740992.0+build', 1.4]) {
    value.proxy.version = proxyVersion;
    const status = assessCompatibility(value);
    assert.equal(status.state, 'update-proxy', String(proxyVersion));
    assert.match(status.message, /Не удалось определить версию/);
  }
});

test('the live-style Proxy suffix survives refresh and still checks protocol and the exact data profile', async () => {
  const current = health();
  current.proxy.version = '1.4.72-local.editorial-originals.20261204.1';
  const client = createCompatibilityClient({ endpoint: '/health', request: async () => ({ ok: true, json: async () => current }) });
  const status = await client.refresh();
  assert.equal(status.version, current.proxy.version);
  assert.equal(status.compatibility.state, 'compatible');
  await client.ensure();
  current.compatibility.protocolVersion = 2;
  assert.equal((await client.refresh()).compatibility.state, 'update-apollo');
  current.compatibility.protocolVersion = 1;
  for (const profileVersion of ['0.4.1+local', '0.5.0-rc.1']) {
    assert.equal(compare(profileVersion, '0.4.1'), null);
    current.compatibility.data.profileVersion = profileVersion;
    assert.equal((await client.refresh()).compatibility.state, 'update-data');
  }
});

test('read-only editorial exchange follows the latest exact health capability',async()=>{
  const version='apollo.editorial-native-read.v1';
  const current=health();
  const client=createCompatibilityClient({endpoint:'/health',request:async()=>({ok:true,json:async()=>current})});
  await client.refresh();
  assert.equal(client.editorialNativeReadVersion(),null);
  current.editorialNativeReadVersion=version;
  await client.ensure();
  assert.equal(client.editorialNativeReadVersion(),version);
  current.editorialNativeReadVersion='future';
  await client.refresh();
  assert.equal(client.editorialNativeReadVersion(),null);
});

for (const [name, change, expected] of [
  ['old Proxy', h => { h.proxy.version = '1.4.22'; }, 'update-proxy'],
  ['previous Proxy without the V3 data API', h => { h.proxy.version = '1.4.23'; }, 'update-proxy'],
  ['previous data before the V3 dataset', h => { h.compatibility.data.generatedAt = '2026-11-04T12:00:00.000Z'; }, 'update-data'],
  ['future major Proxy', h => { h.proxy.version = '2.0.0'; }, 'update-apollo'],
  ['missing version', h => { delete h.proxy.version; }, 'update-proxy'],
  ['unsafe version', h => { h.proxy.version = '999999999999999999999999.0.0'; }, 'update-proxy'],
  ['old build without handshake', h => { delete h.compatibility; }, 'update-proxy'],
  ['future handshake', h => { h.compatibility.protocolVersion = 2; }, 'update-apollo'],
  ['old handshake', h => { h.compatibility.protocolVersion = 0; }, 'update-proxy'],
  ['missing data', h => { h.compatibility.data = { state: 'missing' }; }, 'update-data'],
  ['invalid mounted data', h => { h.compatibility.data = { state: 'invalid' }; }, 'update-data'],
  ['invalid data identity', h => { h.compatibility.data.version = 'bad'; }, 'update-data'],
  ['older data profile', h => { h.compatibility.data.profileVersion = '0.4.0'; }, 'update-data'],
  ['future data profile', h => { h.compatibility.data.profileVersion = '0.5.0'; }, 'update-apollo'],
  ['future data schema', h => { h.compatibility.data.schemaVersion = 'future'; }, 'update-apollo'],
  ['wrong delivery profile', h => { h.compatibility.data.deliveryProfile = 'other'; }, 'update-data'],
  ['older release with the same profile', h => { h.compatibility.data.generatedAt = '2026-11-01T00:00:00Z'; }, 'update-data'],
  ['unknown data release date', h => { delete h.compatibility.data.generatedAt; }, 'update-data'],
]) test(name + ' has a specific recovery action', () => {
  const value = health(); change(value);
  assert.equal(assessCompatibility(value).state, expected);
  assert.ok(assessCompatibility(value).message.length);
});
test('numeric version order and offline are distinct from an upgrade requirement', () => {
  assert.equal(compare('1.10.0', '1.9.0'), 1);
  assert.equal(compare('1.4.11', '1.4.11'), 0);
  assert.equal(compare('invalid', '1.4.11'), null);
  assert.equal(assessCompatibility(null).state, 'unavailable');
});
test('concurrent checks share a request; each new action rechecks installed versions', async () => {
  let calls = 0, release, current = health(); const changes = [];
  const client = createCompatibilityClient({ endpoint: '/health', onChange: x => changes.push(x),
    request: async () => { calls++; await new Promise(r => { release = r; }); return { ok: true, json: async () => current }; } });
  const first = client.refresh(), second = client.refresh(); assert.equal(calls, 1); release();
  assert.equal((await first).compatibility.state, 'compatible'); await second; assert.equal(changes.length, 1);
  current = health(); current.compatibility.data.state = 'missing';
  const blocked = client.ensure(); assert.equal(calls, 2); release();
  await assert.rejects(blocked, { code: 'APOLLO_COMPATIBILITY_REQUIRED' });
  assert.equal(changes.at(-1).compatibility.state, 'update-data');
});
test('network failure is recoverable by the same refresh action', async () => {
  let offline = true;
  const client = createCompatibilityClient({ endpoint: '/health', request: async () => {
    if (offline) throw TypeError('fetch failed'); return { ok: true, json: async () => health() };
  } });
  assert.equal((await client.refresh()).compatibility.state, 'unavailable');
  offline = false; await client.ensure();
});
test('an unresponsive health fetch is aborted without an upgrade misdiagnosis', async () => {
  const client = createCompatibilityClient({ endpoint: '/health', timeoutMs: 10, request: (url, { signal }) =>
    new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(Error('aborted'), { name: 'AbortError' })), { once: true })) });
  assert.equal((await client.refresh()).compatibility.state, 'unavailable');
});
test('blocked audit and chat preserve previous results and do not dispatch operations', async () => {
  let calls = 0;
  const controller = createDesignCheckController({ beforeOperation: async () => { throw Error('update required'); },
    onAudit: () => { calls++; }, onDocumentAudit: () => { calls++; },
    dialogue: { cancelScope: 'client-only', send: async () => { calls++; } } });
  const audit = { auditId: 'previous', result: { engine: { evaluations: [] } } };
  controller.setAudit(audit); controller.setAuditReady(true); controller.setDocumentPageAvailable(true);
  assert.equal(await controller.startAudit(), false);
  assert.equal(await controller.startDocumentAudit(), false);
  assert.equal(await controller.sendChat('Do not lose my question'), false);
  assert.equal(calls, 0); assert.equal(controller.getState().audit.auditId, 'previous');
  assert.equal(controller.getState().auditStale, false); assert.equal(controller.getState().auditBusy, false);
  assert.deepEqual(controller.getState().chat.messages, []);
});
test('simultaneous start clicks do not dispatch two operations after the preflight', async () => {
  let release, calls = 0;
  const controller = createDesignCheckController({ beforeOperation: () => new Promise(r => { release = r; }), onAudit: () => { calls++; } });
  controller.setAuditReady(true);
  const first = controller.startAudit(); assert.equal(await controller.startAudit(), false);
  release(); await first; assert.equal(calls, 1);
});
test('Proxy-dependent tools retain preflight while standalone icons can scan offline', async () => {
  const sent = [], denied = async () => { throw Error('Обновите знания'); };
  const names = require('../src/skills/layer-names/client').createLayerNamesClient({ send: m => sent.push(m), beforeOperation: denied });
  await names.start(); assert.equal(sent.length, 0); assert.equal(names.getState().error, 'Обновите знания');
  const glyph = require('../src/skills/reglyph/client').createReglyphClient({ send: m => sent.push(m), beforeOperation: denied });
  glyph.setContext({ channelId: 'b2b', pickerLabel: 'Android' });
  await glyph.start(); assert.equal(sent.filter(m => m.operation === 'scan').length, 1);
  assert.equal(glyph.getState().error, '');
});
for (const method of ['startAudit', 'startDocumentAudit']) test(method + ' rechecks availability after the asynchronous handshake', async () => {
  let release, calls = 0;
  const controller = createDesignCheckController({ beforeOperation: () => new Promise(r => { release = r; }),
    onAudit: () => { calls++; }, onDocumentAudit: () => { calls++; } });
  controller.setAuditReady(true); controller.setDocumentPageAvailable(true);
  const result = controller[method](); controller.setAuditReady(false); release();
  assert.equal(await result, false); assert.equal(calls, 0); assert.equal(controller.getState().auditBusy, false);
});

test('the shared compatibility reader preserves agent busy state for the platform picker', async () => {
  const current = health(); current.agent = { busy: true }; current.codex = { busy: false };
  const client = createCompatibilityClient({ endpoint: '/health', request: async () => ({ ok: true, json: async () => current }) });
  const dialogue = require('../src/design-check/dialogue-port').createExistingDialoguePort({
    endpoint: 'http://localhost:3001/analyze', createSessionId: () => 'fixture', readStatus: client.refresh,
    request: async () => { throw Error('Status must use the shared reader'); },
  });
  const controller = createDesignCheckController({ dialogue });
  await controller.refreshProxyStatus();
  assert.equal(controller.getState().chat.proxy.compatibility.state, 'compatible');
  assert.equal(controller.getState().chat.proxy.busy, true);
  assert.equal(controller.updateSetting('pickerLabel', 'iOS'), false);
  current.agent.busy = false; await controller.refreshProxyStatus();
  assert.equal(controller.getState().chat.proxy.busy, false);
  assert.equal(controller.updateSetting('pickerLabel', 'iOS'), true); controller.destroy();
});

test('Stop during the compatibility handshake preserves an unsent question and blocks late dispatch', async () => {
  let release, sends = 0;
  const controller = createDesignCheckController({ beforeOperation: () => new Promise(resolve => { release = resolve; }),
    dialogue: { send: async () => { sends++; return { text: 'Unexpected reply' }; } } });
  const sent = controller.sendChat('Unsent question');
  assert.equal(controller.getState().chat.busy, true);
  assert.equal(await controller.sendChat('Duplicate question'), false);
  assert.equal(controller.cancelChat(), true); release();
  assert.equal(await sent, false); assert.equal(sends, 0);
  assert.deepEqual(controller.getState().chat.messages, []); controller.destroy();
});
