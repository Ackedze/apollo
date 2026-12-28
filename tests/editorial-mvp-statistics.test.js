'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createEditorialMvpStatistics, createEditorialMvpTracking } = require('../src/skills/editorial-mvp/statistics');
const { createProductStatisticsClient } = require('../src/product-statistics/client');
const { createProductStatisticsBridge, ENDPOINT } = require('../src/product-statistics/native');
const protocol = require('../src/product-statistics/protocol');
const { JSDOM } = require('jsdom');
const { createEditorialMvpUi, unpackEditorialMvp } = require('../src/skills/editorial-mvp/ui');

function initial(skill) {
  return { skill, ux: { busy: null, selected: ['screen'], responses: [], failed: [], skipped: [], notSent: [], error: null },
    tp: { busy: null, selected: ['screen'], result: null, runId: 0 }, tr: { busy: null, review: null } };
}
function workflow(skill, emit) {
  let state = initial(skill);
  const observe = createEditorialMvpStatistics(emit);
  const key = { 'ux-writer': 'ux', 'task-passport': 'tp', 'text-reviewer': 'tr' }[skill];
  const change = patch => { const previous = state; state = { ...state, ...patch }; observe(previous, state); };
  return {
    change,
    branch: patch => change({ [key]: { ...state[key], ...patch } }),
    start() { this.branch({ busy: skill === 'text-reviewer' ? 'texts' : 'send' }); },
    complete() {
      const result = skill === 'ux-writer' ? { responses: [{ result: { status: 'clean' } }] }
        : skill === 'task-passport' ? { result: { answer: 'complete' }, draft: { ops: [{ status: 'complete' }] } }
        : { review: { verdict: 'approved', coverage: { label: 'complete' } } };
      this.branch({ ...result, busy: null });
    },
  };
}

for (const skill of ['ux-writer', 'task-passport', 'text-reviewer']) {
  test(`${skill}: one operation per authored workflow, including multi-request progress`, () => {
    const messages = [], flow = workflow(skill, row => messages.push(row));
    flow.change({});
    if (skill === 'text-reviewer') { flow.branch({ busy: 'context' }); flow.branch({ busy: null }); }
    assert.equal(messages.length, 0, 'opening and preparing context are not executions');
    flow.start();
    flow.branch({ busy: 'send' }); flow.branch({ busy: 'send' });
    assert.equal(messages.length, 1);
    flow.complete(); flow.change({});
    assert.deepEqual(messages.map(row => [row.run, row.phase, row.status]), [[1, 'started', null], [1, 'finished', 'completed']]);
    flow.start(); flow.complete();
    assert.deepEqual(messages.map(row => row.run), [1, 1, 2, 2]);
    assert(!JSON.stringify(messages).includes('"screen"'), 'no screen IDs or document contents cross the boundary');
  });
  test(`${skill}: failed and cancelled runs never become completed`, () => {
    const messages = [], flow = workflow(skill, row => messages.push(row));
    flow.start(); flow.branch({ busy: null, error: 'synthetic error', blocker: 'synthetic blocker' });
    assert.equal(messages.at(-1).status, 'failed');
    flow.start();
    if (skill === 'task-passport') flow.branch({ busy: null, runId: 1 });
    else { flow.branch({ stopRequested: true }); flow.branch({ busy: null, stopRequested: false }); }
    assert.equal(messages.at(-1).status, 'cancelled');
  });
}

test('partial coverage and stale passport results preserve the authored distinctions', () => {
  for (const [skill, patch] of [
    ['ux-writer', { responses: [{ result: { status: 'incomplete' } }], busy: null }],
    ['task-passport', { result: { answer: 'incomplete' }, draft: { ops: [{ status: 'pending' }] }, busy: null }],
    ['text-reviewer', { review: { verdict: 'stopped', coverage: { label: 'partial' } }, busy: null }],
  ]) {
    const messages = [], flow = workflow(skill, row => messages.push(row));
    flow.start(); flow.branch(patch);
    assert.equal(messages.at(-1).status, 'partial');
  }
  const messages = [], flow = workflow('task-passport', row => messages.push(row));
  flow.branch({ result: { answer: 'complete' }, draft: { ops: [{ status: 'complete' }] } });
  flow.start(); flow.branch({ busy: null, error: 'new request failed' });
  assert.equal(messages.at(-1).status, 'failed', 'a preserved older passport is not a fresh result');
  flow.start(); flow.branch({ runId: 1, busy: null });
  assert.equal(messages.at(-1).status, 'cancelled', 'the authored stop increments the passport run ID');
});

test('a stop requested on the last screen does not hide an already complete result', () => {
  for (const skill of ['ux-writer', 'text-reviewer']) {
    const messages = [], flow = workflow(skill, row => messages.push(row));
    flow.start(); flow.branch({ stopRequested: true }); flow.complete();
    assert.equal(messages.at(-1).status, 'completed');
  }
  const messages = [], flow = workflow('ux-writer', row => messages.push(row));
  flow.start(); flow.branch({ stopRequested: true });
  flow.branch({ busy: null, stopRequested: false, responses: [{ result: { status: 'clean' } }], notSent: ['another-screen'] });
  assert.equal(messages.at(-1).status, 'cancelled');
});

