const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { gunzipSync } = require('node:zlib');
const { build } = require('esbuild');
const { JSDOM } = require('jsdom');
const { editorialMvp } = require('../scripts/editorial-mvp.cjs');
const { UI_SCHEMA } = require('../src/design-check/ui-protocol');
const { unpackEditorialMvp } = require('../src/skills/editorial-mvp/ui');
const { createEditorialMvpNative } = require('../src/skills/editorial-mvp/native');
const { fixture } = require('./document-audit.test');

const root = path.join(__dirname, '..');
const input = name => fs.readFileSync(path.join(root, name));

function shippedMarkup() {
  const asset = input('dist/ui.html').toString()
    .match(/<script id="apollo-editorial-mvp-asset" type="text\/plain" data-bytes="(\d+)" data-alphabet='([^']+)'>([^<]+)<\/script>/);
  assert(asset);
  return unpackEditorialMvp({ dataset: { bytes: asset[1], alphabet: asset[2] }, textContent: asset[3] });
}

test('shipping bytes preserve the authored UI and OCR engine, excluding only the two pinned languages', async () => {
  assert(input('dist/code.js').length + input('dist/ui.html').length <= 15_000_000);
  const shipped = await shippedMarkup();
  const original = gunzipSync(input('src/skills/editorial-mvp/upstream/ui.html.gz')).toString();
  const ocr = html => html.match(/<script type="text\/plain" id="ocr-engine">([\s\S]*?)<\/script>/)?.[1];
  assert(ocr(original)?.length > 9_000_000);
  assert.equal((ocr(shipped).match(/__APOLLO_OCR_/g)||[]).length,2);
  assert.equal(ocr(shipped),ocr(require('../scripts/editorial-mvp.cjs').editorialSource(root).html));
  assert(ocr(shipped).length < 2000000);
  assert(shipped.startsWith(original.split('</style>')[0]));
  assert(shipped.includes('.skill-home { display: none; }'));
  assert(shipped.includes('var HELPER_URL = "http://localhost:3001/editorial-mvp";'));
  const source = require('../dist/build-inputs.json').editorialMvp;
  assert.equal(source.revision, '2e91eb6f3299ac3c8d2de4584cda04ae6085603d');
  assert.equal(source.localSource.sourceSha256, '5afd65ea66f3f351f0b6724fb23b03d94550ae0e0b6f9f94eb3f76a5c9236192');
});

test('the approved screens use one host modal and keep the authored action and close guards', async () => {
  const script = (await shippedMarkup()).match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const [skill, heading] of [['ux-writer', 'Выберите, что проверить'], ['task-passport', 'Выберите флоу для паспорта'],
    ['text-reviewer', 'Выберите флоу для ревью']]) {
    const dom = new JSDOM('<div id="app"></div>', { runScripts: 'outside-only' });
    const win = dom.window;
    let modalOpens = 0;
    const updates = [];
    win.HTMLDialogElement.prototype.showModal = () => { modalOpens++; };
    win.postMessage = data => updates.push(data);
    const fromApollo = data => win.dispatchEvent(new win.MessageEvent('message', { source: win, data }));
    try {
      win.eval(script);
      assert(updates.some(message => message.apolloEditorialReady));
      fromApollo({ apolloEditorialSkill: skill });
      const screen = win.document.querySelector('dialog[open]');
      assert.equal(modalOpens, 0);
      assert.equal(screen.querySelector('h2').textContent, heading);
      assert.deepEqual([...screen.querySelectorAll('.bar-actions > button')].map(button => button.className), ['nav-back', 'primary']);
      const close = screen.querySelector('.skill-close');
      close.disabled = true;
      fromApollo({ apolloEditorialDismiss: true });
      assert(screen.open);
      assert(!updates.some(message => message.apolloEditorialClose));
      close.disabled = false;
      close.click();
      assert(!screen.open && updates.some(message => message.apolloEditorialClose));
    } finally { win.close(); }
  }
});

test('only the host supplies the exact window width for editorial focus geometry', () => {
  const received = [];
  let ui;
  const adapter = createEditorialMvpNative({ ui: {} }, () => {}, original => {
    ui = original.ui;
    ui.onmessage = message => received.push(message);
  });
  adapter.setHostWidth(600);
  adapter.accept({ type: 'editorial-mvp-open', session: 'preview' });
  assert.equal(ui.hostWidth, 600);
  adapter.accept({ type: 'editorial-mvp-request', session: 'preview', message: { type: 'resize-window', compact: false } });
  assert.deepEqual(received, []);
  assert.equal(ui.hostWidth, 600);
  adapter.setHostWidth(720);
  assert.equal(ui.hostWidth, 720);
});

