const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');

const app = path.resolve(__dirname, '../..');
const outputs = esbuild.buildSync({
  stdin: { contents: `
    import {mountDesignCheck, createDesignCheckController, tabDefinitions} from './src/design-check';
    export function mount(node, connected) {
      const calls = [];
      const dialogue = connected ? {
        status: async () => ({available:true, version:'fixture', busy:false}),
        send: async input => { calls.push(input); return {source:'codex', text:'Синтетический ответ'}; }
      } : undefined;
      const controller = createDesignCheckController({tabs:tabDefinitions, dialogue});
      controller.openChat();
      const view = mountDesignCheck(node, controller);
      return {calls, send:controller.sendChat, getState:controller.getState,
        destroy() {view.unmount(); controller.destroy();}};
    }
  `, resolveDir: app, loader: 'jsx' },
  bundle: true, write: false, outfile: path.join(app, 'tests/ask-start-screen.bundle.js'),
  loader: { '.module.css': 'local-css', '.svg': 'dataurl' },
  platform: 'browser', format: 'iife', globalName: 'AskStartTest',
  define: { 'process.env.NODE_ENV': '"production"' }
}).outputFiles;
const js = outputs.find(file => file.path.endsWith('.js')).text;
const css = outputs.find(file => file.path.endsWith('.css')).text;
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

async function harness(connected, run) {
  const dom = new JSDOM('<div id="root"></div>', {
    runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://apollo-fixture.invalid/'
  });
  const w = dom.window, d = w.document;
  const style = d.createElement('style'); style.textContent = css; d.head.append(style);
  w.eval(js + '\nwindow.AskStartFixture=AskStartTest;');
  const mounted = w.AskStartFixture.mount(d.querySelector('#root'), connected);
  try { await tick(); await run(w, d, mounted); }
  finally { mounted.destroy(); dom.window.close(); }
}

test('Ask starts with the design prompt centered in its panel and removes it from a real first dialogue', async () => {
  await harness(true, async (w, d, mounted) => {
    const empty = d.querySelector('.design-check-chat-empty'), title = empty.querySelector('h2');
    assert.equal(title.textContent, 'Задайте вопросо компонентах и паттернах');
    assert.equal(title.querySelectorAll('br').length, 1);
    assert.equal(empty.querySelector('p').textContent, 'Вопрос по базе знаний. Снимок макета и результат проверки сюда не передаются');
    assert(![...d.querySelectorAll('h2')].some(node => node.textContent === 'Чат с Apollo'));
    const layout = w.getComputedStyle(empty), heading = w.getComputedStyle(title);
    assert.equal(layout.position, 'absolute'); assert.equal(layout.top, '50%'); assert.equal(layout.left, '50%');
    assert.equal(layout.transform.replace(/\s/g, ''), 'translate(-50%,-50%)'); assert.equal(layout.width, '392px');
    assert.equal(layout.maxWidth, 'calc(100% - 40px)'); assert.equal(layout.gap, '10px'); assert.equal(layout.textAlign, 'center');
    assert.equal(heading.fontSize, '18px'); assert.equal(heading.lineHeight, '24px'); assert.equal(heading.fontWeight, '400');
    let anchor = empty.parentElement;
    while (anchor && !['relative', 'absolute', 'fixed', 'sticky'].includes(w.getComputedStyle(anchor).position)) anchor = anchor.parentElement;
    assert.equal(anchor, d.querySelector('.agent-chat-panel'), 'The center belongs to the whole panel, not the bottom-aligned message list');
    assert.equal(w.getComputedStyle(d.querySelector('.agent-composer')).borderRadius, '32px');
    assert.equal(w.getComputedStyle(d.querySelector('.agent-composer-input')).fontSize, '16px');
    assert.match(d.querySelector('.agent-proxy-version').textContent, /fixture/);
    assert.equal(mounted.getState().chat.messages.length, 0);
    assert.equal(await mounted.send('Вопрос по кнопке?'), true); await tick();
    assert.equal(d.querySelector('.design-check-chat-empty'), null);
    assert.deepEqual(Array.from(mounted.getState().chat.messages, message => message.text), ['Вопрос по кнопке?', 'Синтетический ответ']);
    assert.equal(mounted.calls.length, 1); assert.equal(mounted.calls[0].question, 'Вопрос по кнопке?');
    assert.equal(mounted.calls[0].dialogue.length, 0);
  });
});

test('the unconnected start screen keeps its honest status and disabled composer', async () => {
  await harness(false, async (_w, d, mounted) => {
    assert.equal(d.querySelector('.design-check-chat-empty h2').textContent, 'Чат ещё не подключён к плагину.');
    assert.equal(d.querySelector('textarea[aria-label="Вопрос Apollo"]').disabled, true);
    assert.equal(d.querySelector('button[aria-label="Отправить вопрос"]').disabled, true);
    assert.equal(mounted.calls.length, 0);
    assert.equal(mounted.getState().chat.messages.length, 0);
  });
});
