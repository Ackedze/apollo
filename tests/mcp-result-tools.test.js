'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const indexer = require('../scripts/index-landing-api');
const workflow = fs.readFileSync(path.join(__dirname, '../instructions/landing/figma-workflow.md'), 'utf8');
const resource = indexer.sections(workflow).find(row => row.id === 'apollo-figma/mcp-result-tools.js');
const helper = () => Function(resource.text)();
const content = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

test('shared helper is reusable through serializable store/load without a Node dependency', () => {
  assert(resource);
  const stored = JSON.parse(JSON.stringify(resource.text));
  const result = vm.runInNewContext('Function(load("helper"))().unpackMcp(response)', {
    load: () => stored, response: content({ results: [] })
  });
  assert.equal(result.status, 'ok');
  assert.deepEqual(JSON.parse(JSON.stringify(result.value)), { results: [] });
});

test('unwrap handles camelCase, snake_case and null structured fields with JSON text', () => {
  const h = helper(), value = { results: [{ key: 'exact-key' }] };
  for (const response of [{ structuredContent: value }, { structured_content: value },
    { structuredContent: null, structured_content: null, ...content(value) }]) {
    assert.deepEqual(h.unpackMcp(response).value, value);
  }
  assert.deepEqual(h.unpackMcp(content([])).value, []);
});

test('missing, malformed, conflicting and multiple JSON payloads remain unknown', () => {
  const h = helper();
  for (const response of [{}, { content: [{ type: 'text', text: '{"results":[' }] },
    { structuredContent: { a: 1 }, structured_content: { a: 2 } },
    { content: [{ type: 'text', text: '{}' }, { type: 'text', text: '[]' }] },
    { content: [{ type: 'text', text: '{}' }, { type: 'text', text: '{"broken":[' }] }]) {
    const result = h.unpackMcp(response);assert.equal(result.status, 'unknown');assert(!('value' in result));
  }
});

test('tool errors are not treated as successful JSON', () => {
  const h = helper();
  for (const response of [{ isError: true, ...content({ results: [] }) }, { status: 'failed' }, { error: { code: 'FAILED' } }]) {
    assert.equal(h.unpackMcp(response).status, 'error');
  }
});

test('image and note blocks survive separately from the parsed JSON source response', () => {
  const h = helper(), response = { content: [{ type: 'text', text: '{"width":1140}' },
    { type: 'image', mimeType: 'image/png', data: 'not-a-live-image' }, { type: 'text', text: 'Screenshot attached' }] };
  const before = JSON.stringify(response), result = h.unpackMcp(response);
  assert.deepEqual(result.value, { width: 1140 });assert.equal(result.imageCount, 1);
  assert.deepEqual(result.notes, ['Screenshot attached']);assert.equal(JSON.stringify(response), before);
  assert.equal(h.unpackMcp({ content: [response.content[1]] }).status, 'unknown');
});

test('exact recipe key disambiguates equal names without a first-match fallback', () => {
  const h = helper(), rows = [{ name: 'Footer', componentSetKey: 'published', libraryKey: 'library' },
    { name: 'Footer', componentSetKey: 'other', libraryKey: 'library' }];
  assert.equal(h.selectRecords(rows, { names: ['Footer'], libraryKeys: ['library'] }).status, 'ambiguous');
  const selected = h.selectRecords(rows, { keys: ['published'] });
  assert.equal(selected.status, 'matched');assert.equal(selected.records[0].componentSetKey, 'published');
  assert.equal(h.selectRecords(rows, { keys: ['publish'] }).matchedCount, 0);
});

test('no criteria preserves every candidate while field projection reduces irrelevant metadata', () => {
  const h = helper(), rows = [{ id: 'one', name: 'First', key: 'first', description: 'Needed if requested', updatedAt: 'date' },
    { id: 'two', name: 'Second', key: 'second', updatedAt: 'date' }], before = JSON.stringify(rows);
  const result = h.selectRecords(rows, { fields: ['description'] });
  assert.equal(result.status, 'unfiltered');assert.equal(result.returnedCount, 2);assert.equal(result.matchedCount, 2);
  assert.deepEqual(result.records.map(row => row.key), ['first', 'second']);
  assert.equal(result.records[0].description, rows[0].description);assert(!('updatedAt' in result.records[0]));
  assert.equal(JSON.stringify(rows), before);
});

test('missing fields and invalid arrays cannot become a false empty result', () => {
  const h = helper();
  for (const rows of [undefined, {}, [null], ['text']]) assert.equal(h.selectRecords(rows).status, 'unknown');
  const result = h.selectRecords([{ name: 'Unknown key' }], { keys: ['published'] });
  assert.equal(result.status, 'unknown');assert.equal(result.unconfirmedCount, 1);
  assert.equal(h.selectRecords([], { keys: ['published'] }).status, 'no-match-in-returned-records');
  assert.equal(h.selectRecords([{ key: 'x' }], { keys: [] }).matchedCount, 0);
  assert.equal(h.selectRecords([], { keys: 'published' }).status, 'unknown');
});

test('projected facts keep requested properties and serialize as complete valid JSON', () => {
  const h = helper(), rows = [{ id: 'a', key: 'component-a', width: 996, height: 300, sizing: 'HUG' },
    { id: 'b', key: 'component-b', width: 996, height: 300, sizing: 'FILL' }];
  const result = h.selectRecords(rows, { fields: ['width', 'height', 'sizing'] });
  assert.deepEqual(JSON.parse(JSON.stringify(result)).records, rows);
});

test('literal Unicode, false, null and requested provenance are preserved', () => {
  const h = helper(), rows = [{ id: 'узел', key: 'ключ', name: 'Карта 🧭', visible: false,
    value: null, sourcePin: 'pinned-source', properties: { Background: false } }];
  const result = h.selectRecords(h.unpackMcp(content(rows)).value,
    { fields: ['visible', 'value', 'sourcePin', 'properties'] });
  assert.deepEqual(result.records, rows);
});

test('tool text is never executed as JavaScript', () => {
  const h = helper();globalThis.__mcpResultTestExecuted = false;
  try {
    const result = h.unpackMcp({ content: [{ type: 'text', text: 'globalThis.__mcpResultTestExecuted = true' }] });
    assert.equal(result.status, 'unknown');assert.equal(globalThis.__mcpResultTestExecuted, false);
  } finally { delete globalThis.__mcpResultTestExecuted; }
});
