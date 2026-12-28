const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const { unpackEditorialMvp } = require('../src/skills/editorial-mvp/ui');
const input = file => fs.readFileSync(require.resolve('../' + file), 'utf8');

test('UX collection matches the pinned reader but only resolves retained text owners, six at most', async () => {
  const calls = [];
  let inFlight = 0, peak = 0;
  function instance(id, children) {
    return { id, type: 'INSTANCE', name: id, children, async getMainComponentAsync() {
      calls.push(id);
      peak = Math.max(peak, ++inFlight);
      await new Promise(resolve => setImmediate(resolve));
      inFlight--;
      if (id === 'missing') throw Error('library unavailable');
      if (id === 'variant') return { name: 'State', parent: { type: 'COMPONENT_SET', name: 'Family' } };
      return { name: 'Component ' + id };
    } };
  }
  const text = (id, extra) => ({ type: 'TEXT', id, name: id, characters: id, ...extra });
  const frame = (id, children) => ({ type: 'FRAME', id, name: id, width: 900, children });
  const screens = [
    frame('first', [
      instance('icon', []), instance('hidden', [text('zero', { opacity: 0 })]),
      instance('outer', [instance('variant', [text('one'), text('two')])]),
      instance('missing', [text('three')]), text('plain'),
      ...Array.from({ length: 9 }, (_, i) => instance('row' + i, [text('value' + i)])),
    ]),
    frame('second', [instance('other', [text('four')])]),
    frame('limit', [instance('tooMany', Array.from({ length: 301 }, (_, i) => text('t' + i)))]),
  ];
  const req = { type: 'collect-ux-texts', screenIds: ['first', 'deleted', 'second', 'limit'] };
  const api = { currentPage: { name: 'Page', selection: [] }, root: { name: 'Fixture' },
    getNodeByIdAsync: async id => screens.find(s => s.id === id), on() {}, showUI() {}, ui: { postMessage() {} } };
  const upstream = [];
  api.ui.postMessage = m => upstream.push(m);
  vm.runInNewContext(input('src/skills/editorial-mvp/upstream/main.js'), { figma: api, __html__: '' });
  await api.ui.onmessage(req);
  assert.equal(calls.length, 16);
  assert.equal(peak, 1);
  calls.length = peak = 0;

  const { editorialMvp } = require('../scripts/editorial-mvp.cjs');
  const { plugin } = editorialMvp(require('node:path').join(__dirname, '..'), 'http://localhost:3001');
  const build = await require('esbuild').build({ stdin: { contents: "module.exports = require('./src/skills/editorial-mvp/original-main')",
    resolveDir: require('node:path').join(__dirname, '..') }, bundle: true, write: false, plugins: [plugin], format: 'cjs' });
  const module = { exports: {} }, messages = [];
  vm.runInNewContext(build.outputFiles[0].text, { module });
  api.ui.postMessage = m => messages.push(m);
  module.exports(api, '');
  await api.ui.onmessage(req);
  assert.equal(JSON.stringify(messages.at(-1)), JSON.stringify(upstream.at(-1)));
  assert.equal(peak, 6);
  assert.equal(calls.length, 12);
  assert.equal(calls.at(-1), 'other');
  const updates = messages.filter(m => m.type === 'ux-collect-progress');
  assert(updates.some(m => m.screen === 1 && m.total === 11 && m.done === 11));
  assert(updates.some(m => m.screen === 3 && m.total === 1));
  assert(updates.every(m => Object.keys(m).sort().join() === 'done,screen,total,type'));
});