test('the shipped model adapter reads the Proxy model once per authored workflow start', async () => {
  const html = await shippedMarkup();
  const begin = html.indexOf('  // Apollo Proxy owns the model.');
  const end = html.indexOf('  var uxLabel =', begin);
  assert(begin >= 0 && end > begin);
  const state = { skill: '', step: 'start', ux: { model: 'old' } };
  const results = [], names = ['startUxCheck', 'startPassport', 'startReview'];
  const actions = Object.fromEntries(names.map(name => [name, () => results.push([name, state.ux.model])]));
  let configuration = 'new', calls = 0;
  vm.runInNewContext(html.slice(begin, end), { state, actions,
    helper: { status: async () => { calls++; return { ok: true, value: { model: configuration } }; } },
    updateUx: value => Object.assign(state.ux, value),
  });
  assert.equal(calls, 0);
  for (const name of names) {
    state.skill = name;
    configuration = `model-for-${name}`;
    await actions[name]();
  }
  assert.equal(calls, 3);
  assert.deepEqual(results, names.map(name => [name, `model-for-${name}`]));
});

test('the shipped host keeps the class names its shared controls rely on', () => {
  const html = input('dist/ui.html').toString();
  const css = html.match(/<style>([\s\S]*?)<\/style>/)?.[1];
  const js = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert(css && js);
  for (const name of ['Button_primary', 'Button_secondary', 'Button_loader', 'IconSlot_root']) {
    assert(css.includes(`.${name}`), `${name} must remain in the host stylesheet`);
    assert(js.includes(`"${name}"`), `${name} must remain in the generated component`);
  }
});

test('packed Reglyph catalogs decode in a Figma-like VM with the same values and order', async () => {
  const names = ['default', 'services'];
  const catalogs = names.map(name => `./src/skills/reglyph/${name}.json`);
  const contents = `module.exports = [${catalogs.map(file => `require(${JSON.stringify(file)})`).join(',')}];`;
  const result = await build({ absWorkingDir: root, stdin: { contents, resolveDir: root }, platform: 'browser',
    format: 'cjs', bundle: true, write: false, target: 'es2017', plugins: [editorialMvp(root, 'http://localhost:3001').plugin] });
  const module = { exports: {} };
  vm.runInNewContext(result.outputFiles[0].text, { module, TextDecoder: undefined, atob: undefined });
  assert.equal(JSON.stringify(module.exports), JSON.stringify(catalogs.map(file => JSON.parse(input(file)))));
});

test('the shipped Main opens the original session, relays its selection reader and releases the session', async () => {
  const f = fixture();
  const screen = f.node('10:1', 'FRAME', f.page, { name: 'Экран заказа', width: 960, height: 720 });
  f.page.selection = [screen];
  f.api.root = { name: 'Fixture' };
  const resizes = [];
  f.api.ui.resize = (...size) => resizes.push(size);
  vm.runInNewContext(input('dist/code.js').toString(), { figma: f.api, __html__: '', setTimeout, clearTimeout, TextEncoder });
  const send = (type, session, message) => f.api.ui.onmessage({ type, session, ...(message ? { message } : {}) });
  const resize = async (compact) => {
    await f.api.ui.onmessage({ type: 'design-check-ui-request', schemaVersion: UI_SCHEMA,
      requestId: `resize-${compact}`, operation: 'resize', payload: { compact } });
    await new Promise(resolve => setImmediate(resolve));
  };
  const original = () => f.messages.filter(row => row.type === 'editorial-mvp-event' && row.session === 'session-one').map(row => row.message);
  try {
    await resize(false);
    await send('editorial-mvp-open', 'session-one');
    assert.deepEqual(original()[0], { type: 'plugin-ready', fileName: 'Fixture', pageName: 'Страница', selectionCount: 1 });
    assert.deepEqual(resizes, [[800, 860]]);
    const request = { type: 'request-scope-preview', scopeKind: 'selection' };
    await send('editorial-mvp-request', 'foreign', request);
    assert.equal(original().length, 1);
    await send('editorial-mvp-request', 'session-one', request);
    assert.deepEqual(original().at(-1).preview.screens.map(row => row.id), [screen.id]);
    await send('editorial-mvp-close', 'session-one');
    assert.deepEqual(resizes, [[800, 860]]);
    f.emit('selectionchange');
    await send('editorial-mvp-request', 'session-one', request);
    assert.equal(original().length, 2);

    await resize(true);
    await send('editorial-mvp-open', 'session-two');
    assert.deepEqual(resizes, [[800, 860], [600, 645]]);
    await send('editorial-mvp-close', 'session-two');
    assert.deepEqual(resizes, [[800, 860], [600, 645]]);
  } finally { f.emit('close'); }
});
