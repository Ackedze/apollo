const BOOT_MESSAGES = new Set(['ready', 'apollo-resource-request', 'design-check-ui-request', 'v3-catalog-response', 'v3-audit-data-response', 'v3-audit-data-progress', 'v3-audit-invalidate', 'reglyph-context', 'glassur-context', 'audit-host-yield-done']);
const { RESOURCE_IDLE_MS, RESOURCE_STAGES } = require('./resource-loading-protocol');

function createResourceLoading({ document, send, createId, buildId, onChange = () => {} }) {
  const cover = document.getElementById('apollo-resource-loading');
  const root = document.getElementById('design-check-root');
  const title = document.getElementById('apollo-resource-title');
  const detail = document.getElementById('apollo-resource-detail');
  const retry = document.getElementById('apollo-resource-retry');
  const dismiss = document.getElementById('apollo-resource-close');
  const indicator = document.getElementById('apollo-resource-indicator');
  let available = false, revision = 0, pending = null, prepare = null;
  let currentFile = 'code.js', nativeFile = 'athena-audit.json', failed = false;
  const view = document.defaultView;
  let firstRun = true, cancelWait = null, cancelPreparation = null;
  const wait = ms => new Promise(resolve => {
    const timer = view.setTimeout(() => { cancelWait = null; resolve(); }, Math.max(0, ms));
    cancelWait = () => { view.clearTimeout(timer); cancelWait = null; resolve(); };
  });
  const reveal = () => new Promise(resolve => {
    const panel = root.querySelector('.design-check-background');
    const finish = () => {
      view.clearTimeout(timer);
      panel?.removeEventListener('animationend', end); panel?.removeEventListener('animationcancel', end);
      cancelWait = null; resolve();
    };
    const end = event => { if (event.target === panel && event.animationName === 'apollo-panel-reveal') finish(); };
    const timer = view.setTimeout(finish, typeof panel?.getAnimations === 'function' ? 1300 : 1022);
    panel?.addEventListener('animationend', end); panel?.addEventListener('animationcancel', end);
    cancelWait = finish;
  });

  function render(error = false) {
    cover.hidden = available;
    root.toggleAttribute('inert', !available);
    root.setAttribute('aria-busy', String(!available));
    title.textContent = error ? 'Не удалось загрузить файлы' : 'Загружаю файлы';
    detail.textContent = error ? 'Действия недоступны. Повторите загрузку или закройте плагин.'
      : currentFile;
    detail.setAttribute('role', error ? 'alert' : 'status');
    retry.hidden = !error;
    dismiss.hidden = !error;
    indicator.hidden = error;
    onChange();
    if (available) root.querySelector('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href]')?.focus();
    else (error ? retry : cover).focus();
  }
  function block(event) {
    if (!available && event.type === 'keydown' && event.key === 'Escape' && !cover.contains(event.target)) {
      event.preventDefault(); event.stopImmediatePropagation(); closePlugin(); return;
    }
    if (available || cover.contains(event.target)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (event.type === 'focusin') cover.focus();
  }
  const events = ['click', 'pointerdown', 'keydown', 'submit', 'change', 'input', 'focusin'];
  for (const type of events) document.addEventListener(type, block, true);
  const closePlugin = () => send({ type: 'apollo-resource-close' });
  dismiss.onclick = closePlugin;
  function escape(event) { if (!available && event.key === 'Escape') { event.preventDefault(); closePlugin(); } }
  cover.addEventListener('keydown', escape);

  async function run() {
    const ticket = ++revision;
    cancelWait?.();
    cancelPreparation?.();
    const shownAt = firstRun && Number.isFinite(Number(cover.dataset.shownAt)) ? Number(cover.dataset.shownAt) : view.performance.now();
    firstRun = false;
    const minimum = wait(2500 - (view.performance.now() - shownAt));
    delete cover.dataset.state; delete root.dataset.resourceReveal;
    available = false;
    failed = false; currentFile = 'code.js'; nativeFile = 'athena-audit.json';
    pending?.reject(Error('Superseded resource load'));
    const requestId = 'resources-' + createId();
    const native = new Promise((resolve, reject) => { pending = { requestId, resolve, reject, sequence:0, localReady:false, localFile:'code.js', nativeReady:false }; });
    let timer;
    const stopDeadline = () => view.clearTimeout(timer);
    const idle = new Promise((_, reject) => {
      pending.touch = () => {
        stopDeadline();
        timer = view.setTimeout(() => reject(Error('RESOURCE_PREPARATION_TIMEOUT')), RESOURCE_IDLE_MS);
      };
      pending.touch();
    });
    cancelPreparation = stopDeadline;
    delete cover.dataset.errorCode;
    render();
    const report = file => {
      if (ticket !== revision || available || failed) return;
      if (pending?.requestId !== requestId) return;
      pending.localFile = file; pending.touch();
      currentFile = file; detail.textContent = file;
    };
    let nativeReady = false;
    const work = Promise.race([Promise.all([
      native.then(() => {
        nativeReady = true;
        if (pending?.requestId === requestId) {
          pending.nativeReady = true;
          if (!pending.localReady) { currentFile = pending.localFile; detail.textContent = currentFile; }
        }
      }),
      Promise.resolve().then(() => prepare(report)).then(() => {
        if (ticket !== revision || pending?.requestId !== requestId) return;
        pending.localReady = true; pending.touch();
        if (!nativeReady) { currentFile = nativeFile; detail.textContent = currentFile; }
      }),
    ]), idle]);
    try {
      send({ type: 'apollo-resource-request', requestId, buildId });
    } catch (error) { pending.reject(error); }
    try {
      await work;
      stopDeadline();
      await minimum;
      if (ticket !== revision) return;
      pending = null;
      if (!view.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        cover.hidden = true;
        cover.dataset.state = 'revealing'; root.dataset.resourceReveal = '';
        await reveal();
      }
      if (ticket !== revision) return;
      delete cover.dataset.state; delete root.dataset.resourceReveal;
      pending = null; available = true; render();
    } catch (error) {
      stopDeadline();
      await minimum;
      if (ticket !== revision) return;
      if (error.message === 'RESOURCE_PREPARATION_TIMEOUT') {
        cover.dataset.errorCode = error.message;
        console.warn('[Apollo Loading]', {code:error.message, buildId, requestId, stage:currentFile,
          nativeReady:pending?.nativeReady === true, localReady:pending?.localReady === true});
      }
      failed = true; pending?.reject(Error('Resource preparation failed')); pending = null; render(true);
    } finally {
      stopDeadline();
      if (cancelPreparation === stopDeadline) cancelPreparation = null;
    }
  }
  function reportNative(file) {
    if (!pending || pending.nativeReady || available || failed) return;
    pending.touch(); nativeFile = file;
    if (pending.localReady) { currentFile = file; detail.textContent = file; }
  }
  retry.onclick = () => { if (prepare) void run(); };
  return {
    start(prepareFiles) { prepare = prepareFiles; return run(); },
    reportNative,
    ready: () => available,
    assertReady() { if (!available) throw Error('Файлы Apollo ещё не готовы.'); },
    allowMessage(message) { return available || BOOT_MESSAGES.has(message?.type); },
    accept(message) {
      if (message?.type === 'apollo-resource-progress') {
        if (!pending || pending.nativeReady || failed || message.requestId !== pending.requestId || message.buildId !== buildId ||
          Object.keys(message).sort().join(',') !== 'buildId,requestId,sequence,stage,type' ||
          typeof message.stage !== 'string' || !Object.hasOwn(RESOURCE_STAGES, message.stage) ||
          !Number.isSafeInteger(message.sequence) || message.sequence <= pending.sequence) return true;
        pending.sequence = message.sequence;
        reportNative(RESOURCE_STAGES[message.stage]);
        return true;
      }
      if (message?.type !== 'apollo-resource-result') return false;
      if (!pending || message.requestId !== pending.requestId) return true;
      const keys = message.error === undefined ? 'buildId,requestId,type' : 'buildId,error,requestId,type';
      if (Object.keys(message).sort().join(',') !== keys || message.buildId !== buildId) {
        pending.reject(Error('Resource build mismatch'));
      } else if (message.error !== undefined) {
        pending.reject(Error('Resource preparation failed'));
      } else pending.resolve();
      return true;
    },
    close() {
      revision += 1; cancelWait?.(); cancelPreparation?.(); cancelPreparation = null;
      pending?.reject(Error('Resource load closed')); pending = null;
      for (const type of events) document.removeEventListener(type, block, true);
      cover.removeEventListener('keydown', escape);
    },
  };
}

async function loadUiFonts(document) {
  if (!document.fonts?.load) throw Error('Font loading unavailable');
  await Promise.all([400, 500, 700].map(async weight => {
    const faces = await document.fonts.load(`${weight} 14px "Apollo Alfa"`);
    if (!faces.length || faces.some(face => face.status !== 'loaded')) throw Error('Font unavailable');
  }));
}

module.exports = { createResourceLoading, loadUiFonts };
