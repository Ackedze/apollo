const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { JSDOM } = require('jsdom');

const app = path.resolve(__dirname, '../..');
const bundle = esbuild.buildSync({ stdin: { contents: `
  import React, {useState} from 'react';
  import {createRoot} from 'react-dom/client';
  import {flushSync} from 'react-dom';
  import {MarkdownMessage, MarkdownReferenceContext} from './src/design-check/MarkdownMessage';
  import {AskSourceModal} from './src/design-check/AskSourceModal';
  import {prepareAskSourcePresentation} from './src/design-check/ask-source-presentation';
  function Fixture({readSource}) {
    const [source, setSource] = useState(null);
    const reference = {targets: new Set(['patterns/buttons.md']), open: (target, label, opener) => setSource({target, label, opener})};
    return <><MarkdownReferenceContext.Provider value={reference}>
      <MarkdownMessage text={'Источники: [Макет в Figma](https://www.figma.com/design/answer-fixture), [Паттерн кнопок](patterns/buttons.md) и [Недоступный документ](products/ab/missing.md)'} />
    </MarkdownReferenceContext.Provider>{source && <AskSourceModal token="signed-token" label={source.label}
      returnFocus={source.opener} readSource={readSource} onClose={() => setSource(null)} />}</>;
  }
  export function mount(node, readSource) {
    const root = createRoot(node); flushSync(() => root.render(<Fixture readSource={readSource} />));
    return () => flushSync(() => root.unmount());
  }
  export {prepareAskSourcePresentation};
`, resolveDir: app, loader: 'jsx' }, bundle: true, write: false, platform: 'browser', format: 'iife', globalName: 'AskSourceTest',
  define: { 'process.env.NODE_ENV': '"production"' } }).outputFiles[0].text;

const delay = () => new Promise(resolve => setTimeout(resolve, 30));
async function harness(readSource, run) {
  const css = ['src/design-check/v3/shell.css', 'src/skills/layer-names/ui.css', 'src/design-check/new-shell.css',
    'src/design-check/integration.css', 'src/design-check/finding-card.css'].map(file => fs.readFileSync(path.join(app, file), 'utf8')).join('\n');
  const dom = new JSDOM(`<style>${css}</style><div id="tool-dialog" class="apollo-skill-dialog"></div><div class="design-check-shell"><div id="root"></div></div>`, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://apollo-fixture.invalid/' });
  const w = dom.window;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; this.querySelector('button')?.focus(); };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.eval(bundle + '\nwindow.AskSourceFixture=AskSourceTest;');
  const unmount = w.AskSourceFixture.mount(w.document.querySelector('#root'), readSource);
  try { await delay(); await run(w); }
  finally { unmount(); dom.window.close(); }
}

test('source click shows loading, renders Markdown and restores focus after keyboard cancel', async () => {
  let resolveRead;
  let readCalls = 0;
  const pending = new Promise(resolve => { resolveRead = resolve; });
  await harness(() => { readCalls += 1; return pending; }, async w => {
    const d = w.document, opener = d.querySelector('.md-reference-button');
    const answerLink = d.querySelector('.markdown-root > .md-block a');
    assert.equal(answerLink.href, 'https://www.figma.com/design/answer-fixture'); assert.equal(answerLink.target, '_blank');
    assert.equal(answerLink.rel, 'noopener noreferrer');
    assert.equal(opener.textContent, 'Источник →');
    assert.equal(opener.title, 'Открыть источник: Паттерн кнопок');
    assert.equal(opener.getAttribute('aria-label'), 'Открыть источник: Паттерн кнопок');
    const openerStyle = w.getComputedStyle(opener);
    assert.equal(openerStyle.textDecorationLine, 'underline'); assert.equal(openerStyle.textDecorationStyle, 'solid');
    const missing = [...d.querySelectorAll('.md-reference')].find(node => node.textContent === 'Недоступный документ');
    assert.equal(missing.tagName, 'SPAN'); missing.click(); await delay();
    assert.equal(readCalls, 0); assert.equal(d.querySelector('dialog'), null);
    opener.focus(); opener.click(); await delay();
    assert.equal(readCalls, 1);
    let dialog = d.querySelector('dialog.apollo-ask-source-dialog');
    assert.equal(dialog.open, true); assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(dialog.querySelector('header h2').textContent, 'Паттерн кнопок');
    assert.equal(dialog.querySelector('[role="status"]').textContent, 'Открываем документ…');
    assert.equal(dialog.querySelector('.apollo-ask-source-scroll').getAttribute('aria-busy'), 'true');
    resolveRead({ path: 'patterns/buttons.md', title: 'Кнопки', markdown: '# Кнопки\n\nПравило. [Макет в Figma](https://www.figma.com/design/fixture)', sha256: 'c'.repeat(64) });
    await delay(); dialog = d.querySelector('dialog');
    assert.doesNotMatch(dialog.textContent, /patterns\/buttons\.md/); assert.match(dialog.textContent, /Кнопки.*Правило\./s);
    const external = dialog.querySelector('.apollo-ask-source-document a'); assert.equal(external.href, 'https://www.figma.com/design/fixture');
    assert.equal(external.target, '_blank'); assert.equal(external.rel, 'noopener noreferrer');
    dialog.dispatchEvent(new w.Event('cancel', { cancelable: true })); await delay();
    assert.equal(d.querySelector('dialog'), null); assert.equal(d.activeElement, opener);
  });
});