test('host tracking rejects foreign, duplicate, malformed and out-of-order messages', () => {
  const calls = [], tracking = createEditorialMvpTracking('ux-writer', {
    begin: (...args) => { calls.push(args); return { finish: (...args) => calls.push(args) }; },
  }, () => 'iOS');
  const start = { version: 1, skill: 'ux-writer', run: 1, phase: 'started', status: null, screens: 2 };
  const end = { ...start, phase: 'finished', status: 'completed' };
  for (const value of [null, { ...start, privateText: 'private' }, { ...start, skill: 'task-passport' },
    { ...start, screens: -1 }, { ...start, run: 1.5 }, { ...start, status: 'completed' }, end]) tracking.accept(value);
  assert.equal(calls.length, 0);
  tracking.accept(start); tracking.accept(start); tracking.accept({ ...start, run: 2 });
  tracking.accept({ ...end, run: 2 }); tracking.accept({ ...end, screens: 3 });
  assert.equal(calls.length, 1);
  tracking.accept(end); tracking.accept(end); tracking.accept(start);
  assert.deepEqual(calls, [['ux-writer-v2', 'check', { platform: 'iOS' }], ['completed', { screens: 2 }]]);
  tracking.accept({ ...start, run: 2 }); tracking.close(); tracking.close();
  tracking.accept({ ...end, run: 2 }); tracking.accept({ ...start, run: 3 });
  assert.deepEqual(calls.at(-1), ['interrupted']); assert.equal(calls.length, 4);
});

test('host accepts events only from its ready current iframe and closes unfinished runs', async () => {
  const root = path.resolve(__dirname,'..');
  const {asset} = require('../scripts/editorial-mvp.cjs').editorialMvp(root,'http://localhost:3001');
  const dom = new JSDOM('<button id="opener">Open</button>'+asset);
  const saved = { window: global.window, document: global.document };
  global.window = dom.window; global.document = dom.window.document;
  const calls = [], sent = [];
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const telemetry = { begin: (...args) => { calls.push(args); return { finish: (...args) => calls.push(args) }; } };
  try {
    const ui = createEditorialMvpUi(value => sent.push(value), () => 'fixture-session', () => true, telemetry);
    await ui.open('task-passport', document.getElementById('opener'));
    const frame = document.querySelector('iframe').contentWindow;
    const message = (source, data) => dom.window.dispatchEvent(new dom.window.MessageEvent('message', { source, data }));
    const start = { version: 1, skill: 'task-passport', run: 1, phase: 'started', status: null, screens: 1 };
    message(frame, { apolloEditorialStatistics: start }); assert.equal(calls.length, 0);
    message(frame, { apolloEditorialReady: true });
    message(dom.window, { apolloEditorialStatistics: start }); assert.equal(calls.length, 0);
    message(frame, { apolloEditorialStatistics: start }); message(frame, { apolloEditorialStatistics: start });
    assert.equal(calls.length, 1);
    message(frame, { apolloEditorialClose: true });
    assert.deepEqual(calls.at(-1), ['interrupted']);
    message(frame, { apolloEditorialStatistics: { ...start, run: 2 } });
    assert.equal(calls.length, 2);
    assert(!sent.some(row => row.type === 'editorial-mvp-request'), 'telemetry is not forwarded to the document writer');
  } finally {
    dom.window.close(); global.window = saved.window; global.document = saved.document;
  }
});

test('the compiled authored state updater emits metadata without altering its workflow', async () => {
  const html = fs.readFileSync(path.join(__dirname, '../dist/ui.html'), 'utf8');
  const asset = html.match(/<script id="apollo-editorial-mvp-asset" type="text\/plain" data-bytes="(\d+)" data-alphabet='([^']+)'>([^<]+)<\/script>/);
  assert(asset);
  const unpacked = await unpackEditorialMvp({ dataset: { bytes: asset[1], alphabet: asset[2] }, textContent: asset[3] });
  const script = unpacked.match(/<script>([\s\S]*?)<\/script>/)[1];
  const dom = new JSDOM('<div id="app"></div>', { runScripts: 'outside-only' });
  const win = dom.window, messages = [];
  win.postMessage = value => messages.push(value);
  try {
    win.eval(script.replace('  onPluginMessage(handlePluginMessage);',
      '  window.fixture = { update, initial: createInitialState, state: () => state };\n  onPluginMessage(handlePluginMessage);'));
    for (const skill of ['ux-writer', 'task-passport', 'text-reviewer']) {
      win.fixture.update({ ...win.fixture.initial(), skill });
      const key = { 'ux-writer': 'ux', 'task-passport': 'tp', 'text-reviewer': 'tr' }[skill];
      const current = () => win.fixture.state()[key];
      win.fixture.update({ [key]: { ...current(), busy: skill === 'text-reviewer' ? 'texts' : 'send' } });
      const result = skill === 'ux-writer' ? { responses: [{ result: { status: 'clean', findings: [], privateText: 'never-export' } }] }
        : skill === 'task-passport' ? { result: { answer: 'complete' }, draft: { ops: [{ status: 'complete' }] } }
        : { review: { verdict: 'approved', coverage: { label: 'complete' } } };
      win.fixture.update({ [key]: { ...current(), ...result, busy: null } });
    }
    const stats = messages.filter(row => row.apolloEditorialStatistics).map(row => row.apolloEditorialStatistics);
    assert.equal(stats.length, 6);
    assert.deepEqual(stats.map(row => row.phase), ['started', 'finished', 'started', 'finished', 'started', 'finished']);
    assert(stats.filter(row => row.phase === 'finished').every(row => row.status === 'completed'));
    assert(!JSON.stringify(stats).includes('never-export'));
  } finally { win.close(); }
});

