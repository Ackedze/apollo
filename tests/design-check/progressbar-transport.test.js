const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');

const app = path.resolve(__dirname, '../..');
const bundle = esbuild.build({
  stdin: { contents: "export { mountDesignCheck, createDesignCheckController, tabDefinitions } from './src/design-check';", resolveDir: app },
  bundle: true, write: false, outfile: path.join(app, 'tests/progressbar-transport.bundle.js'),
  loader: { '.module.css': 'local-css', '.svg': 'dataurl' }, platform: 'browser', format: 'iife', globalName: 'PilotShell',
  // A test-only launcher exercises transport without exposing the production category.
  plugins: [{ name: 'diagnostic-pattern-entry', setup(build) {
    build.onResolve({ filter: /^\.\/AuditOverview$/ }, () => ({ path: 'overview', namespace: 'diagnostic' }));
    build.onLoad({ filter: /.*/, namespace: 'diagnostic' }, () => ({ loader: 'tsx', resolveDir: app,
      contents: `import React from 'react';import {AuditOverview as Actual} from ${JSON.stringify(path.join(app,'src/design-check/AuditOverview.tsx'))};export function AuditOverview(props){return <><Actual {...props}/><button data-diagnostic-pattern-entry onClick={()=>props.onOpen({id:'patterns'})}>Диагностический транспортный сценарий</button></>;}` }));
  } }],
  define: { 'process.env.NODE_ENV': '"production"', __APOLLO_PROGRESSBAR_PILOT__: 'true',
    __APOLLO_PROGRESSBAR_PILOT_ENDPOINT__: '"http://localhost:3001/v1/analyze/codex/runs"' },
}).then(result => result.outputFiles.find(file => file.path.endsWith('.js')).text);
const tick = () => new Promise(resolve => setTimeout(resolve, 10));

async function harness(withPatternSlot = false) {
  const dom = new JSDOM('<iframe id="wrapper"></iframe><iframe id="foreign"></iframe>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const outer = dom.window, parent = outer.document.querySelector('#wrapper').contentWindow;
  parent.document.body.innerHTML = '<iframe id="plugin"></iframe>';
  const ui = parent.document.querySelector('#plugin').contentWindow, requests = [], native = [];
  ui.document.body.innerHTML = '<div id="root"></div><div id="staging"></div><iframe id="child"></iframe>';
  ui.fetch = async (url, options) => {
    requests.push(JSON.parse(options.body));
    return { ok: false, json: async () => ({ success: false, code: 'UNEXPECTED_PILOT_REQUEST' }) };
  };
  parent.postMessage = value => { if (value.pluginMessage?.type === 'progressbar-native-request') native.push(value.pluginMessage); };
  ui.eval((await bundle) + '\nwindow.PilotShell = PilotShell;');
  const controller = ui.PilotShell.createDesignCheckController({ tabs: ui.PilotShell.tabDefinitions });
  const pattern = ui.document.createElement('button');
  pattern.textContent = 'Независимая проверка паттернов';
  ui.document.querySelector('#staging').append(pattern);
  const view = ui.PilotShell.mountDesignCheck(ui.document.querySelector('#root'), controller, withPatternSlot ? { patterns: pattern } : {});
  await tick();
  assert.equal(ui.document.querySelector('[aria-label^="Паттерны:"]'), null);
  ui.document.querySelector('[data-diagnostic-pattern-entry]').click(); await tick();
  return { outer, parent, ui, requests, native, pattern,
    close() { view.unmount(); controller.destroy(); outer.close(); } };
}

test('retired Pilot has no launcher or transport even with legacy defines and a diagnostic Patterns entry', async () => {
  const h = await harness();
  try {
    assert.equal(h.ui.document.querySelector('.apollo-progressbar-start'), null);
    assert.match(h.ui.document.querySelector('[aria-label="Паттерны"]').textContent, /ещё не подключена/);
    const message = { type: 'progressbar-native-result', requestId: 'retired-capture', operation: 'capture',
      result: { schemaVersion: 'apollo.progressbar-capture.v2', captureId: 'retired-capture', complete: true, nodes: [] } };
    for (const source of [h.parent, h.outer, null, h.outer.document.querySelector('#foreign').contentWindow, h.ui.document.querySelector('#child').contentWindow, h.ui]) {
      h.ui.dispatchEvent(new h.ui.MessageEvent('message', { source, data: { pluginMessage: message } }));
    }
    await tick();
    assert.deepEqual(h.native, []);
    assert.deepEqual(h.requests, []);
  } finally { h.close(); }
});

test('removing Pilot preserves the independent Patterns slot and its existing action', async () => {
  const h = await harness(true);
  try {
    let invoked = 0;
    h.pattern.addEventListener('click', () => invoked++);
    assert.equal(h.pattern.closest('[aria-label="Паттерны"]')?.hidden, false);
    h.pattern.click();
    assert.equal(invoked, 1);
    assert.equal(h.ui.document.querySelector('.apollo-progressbar-start'), null);
    assert.deepEqual(h.native, []);
    assert.deepEqual(h.requests, []);
  } finally { h.close(); }
});