test('source modal exposes an error and retries the same signed source', async () => {
  let calls = 0;
  const readSource = async () => {
    calls += 1;
    if (calls === 1) throw new Error('Документ изменился после ответа.');
    return { path: 'patterns/buttons.md', title: 'Кнопки', markdown: '# Обновлённый документ', sha256: 'd'.repeat(64) };
  };
  await harness(readSource, async w => {
    const d = w.document; d.querySelector('.md-reference-button').click(); await delay();
    const dialog = d.querySelector('dialog'), alert = dialog.querySelector('[role="alert"]');
    assert.equal(alert.textContent, 'Не удалось открыть документ. Повтори попытку.');
    dialog.querySelector('.apollo-ask-source-error button').click(); await delay();
    assert.equal(calls, 2); assert.match(dialog.textContent, /Обновлённый документ/);
    dialog.querySelector('[aria-label="Закрыть источник"]').click(); await delay(); assert.equal(d.querySelector('dialog'), null);
  });
});

test('pattern source presents only useful metadata and keeps RuleID on its heading', async () => {
  const markdown = `---
id: ptrn:components.tabs-view
platforms: [web]
lastReviewed: 2026-07-15
---

# Pattern: TabsView

- documentType: pattern
- patternType: component
- owner: Design System
- platforms: desktop, mobileweb, adaptive
- updatedAt: 2026-07-14
- figmaLink: https://www.figma.com/design/pattern-fixture

## Section 1: Определение

Содержательное определение.

### Rule 1: Используй TabsView

- ruleId: rule:components.tabs-view.use-tabs-view
- severity: error
- appliesTo: component
- checkType: deterministic
- autofix: partial

Не размещай TabsPrimary отдельно.

#### Правильно

- Используй TabsView для продуктовой навигации.
- Сохраняй один выбранный таб.

#### Неправильно

- Не размещай TabsPrimary отдельно.

\`\`\`text
## Section 10: Машинная обработка
- ruleId: rule:example.in-code
\`\`\`

## Section 2: Пример

Содержательный пример после кода.

## Section 10: Машинная обработка

- Служебная проверка.
`;
  await harness(async () => ({ path: 'products/ab/patterns/tabs-view.md', title: 'TabsView', markdown, sha256: 'e'.repeat(64) }), async w => {
    const d = w.document; d.querySelector('.md-reference-button').click(); await delay();
    const dialog = d.querySelector('dialog.apollo-ask-source-dialog'), text = dialog.textContent;
    assert.doesNotMatch(text, /products\/ab\/patterns\/tabs-view\.md|ptrn:components|Pattern: TabsView|documentType|Design System/);
    assert.doesNotMatch(text, /severity:|appliesTo:|checkType:|autofix:|Служебная проверка/);
    const metadata = dialog.querySelector('.apollo-ask-source-document-meta');
    assert.equal(metadata.children.length, 4); assert.match(metadata.textContent, /Figma.*desktop, mobileweb, adaptive.*2026-07-14.*2026-07-15/s);
    const figma = metadata.querySelector('a'); assert.equal(figma.href, 'https://www.figma.com/design/pattern-fixture');
    assert.equal(figma.target, '_blank'); assert.equal(figma.rel, 'noopener noreferrer');
    const section = [...dialog.querySelectorAll('.md-h1')].find(node => node.firstChild.textContent === 'Section 1: Определение');
    const rule = [...dialog.querySelectorAll('.md-h2')].find(node => node.firstChild.textContent === 'Rule 1: Используй TabsView');
    const examples = [...dialog.querySelectorAll('.md-h3')].filter(node => /^(Правильно|Неправильно)$/.test(node.firstChild.textContent));
    assert.ok(section); assert.ok(rule); assert.deepEqual(examples.map(node => node.firstChild.textContent), ['Правильно', 'Неправильно']);
    assert.equal(rule.hasAttribute('title'), false); assert.equal(rule.tabIndex, 0);
    const tooltip = rule.querySelector('.md-rule-tooltip');
    assert.equal(tooltip.textContent, 'RuleID: rule:components.tabs-view.use-tabs-view');
    assert.equal(tooltip.getAttribute('role'), 'tooltip'); assert.equal(rule.getAttribute('aria-describedby'), tooltip.id);
    assert.equal(w.getComputedStyle(tooltip).visibility, 'hidden'); rule.focus();
    assert.equal(d.activeElement, rule);
    const modalCss = fs.readFileSync(path.join(app, 'src/design-check/new-shell.css'), 'utf8');
    assert.match(modalCss, /\.md-rule-heading:hover \.md-rule-tooltip,.+\.md-rule-heading:focus \.md-rule-tooltip\s*\{[^}]*visibility:visible;[^}]*opacity:1;/s);
    const list = dialog.querySelector('.apollo-ask-source-document .md-list'), listStyle = w.getComputedStyle(list);
    assert.equal(listStyle.marginLeft, '0px'); assert.equal(listStyle.paddingLeft, '0px'); assert.equal(listStyle.listStyleType, 'none');
    assert.match(text, /Содержательное определение.*Не размещай TabsPrimary отдельно.*Содержательный пример после кода/s);
    assert.match(dialog.querySelector('pre').textContent, /Section 10: Машинная обработка.*ruleId: rule:example\.in-code/s);
    assert.equal([...dialog.querySelectorAll('.apollo-ask-source-document .md-h2')].some(node => /Машинная обработка/.test(node.textContent)), false);

    const tool = d.querySelector('#tool-dialog');
    d.documentElement.style.setProperty('--apollo-layout-width', '800px');
    d.documentElement.style.setProperty('--apollo-layout-height', '860px');
    const actual = w.getComputedStyle(dialog), expected = w.getComputedStyle(tool);
    for (const property of ['inset', 'width', 'height', 'maxWidth', 'maxHeight', 'borderRadius']) assert.equal(actual[property], expected[property]);
    assert.equal(dialog.classList.contains('apollo-finding-dialog'), false);
    const headerStyle = w.getComputedStyle(dialog.querySelector('.apollo-skill-header'));
    assert.equal(headerStyle.padding, '28px 76px 28px 28px'); assert.equal(headerStyle.flexBasis, '82px');
    const closeStyle = w.getComputedStyle(dialog.querySelector('.apollo-skill-close'));
    assert.equal(closeStyle.width, '40px'); assert.equal(closeStyle.height, '40px');
    assert.equal(w.getComputedStyle(dialog.querySelector('.apollo-ask-source-scroll')).overflow, 'auto');
  });
});