async function settle(predicate) {
  for (let n = 0; n < 200; n++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.fail('synthetic delivery did not settle');
}
function delivery(t, { offline = false, hubStatus = 200 } = {}) {
  const records = new Map([['apollo.alfa-hub.keys', { prod: 'fixture-prod' }]]), stats = [], hub = [];
  let client;
  const storage = { keysAsync: async () => [...records.keys()], getAsync: async key => records.get(key),
    setAsync: async (key, value) => records.set(key, value), deleteAsync: async key => records.delete(key) };
  const api = { fileKey: 'synthetic-file', root: { name: 'Synthetic file' }, currentPage: { id: '1:2' }, currentUser: { id: 'fixture-user', name: 'Fixture' } };
  const hash = event => crypto.createHash('sha256').update(protocol.canonical(event)).digest('hex');
  const bridge = createProductStatisticsBridge({ api, storage, hash, post: message => client.accept(message) });
  client = createProductStatisticsClient({ send: message => bridge.accept(message), pluginVersion: 'fixture', retryMs: 100000,
    request: async (url, options) => {
      const event = JSON.parse(options.body);
      if (url === ENDPOINT) {
        if (offline) throw Error('synthetic offline');
        stats.push(event);
        return Response.json({ accepted: true, state: 'database-saved', event_id: event.payload.event_id, event_hash: hash(event) });
      }
      assert.equal(url, 'https://alfa-hub.ru/api/v1/figma/apollo/stats');
      assert.equal(options.headers.Authorization, 'Bearer fixture-prod');
      hub.push(event);
      return Response.json({ success: hubStatus === 200 }, { status: hubStatus });
    },
  });
  t.after(() => client.close());
  return { client, api, records, stats, hub, online: () => { offline = false; } };
}

test('MVP workflows reach Apollo Stats and Alfa Hub PROD once with identical terminal identity', async t => {
  const h = delivery(t);
  for (const skill of ['ux-writer', 'task-passport', 'text-reviewer']) {
    const tracking = createEditorialMvpTracking(skill, h.client, () => 'Desktop');
    const flow = workflow(skill, row => tracking.accept(row));
    flow.start(); h.api.currentPage.id = '9:9'; flow.complete(); flow.change({}); tracking.close();
    h.api.currentPage.id = '1:2';
  }
  await settle(() => h.stats.length === 6 && h.hub.length === 3 && h.client.getState().queued === 0);
  for (const event of h.hub) {
    const final = h.stats.find(row => row.payload.event_id === event.payload.event_id);
    assert(final); assert.equal(final.payload.event_type, 'operation.finished');
    assert.equal(final.payload.feature_id, event.payload.skill_id);
    assert.equal(final.page_id, '1:2'); assert.equal(event.page_id, '1:2');
  }
  assert.deepEqual(h.hub.map(row => row.payload.skill_id).sort(), ['task-passport', 'text-reviewer', 'ux-writer-v2']);
  assert(h.stats.every(protocol.valid));
});

test('Stats outage retains events and Hub failure is independent of Stats persistence', async t => {
  const offline = delivery(t, { offline: true });
  const tracking = createEditorialMvpTracking('ux-writer', offline.client);
  const flow = workflow('ux-writer', row => tracking.accept(row));
  flow.start(); flow.complete();
  await settle(() => [...offline.records.values()].filter(protocol.valid).length === 2 && offline.hub.length === 1);
  offline.online(); await offline.client.flush();
  await settle(() => offline.stats.length === 2 && offline.client.getState().queued === 0);
  assert.equal(offline.hub.length, 1, 'retrying the Stats queue does not resend Hub');
  const rejected = delivery(t, { hubStatus: 503 });
  const other = createEditorialMvpTracking('task-passport', rejected.client);
  const passport = workflow('task-passport', row => other.accept(row)); passport.start(); passport.complete();
  await settle(() => rejected.stats.length === 2 && rejected.client.getState().alfaHub?.prod === 'http-503');
});
