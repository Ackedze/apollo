const SESSION = /^[a-z\d-]{1,100}$/i;

function createEditorialMvpNative(api, post, startOriginal) {
  let active = null;
  let pending = 0;
  let hostWidth = 800;
  function close() {
    if (!active) return;
    for (const listener of active.listeners) api.off('selectionchange', listener);
    active = null;
  }

  function open(session) {
    if (active || pending) {
      post({ type: 'editorial-mvp-unavailable', session });
      return;
    }
    const entry = { session, listeners: [] };
    active = entry;
    const ui = {
      postMessage: message => {
        if (active === entry) post({ type: 'editorial-mvp-event', session, message });
      },
      getPosition: () => api.ui.getPosition(),
      get hostWidth() { return hostWidth; },
      // Apollo owns the window, so resize requests from the embedded editor stay local to it.
      resize() {},
    };
    const originalApi = {
      ui,
      get currentPage() { return api.currentPage; },
      get root() { return api.root; },
      get viewport() { return api.viewport; },
      get mixed() { return api.mixed; },
      get editorType() { return api.editorType; },
      // Apollo already hosts the editorial UI and owns the Figma window size.
      showUI() {},
      on(event, listener) {
        if (event !== 'selectionchange') throw Error('Unexpected Editorial MVP event');
        entry.listeners.push(listener);
        api.on(event, listener);
      },
    };
    for (const method of ['base64Encode', 'commitUndo', 'createFrame', 'createText', 'getNodeByIdAsync', 'loadFontAsync', 'setCurrentPageAsync']) {
      originalApi[method] = (...args) => api[method](...args);
    }
    try {
      startOriginal(originalApi, '');
      entry.receive = ui.onmessage;
    } catch (_) {
      close();
      post({ type: 'editorial-mvp-unavailable', session });
    }
  }

  return {
    close,
    setHostWidth(width) { hostWidth = width; },
    accept(data) {
      if (!['editorial-mvp-open', 'editorial-mvp-close', 'editorial-mvp-request'].includes(data?.type)) return false;
      const { session, message } = data;
      if (typeof session !== 'string' || !SESSION.test(session)) return true;
      if (Object.keys(data).length !== (data.type === 'editorial-mvp-request' ? 3 : 2)) return true;
      if (data.type === 'editorial-mvp-open') open(session);
      else if (active?.session === session) {
        if (data.type === 'editorial-mvp-close') close();
      else if (message && typeof message.type === 'string' && message.type !== 'resize-window' && typeof active.receive === 'function') {
          pending++;
          return Promise.resolve(active.receive(message)).finally(() => { pending--; });
        }
      }
      return true;
    },
  };
}

module.exports = { createEditorialMvpNative };