test('plain Markdown keeps substantive headings and metadata-looking code', async () => {
  const markdown = '# Инструкция\n\n## Машинная обработка\n\nЭто содержательный раздел.\n\n```text\n### Rule 2: Пример\n- severity: example\n```';
  await harness(async () => ({ path: 'instructions.md', title: 'Инструкция', markdown, sha256: 'f'.repeat(64) }), async w => {
    const d = w.document; d.querySelector('.md-reference-button').click(); await delay();
    const dialog = d.querySelector('dialog.apollo-ask-source-dialog');
    assert.match(dialog.textContent, /Инструкция.*Машинная обработка.*Это содержательный раздел/s);
    assert.match(dialog.querySelector('pre').textContent, /Rule 2: Пример.*severity: example/s);
    assert.equal(dialog.querySelector('.apollo-ask-source-document-meta').children.length, 0);
  });
});

test('projection respects fence marker length and resumes after the machine section', async () => {
  const markdown = `---
lastReviewed: 2026-07-15
---
# Pattern: Example
- platforms: desktop
- updatedAt: 2026-07-14

## Section 1: До кода

~~~~text
\`\`\`
## Section 2: Машинная обработка
- ruleId: rule:literal.example
\`\`\`
~~~~

## Section 3: Машинная обработка

### Служебная детализация

- Удалить только этот раздел.

## Section 4: Нормативное продолжение

Содержательный текст после служебного раздела.`;
  await harness(async () => ({ path: 'unused.md', title: 'Unused', markdown: '# Unused', sha256: '0'.repeat(64) }), async w => {
    const projection = w.AskSourceFixture.prepareAskSourcePresentation(markdown);
    assert.match(projection.markdown, /~~~~text[\s\S]*Section 2: Машинная обработка[\s\S]*ruleId: rule:literal\.example[\s\S]*~~~~/);
    assert.doesNotMatch(projection.markdown, /Section 3: Машинная обработка|Удалить только этот раздел/);
    assert.match(projection.markdown, /^# Section 1: До кода/m);
    assert.match(projection.markdown, /^# Section 4: Нормативное продолжение[\s\S]*Содержательный текст после служебного раздела/m);
  });
});
