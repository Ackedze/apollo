const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { buildSync } = require('esbuild');

const bundle = buildSync({
  absWorkingDir: path.resolve(__dirname, '../..'), bundle: true, write: false, format: 'iife',
  globalName: 'Fixture', outfile: 'window-size-fixture.js', loader: { '.svg': 'dataurl', '.module.css': 'local-css' },
  define: { 'process.env.NODE_ENV': '"production"' },
  stdin: { loader: 'jsx', resolveDir: path.resolve(__dirname, '../..'), contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { flushSync } from 'react-dom';
    import { WindowSizeControls } from './src/design-check/WindowSizeControls';
    export function mount(node, props) {
      const root = createRoot(node);
      flushSync(() => root.render(<WindowSizeControls {...props} />));
      return () => flushSync(() => root.unmount());
    }
  ` },
}).outputFiles.find(file => file.path.endsWith('.js')).text;

test('window grip batches drag updates, recovers from a lost pointer, and preserves keyboard and preset controls', async () => {
  const dom = new JSDOM('<div id="design-check-root"></div>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  const frames = new Map(), widths = [], presets = [];
  let sequence = 0;
  let resolveWidth;
  window.requestAnimationFrame = callback => { frames.set(++sequence, callback); return sequence; };
  window.cancelAnimationFrame = id => frames.delete(id);
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const flushFrame = () => {
    const scheduled = [...frames.values()];
    frames.clear();
    scheduled.forEach(callback => callback(0));
  };
  window.eval(bundle + '\nwindow.Fixture = Fixture;');
  const unmount = window.Fixture.mount(document.querySelector('#design-check-root'), {
    resizeWidth(width) { widths.push(width); return new Promise(resolve => { resolveWidth = resolve; }); },
    async resizeWindow(compact) { presets.push(compact); },
  });
  const grip = document.querySelector('[role="separator"]');
  let captured;
  grip.setPointerCapture = id => { captured = id; };
  grip.hasPointerCapture = id => captured === id;
  grip.releasePointerCapture = () => { captured = undefined; };
  function pointer(type, screenX, { id = 1, buttons = 1 } = {}) {
    const event = new window.MouseEvent(type, { bubbles: true, button: 0, buttons, screenX, clientX: 20 });
    Object.assign(event, { pointerId: id, isPrimary: true });
    (type === 'pointerdown' || type === 'lostpointercapture' ? grip : window).dispatchEvent(event);
  }
  async function expectWidth(expected) {
    for (let attempt = 0; attempt < 20 && grip.getAttribute('aria-valuenow') !== String(expected); attempt++) await tick();
    assert.equal(grip.getAttribute('aria-valuenow'), String(expected));
  }
  async function acknowledge() { resolveWidth(); await expectWidth(widths.at(-1)); }
  try {
    assert.equal(grip.tabIndex, 0);
    pointer('pointerdown', 900);
    pointer('pointermove', 850);
    pointer('pointermove', 830);
    pointer('pointermove', 700, { id: 2 });
    assert.equal(captured, 1);
    assert.equal(frames.size, 1);
    flushFrame();
    assert.deepEqual(widths, [730]);
    pointer('pointermove', 770);
    pointer('pointermove', 500);
    assert.equal(frames.size, 0);
    pointer('lostpointercapture', 500);
    pointer('pointermove', 850);
    await acknowledge();
    flushFrame();
    assert.deepEqual(widths, [730, 600]);
    await acknowledge();
    assert.equal(grip.getAttribute('aria-valuenow'), '600');

    pointer('pointerdown', 500);
    window.dispatchEvent(new window.Event('blur'));
    pointer('pointermove', 620);
    assert.equal(frames.size, 0);
    pointer('pointerdown', 510);
    pointer('pointermove', 660, { buttons: 0 });
    pointer('pointermove', 670);
    assert.equal(frames.size, 0);

    grip.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    flushFrame();
    assert.deepEqual(widths, [730, 600, 620]);
    await acknowledge();
    grip.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: 'End' }));
    flushFrame();
    assert.equal(widths.at(-1), 800);
    await acknowledge();
    document.querySelector('.apollo-window-resize button').click();
    await expectWidth(600);
    document.querySelector('.apollo-window-resize button').click();
    await expectWidth(800);
    assert.deepEqual(presets, [true, false]);
  } finally { unmount(); window.close(); }
});