const asset = input('dist/ui.html').match(/<script id="apollo-editorial-mvp-asset" type="text\/plain" data-bytes="(\d+)" data-alphabet='([^']+)'>([^<]+)<\/script>/);
const markup = unpackEditorialMvp({ dataset: { bytes: asset[1], alphabet: asset[2] }, textContent: asset[3] });
async function open(t, skill, failWorker = false) {
  const win = new JSDOM('<div id="app"></div><script id="ocr-engine" type="text/plain"></script>', { runScripts: 'outside-only' }).window;
  t.after(() => win.close());
  const workers = [], messages = [], requests = [];
  const entry = 'g.onmessage = async (e) => g.postMessage(await handle(e.data));';
  win.document.getElementById('ocr-engine').textContent = ' '.repeat(1200) + entry;
  win.Blob = Blob;
  win.URL.createObjectURL = blob => { workers.push(blob); return 'blob:ux'; };
  win.Worker = class {
    constructor() { if (failWorker) throw Error('worker unavailable'); }
    postMessage(req) { requests.push(req); this.onmessage({ data: { id: req.id, ok: true, results: [] } }); }
  };
  win.postMessage = data => messages.push(data);
  const send = data => win.dispatchEvent(new win.MessageEvent('message', { source: win, data }));
  const script = (await markup).match(/<script>([\s\S]*?)<\/script>/)[1];
  win.eval(script.replace('  onPluginMessage(handlePluginMessage);',
    'window.testUx = { update, actions, localOcr, state: () => state, setHelperClientForTests, setLocalOcrForTests };\n  onPluginMessage(handlePluginMessage);'));
  send({ apolloEditorialSkill: skill });
  send({ apolloEditorialSkill: skill });
  assert(!messages.some(m => m.apolloEditorialStatistics || m.pluginMessage?.type === 'collect-ux-texts'));
  return { win, fx: win.testUx, workers, requests, messages, receive: pluginMessage => send({ pluginMessage }) };
}
test('only UX Writer opens a worker, without a trial image, and checks reuse it', async t => {
  for (const skill of ['task-passport', 'text-reviewer']) assert.equal((await open(t, skill)).workers.length, 0);
  const { workers, requests, fx } = await open(t, 'ux-writer');
  assert.equal(workers.length, 1);
  assert.equal(requests.length, 0);
  const g = {};
  let initialized = 0;
  vm.runInNewContext(await workers[0].text(), { g, getEngine() { initialized++; return Promise.resolve(); } });
  assert.equal(initialized, 1);
  assert.equal(typeof g.onmessage, 'function');
  await fx.localOcr(1, new Uint8Array(1), []);
  await fx.localOcr(2, new Uint8Array(2), []);
  assert.deepEqual(requests.map(r => r.screenWidth), [1, 2]);
  assert.equal(workers.length, 1);
});
test('collection shows actual stage, count and elapsed time, and cleans up on failure even without workers', async t => {
  const { win, fx, messages, receive } = await open(t, 'ux-writer', true);
  const doc = win.document, status = { model: 'fixture', skillFound: true, allowedModels: ['fixture'] };
  const screens = ['a', 'b'].map(screenId => ({ screenId, label: { text: screenId } }));
  let tick, time = 0;
  win.setInterval = fn => { tick = fn; return 1; };
  win.clearInterval = () => { tick = null; };
  win.Date.now = () => time;
  fx.setHelperClientForTests({ status: async () => ({ ok: true, value: status }) });
  fx.update({ report: { screens }, step: 'ux-select', ux: { ...fx.state().ux, selected: ['a','b'], helper: 'ok', status, model: status.model } });
  await fx.actions.startUxCheck();
  assert.equal(messages.at(-1).pluginMessage.type, 'collect-ux-texts');
  assert.match(doc.querySelector('#ux-collection').textContent, /Читаю слои/);
  receive({ type: 'ux-collect-progress', screen: 2, done: 0, total: 0 });
  receive({ type: 'ux-collect-progress', screen: 2, done: 0, total: 9 });
  receive({ type: 'ux-collect-progress', screen: 2, done: 3, total: 9 });
  time = 4000;
  tick();
  const block = doc.querySelector('#ux-collection');
  assert.match(block.textContent, /экран 2 из 2.*3 из 9.*4 с/);
  assert.equal(block.querySelector('progress').value, 3);
  assert.equal(block.querySelector('progress').max, 9);
  assert.equal(doc.querySelector('#ux-clock').getAttribute('aria-hidden'), 'true');
  receive({ type: 'ux-texts', screens: [], missing: ['a','b'] });
  assert.equal(tick, null);
  assert(doc.querySelector('[role="alert"]'));
  receive({ type: 'ux-collect-progress', screen: 2, done: 9, total: 9 });
  assert.equal(doc.querySelector('#ux-collection'), null);
  assert.deepEqual(messages.filter(m => m.apolloEditorialStatistics).map(m => m.apolloEditorialStatistics.phase), ['started','finished']);
});

test('the first check moves from reading to export, visibility and a single completed run', async t => {
  const { win, fx, messages, receive } = await open(t, 'ux-writer');
  const status = { model: 'fixture', skillFound: true, timeoutSeconds: 60 };
  const screen = { screenId: 'a', label: { text: 'Test' }, frameName: 'Test', width: 900,
    texts: [{ nodeId: '1:2', text: 'Example', layer: 'Title', box: { x: 1, y: 2, w: 150, h: 16 } }] };
  const plans = [];
  fx.setHelperClientForTests({
    status: async () => ({ ok: true, value: status }),
    plan: async payload => { plans.push(payload); return { ok: true, value: { planId: 'plan', skillFiles: [] } }; },
    run: async () => ({ ok: true, value: { result: { status: 'clean', findings: [] } } }),
  });
  const recognizing = Promise.withResolvers();
  fx.setLocalOcrForTests(() => recognizing.promise);
  fx.update({ report: { screens: [screen] }, step: 'ux-select', ux: { ...fx.state().ux, selected: ['a'], helper: 'ok', status, model: status.model } });
  await fx.actions.startUxCheck();
  const content = () => win.document.querySelector('dialog').textContent;
  assert.match(content(), /Собираю тексты экрана/);
  receive({ type: 'ux-texts', screens: [screen], missing: [] });
  assert.match(content(), /Готовлю снимок экрана/);
  assert.equal(win.document.querySelector('#ux-clock'), null);
  receive({ type: 'ux-image', screenId: 'a', dataUrl: 'data:image/png;base64,AQ==' });
  assert.match(content(), /какие тексты видны на снимке/);
  assert.equal(plans.length, 0);
  recognizing.resolve({ ok: true, results: [{ id: 't0', status: 'visible' }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(plans.length, 1);
  assert.equal(plans[0].screens[0].image, null);
  assert.equal(plans[0].screens[0].texts[0].text, 'Example');
  assert.equal(fx.state().step, 'ux-result');
  const stats = messages.filter(m => m.apolloEditorialStatistics).map(m => m.apolloEditorialStatistics);
  assert.deepEqual(stats.map(s => s.phase), ['started', 'finished']);
  assert.equal(stats[1].status, 'completed');
});
