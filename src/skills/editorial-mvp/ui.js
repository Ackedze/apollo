const closeIcon = require('../layer-names/assets').close;
const { createEditorialMvpTracking } = require('./statistics');
const { restoreOcr } = require('./ocr');

async function unpackEditorialMvp(asset) {
  const { alphabet, bytes } = asset.dataset;
  const size = Number(bytes);
  const encoded = asset.textContent;
  if (!Number.isSafeInteger(size) || size <= 0 || alphabet.length !== 85 || encoded.length !== Math.ceil(size / 4) * 5) {
    throw Error('Invalid Editorial MVP archive');
  }
  const digits = new Int16Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i++) digits[alphabet.charCodeAt(i)] = i;
  const compressed = new Uint8Array(size);
  for (let offset = 0, out = 0; offset < encoded.length; offset += 5, out += 4) {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const digit = digits[encoded.charCodeAt(offset + i)];
      if (!(digit >= 0)) throw Error('Invalid Editorial MVP archive digit');
      value = value * 85 + digit;
    }
    compressed[out] = value >>> 24;
    compressed[out + 1] = value >>> 16;
    compressed[out + 2] = value >>> 8;
    compressed[out + 3] = value;
  }
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

function createEditorialMvpUi(send, createId, isReady = () => true, telemetry = null, readPlatform = () => null, endpoint, hashText) {
  let active = null;
  let html;
  let ocr, loading;

  function prepare() {
    if (!html) html = unpackEditorialMvp(document.getElementById('apollo-editorial-mvp-asset')).catch(error => { html = null; throw error; });
    return html;
  }

  function prepareOcr() {
    if (ocr) return ocr;
    const controller = new AbortController();
    loading = controller;
    const timer = setTimeout(() => controller.abort(),5000);
    ocr = prepare().then(source => restoreOcr(source,endpoint,controller.signal,hashText))
      .catch(error => {
        controller.abort();
        if (loading === controller) ocr = null;
        throw error;
      }).finally(() => {
        clearTimeout(timer);
        if (loading === controller) loading = null;
      });
    return ocr;
  }

  function cancelOcr() {
    if (!loading) return;
    loading.abort();
    loading = null;
    ocr = null;
  }
  window.addEventListener('pagehide',cancelOcr);

  function close() {
    const entry = active;
    if (!entry) return;
    active = null;
    if (entry.skill === 'ux-writer') cancelOcr();
    entry.statistics.close();
    if (entry.ready) send({ type: 'editorial-mvp-close', session: entry.session });
    entry.dialog.close();
    entry.dialog.remove();
    entry.opener.focus();
  }

  window.addEventListener('message', event => {
    const entry = active;
    if (!entry?.prepared || event.source !== entry.frame.contentWindow || !event.data) return;
    if (event.data.apolloEditorialReady === true && !entry.ready) {
      entry.ready = true;
      entry.header.hidden = true;
      entry.status.hidden = true;
      entry.frame.hidden = false;
      entry.frame.contentWindow.postMessage({ apolloEditorialSkill: entry.skill }, '*');
      send({ type: 'editorial-mvp-open', session: entry.session });
    } else if (entry.ready && event.data.apolloEditorialClose === true) close();
    else if (entry.ready && Object.keys(event.data).length === 1 && event.data.apolloEditorialStatistics) {
      entry.statistics.accept(event.data.apolloEditorialStatistics);
    } else if (entry.ready && typeof event.data.pluginMessage?.type === 'string') {
      send({ type: 'editorial-mvp-request', session: entry.session, message: event.data.pluginMessage });
    }
  });

  return {
    prepare,
    prepareOcr,
    async open(skill, opener) {
      if (!isReady()) return;
      if (active) return;
      const dialog = document.createElement('dialog');
      dialog.className = 'apollo-skill-dialog apollo-new';
      dialog.setAttribute('aria-label', 'Проверка макетов');
      const header = document.createElement('header');
      header.className = 'apollo-skill-header';
      Object.assign(header.style, { flex: '0 0 36px', padding: '0' });
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'apollo-skill-close';
      dismiss.setAttribute('aria-label', 'Вернуться в Apollo');
      Object.assign(dismiss.style, { top: '2px', right: '6px', width: '32px', height: '32px', padding: '8px' });
      const icon = document.createElement('img');
      icon.src = closeIcon;
      icon.alt = '';
      dismiss.append(icon);
      dismiss.addEventListener('click', close);
      header.append(dismiss);
      const status = document.createElement('p');
      status.setAttribute('role', 'status');
      status.textContent = 'Загрузка файлов инструмента…';
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts allow-downloads');
      frame.title = 'Проверка макетов';
      frame.hidden = true;
      Object.assign(frame.style, { flex: '1 1 0', width: '100%', minHeight: '0', border: '0' });
      const entry = { skill, session: createId(), opener, dialog, header, frame, status, ready: false };
      entry.statistics = createEditorialMvpTracking(skill, telemetry, readPlatform);
      active = entry;
      dialog.addEventListener('cancel', event => {
        event.preventDefault();
        if (entry.ready && !frame.hidden) frame.contentWindow.postMessage({ apolloEditorialDismiss: true }, '*');
        else close();
      });
      dialog.append(header, status, frame);
      document.body.append(dialog);
      dialog.showModal();
      dismiss.focus();
      try {
        const prepared = await (skill === 'ux-writer' ? prepareOcr() : prepare());
        if (active !== entry) return;
        entry.prepared = true;
        frame.srcdoc = prepared;
      } catch (error) {
        if (active !== entry) return;
        status.textContent = skill !== 'ux-writer' ? 'Не удалось открыть проверку макетов. Закройте окно и попробуйте снова.'
          : error.message === 'OCR_UPDATE' ? 'Обновите Apollo Proxy и заново откройте UX Writer. Нужны файлы распознавания текста.'
          : 'Не удалось загрузить файлы распознавания текста. Проверьте подключение к Apollo Proxy и заново откройте UX Writer.';
      }
    },
    accept(data) {
      if (data?.type !== 'editorial-mvp-event' && data?.type !== 'editorial-mvp-unavailable') return false;
      if (!active?.ready || data.session !== active.session) return true;
      if (data.type === 'editorial-mvp-event') active.frame.contentWindow.postMessage({ pluginMessage: data.message }, '*');
      else {
        active.statistics.close();
        active.frame.hidden = true;
        active.header.hidden = false;
        active.status.hidden = false;
        active.status.textContent = 'Проверка макетов недоступна. Закройте окно и попробуйте снова.';
      }
      return true;
    },
  };
}

module.exports = { createEditorialMvpUi, unpackEditorialMvp };
