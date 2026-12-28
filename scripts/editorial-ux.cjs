// Compiled into the pinned editorial adapter. Never send Figma nodes to the UI.
async function resolveUxComponents(groups, progress) {
  const entries = groups.entries();
  let done = 0, last = Date.now();
  progress(0, groups.size);
  async function read() {
    for (const [node, texts] of entries) {
      const name = await componentName(node);
      if (name != null) for (const text of texts) text.component = name;
      if (++done === groups.size || Date.now() - last >= 100) {
        progress(done, groups.size);
        last = Date.now();
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, groups.size) }, read));
}

function adaptUxMain(main, replaceOnce) {
  // Only collect-ux-texts opts in. Passport, Reviewer and fix readers keep their original path.
  const patch = (before, after) => { main = replaceOnce(main, before, after); };
  patch('async function collectUxScreen(port, screenId) {',
    resolveUxComponents.toString() + '\n  async function collectUxScreen(port, screenId, progress) {');
  patch('nextInst = { instance: child.name, component: await componentName(child) };',
    'nextInst = { instance: child.name, node: child, component: progress ? null : await componentName(child) };');
  patch('candidates.push({\n              order,\n              box: visibleArea,',
    'candidates.push({ inst, order, box: visibleArea,');
  patch('await walk(screen, 1, null, screenClip);',
    'await walk(screen, 1, null, screenClip);\n    const groups = new Map();');
  patch('else texts.push(c.text);\n    }\n    texts.sort(', `else {
        texts.push(c.text);
        if (progress && !tooMany && c.inst) {
          if (!groups.has(c.inst.node)) groups.set(c.inst.node, []);
          groups.get(c.inst.node).push(c.text);
        }
      }
    }
    if (groups.size) await resolveUxComponents(groups, progress);
    texts.sort(`);
  patch('const s = await collectUxScreen(port, id);', `const screen = screens.length + missing.length + 1;
      const progress = (done, total) => send({ type: "ux-collect-progress", screen, done, total });
      if (screen > 1) progress(0, 0);
      const s = await collectUxScreen(port, id, progress);`);
  return main;
}

// Use the same progress components as the next step. Tick only the clock,
// without rerendering the dialog or announcing every second to screen readers.
function createUxProgress() {
  let timer, start, screen, done, total;
  function elapsed() {
    const seconds = Math.floor((Date.now() - start) / 1000);
    return seconds ? ' · ' + seconds + ' с' : '';
  }
  function title() {
    return state.ux.selected.length > 1
      ? 'Собираю тексты · экран ' + screen + ' из ' + state.ux.selected.length
      : 'Собираю тексты экрана';
  }
  function detail() {
    return total ? 'Уточняю названия компонентов в Figma · ' + done + ' из ' + total : 'Читаю слои в Figma';
  }
  function block() {
    return h('div', { class: 'ux-progress', id: 'ux-collection' },
      h('p', { class: 'headline', role: 'status' }, title()),
      total ? h('progress', { max: String(total), value: String(done), 'aria-label': 'Компоненты' }) : null,
      h('p', { class: 'muted' }, h('span', { id: 'ux-detail' }, detail()),
        h('span', { id: 'ux-clock', 'aria-hidden': 'true' }, elapsed())));
  }
  return {
    block,
    collecting(active) {
      clearInterval(timer);
      if (!active) return;
      start = Date.now();
      screen = 1;
      done = total = 0;
      timer = setInterval(() => {
        const clock = document.getElementById('ux-clock');
        if (clock) clock.textContent = elapsed();
      }, 1000);
    },
    progress(message) {
      if (state.ux.busy !== 'collect') return;
      const sameStage = message.screen === screen && message.total === total;
      ({ screen, done, total } = message);
      const current = document.getElementById('ux-collection');
      if (!current) return;
      if (!sameStage) return current.replaceWith(block());
      if (!total) return;
      current.querySelector('progress').value = done;
      current.querySelector('#ux-detail').textContent = detail();
    },
  };
}

function adaptUxHtml(html, replaceOnce) {
  const patch = (before, after) => { html = replaceOnce(html, before, after); };
  const workerEntry = 'g.onmessage = async (e) => g.postMessage(await handle(e.data));';
  if (html.indexOf(workerEntry) < 0 || html.indexOf(workerEntry) !== html.lastIndexOf(workerEntry)) {
    throw Error('Editorial OCR worker entry changed');
  }
  // Start the worker's existing lazy promise. A fast click awaits that same
  // promise. No sample recognition, second engine, or inline work on open.
  patch('var ocr = localOcr;', `var ocr = localOcr;
  function prepareUxOcr() {
    if (worker || workerBroken || typeof Worker === 'undefined') return;
    const src = engineSource();
    if (src) worker = startWorker(src.replace('${workerEntry}', 'getEngine().catch(() => { engine = null; }); $&'));
  }
  const uxProgress = (${createUxProgress.toString()})();`);
  patch('    "ux-texts",', '    "ux-collect-progress",\n    "ux-texts",');
  patch('case "ux-texts": {', 'case "ux-collect-progress": return uxProgress.progress(message);\n      case "ux-texts": {');
  patch('return h("p", { class: "status-warn", role: "status" }, "Собираю тексты экранов");',
    'return uxProgress.block();');
  patch('h("p", { class: "muted" }, "Проверка одного экрана может занять пару минут")',
    `ux.busy === "image" ? h("p", { class: "muted", id: "ux-image-step" }, "Готовлю снимок экрана")
        : h("p", { class: "muted" }, "Проверка одного экрана может занять пару минут")`);
  patch('void ocr(sc.width, png, query).then((r) => {',
    `const stage = document.getElementById('ux-image-step');
    if (stage) stage.textContent = 'Проверяю, какие тексты видны на снимке';
    void ocr(sc.width, png, query).then((r) => {`);
  return html;
}

module.exports = { adaptUxMain, adaptUxHtml };
