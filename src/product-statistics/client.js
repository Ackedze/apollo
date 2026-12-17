'use strict';
const p = require('./protocol');
const { deliverAlfaHub } = require('./alfa-hub');
const { ENDPOINT, validConnection } = require('./native');
const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : r & 3 | 8).toString(16); });
function createProductStatisticsClient({ send, request = fetch, now = Date.now, pluginVersion = null, readProxyVersion = () => null, onChange = () => {}, timeoutMs = 10000, retryMs = 30000 }) {
  const pending = new Map(), unsaved = new Map(), active = new Map(), listeners = new Set();
  let seq = 0, flushing = false, timer = null, closed = false, connection = null;
  let diagnostics = { connected: false, queued: 0, unsaved: 0, unreadable: 0, error: null, lastSentAt: null };
  function notify(update) { diagnostics = Object.assign({}, diagnostics, update, { unsaved: unsaved.size }); try { onChange(diagnostics); } catch (_) {} for (const fn of listeners) { try { fn(); } catch (_) {} } }
  function rpc(operation, extra = {}) {
    return new Promise((resolve,reject) => {
      const requestId = 'product-stats:' + (++seq), work = { operation, resolve, reject };
      work.timer = setTimeout(() => { pending.delete(requestId); reject(Error('STATISTICS_STORAGE_TIMEOUT')); }, timeoutMs);
      pending.set(requestId, work);
      try { send(Object.assign({ type: 'product-statistics-request', requestId, operation }, extra)); }
      catch (error) { pending.delete(requestId); clearTimeout(work.timer); reject(error); }
    });
  }
  function retry() { if (!closed && !timer) { timer = setTimeout(() => { timer = null; void flush(); }, retryMs); timer.unref?.(); } }
  function enqueue(event) {
    if (!p.valid(event)) { notify({ error: 'STATISTICS_EVENT_INVALID' }); return; }
    if (unsaved.size >= 1024) { notify({ error: 'STATISTICS_MEMORY_FULL' }); return; }
    unsaved.set(event.payload.event_id, event); void flush();
  }
  async function deliver(event, hash) {
    const abort = new AbortController(); let deadline;
    try {
      await Promise.race([(async () => {
        const reply = await request(connection.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + connection.token }, body: p.canonical(event), signal: abort.signal });
        const receipt = await reply.json();
        if (!reply.ok) throw Error(reply.status === 429 ? 'STATISTICS_QUOTA' : reply.status === 400 ? 'STATISTICS_EVENT_INVALID' : reply.status === 401 ? 'STATISTICS_TOKEN_REJECTED' : reply.status === 409 ? 'STATISTICS_EVENT_CONFLICT' : 'STATISTICS_DELIVERY_RETRY');
        if (receipt.accepted !== true || receipt.state !== 'database-saved' || receipt.event_id !== event.payload.event_id || receipt.event_hash !== hash) throw Error('STATISTICS_RECEIPT_INVALID');
      })(), new Promise((_,reject) => { deadline = setTimeout(() => { abort.abort(); reject(Error('STATISTICS_HTTP_TIMEOUT')); }, timeoutMs); })]);
    } finally { clearTimeout(deadline); }
  }
  async function flush() {
    if (closed || flushing) return;
    flushing = true; let remaining = false, error = null;
    async function drain() {
      const rows = await rpc('pending');
      if (!rows || !Array.isArray(rows.events) || !rows.events.every(p.valid) || !Array.isArray(rows.hashes) || rows.hashes.length !== rows.events.length) throw Error('STATISTICS_STORAGE_REPLY_INVALID');
      connection = validConnection(rows.connection) ? rows.connection : null;
      notify({ connected: !!connection, queued: rows.count, unreadable: rows.unreadable });
      if (!connection) { remaining ||= rows.count > 0; return; }
      for (let i = 0; i < rows.events.length && !closed; i++) {
        try { await deliver(rows.events[i], rows.hashes[i]); await rpc('ack', { event: rows.events[i] }); notify({ queued: Math.max(0, diagnostics.queued - 1), lastSentAt: new Date(now()).toISOString() }); }
        catch (e) { remaining = true; error = e.message; if (!['STATISTICS_RECEIPT_INVALID','STATISTICS_EVENT_CONFLICT','STATISTICS_EVENT_INVALID'].includes(error)) break; }
      }
    }
    try {
      await drain(); let saved = false;
      for (const [id,event] of unsaved) {
        try { await rpc('put', { event }); unsaved.delete(id); saved = true; }
        catch (e) { remaining = true; error = e.message; break; }
      }
      if (saved) await drain();
    } catch (e) { remaining = true; error = e.message; }
    finally { flushing = false; notify({ error }); if (remaining || unsaved.size) retry(); }
  }
  function begin(featureId, operation, { parentId = null, platform = null, isTest = false, skillVersion = null, dataVersion = null, ask = null } = {}) {
    const id = uuid(), start = now(), startedAt = new Date(start).toISOString(); let finished = false;
    let reaction = null;
    let askDetails = featureId === 'ask' && ask ? { schema_version: 1, kind: 'question', question: ask.question, answer_id: null, outcome: null, unanswered: [], sources: [], sources_complete: true } : null;
    // Capture native context at the start; selection/page changes later must not rewrite the event.
    const context = rpc('context').catch(() => ({ figma_file_key: null, figma_file_name: null, page_id: null, user_id: null, user_name: null }));
    function event(type,status,metrics,findings = [],batchIndex = null, askValue = askDetails) {
      return context.then(c => Object.assign({}, c, { payload: Object.assign({ schema_version: 1, event_id: uuid(), operation_id: id, parent_operation_id: parentId,
        feature: p.FEATURES[featureId], feature_id: featureId, skill_version: skillVersion, plugin_version: pluginVersion, proxy_version: null, data_version: dataVersion,
        event_type: type, source: 'plugin', operation, status, started_at: startedAt, occurred_at: new Date(now()).toISOString(), duration_ms: type === 'operation.started' || type.startsWith('ask.') ? null : Math.max(0,now()-start),
        platform, is_test: isTest, metrics, batch_index: batchIndex, findings }, askValue ? { ask: askValue } : {}) }));
    }
    void event('operation.started','running',{}).then(enqueue);
    const activity = {
      id,
      async headers() {
        const c = await context;
        if (!connection) { try { const rows = await rpc('pending'); connection = validConnection(rows.connection) ? rows.connection : null; } catch (_) {} }
        if (!connection) return {};
        return { 'x-apollo-operation-id': id, 'x-apollo-statistics-token': connection.token,
          'x-apollo-statistics-context': encodeURIComponent(JSON.stringify({ context: c, feature_id: featureId, operation, started_at: startedAt, platform, is_test: isTest, plugin_version: pluginVersion })) };
      },
      agent() {},
      feedback(value) {
        if (!finished || askDetails?.answer_id !== id || reaction || !['up','down'].includes(value)) return false;
        reaction = value;
        void event('ask.feedback','completed',{},[],null,{ schema_version:1, kind:'feedback', answer_id:id, reaction:value }).then(enqueue);
        return true;
      },
      action(kind, url = null) {
        if (!finished || askDetails?.answer_id !== id || !['copy','source','help'].includes(kind)) return false;
        if (kind !== 'copy' && askDetails.sources_complete && !askDetails.sources.some(source => source.url === url && source.kind === kind)) return false;
        void event('ask.action','completed',{},[],null,{ schema_version:1, kind:'action', answer_id:id, action:kind, url:kind === 'copy' ? null : url }).then(enqueue);
        return true;
      },
      finish(status = 'completed', metrics = {}, findings = [], completedVersion = null, askResult = null) {
        if (finished) return; finished = true; active.delete(id);
        let answerParts = null;
        if (askDetails) askDetails = Object.assign({}, askDetails, { outcome: status === 'cancelled' ? 'cancelled' : status === 'interrupted' ? 'interrupted' : 'unknown' }, askResult || {});
        if (askDetails && Object.prototype.hasOwnProperty.call(askDetails, 'answer_text')) {
          if (['completed','partial'].includes(status) && askDetails.answer_id === id) {
            answerParts = p.splitAnswer(askDetails.answer_text);
            askDetails.answer_parts = answerParts ? answerParts.length : 0;
          }
          delete askDetails.answer_text;
        }
        skillVersion = completedVersion || skillVersion;
        const proxyVersion = readProxyVersion();
        const batches = []; let batch = [];
        for (const finding of findings) { if(batch.length && (batch.length===100 || p.byteSize(batch)+p.byteSize(finding)>110000)){batches.push(batch);batch=[];} batch.push(finding); }
        if (batch.length) batches.push(batch);
        const finalMetrics = Object.assign({}, metrics, { findings_total: findings.length, detail_batches: batches.length });
        void event('operation.finished',status,finalMetrics).then(result => {
          // Admit the terminal first; a large body must not consume its remaining queue slot.
          if (answerParts && unsaved.size + answerParts.length + 1 > 1024) {
            answerParts = null; result.payload.ask.answer_parts = 0;
            notify({ error: 'STATISTICS_MEMORY_FULL' });
          }
          enqueue(result);
          if (answerParts) answerParts.forEach((text,index) => {
            enqueue(Object.assign({}, result, { payload: Object.assign({}, result.payload, {
              event_id: uuid(), event_type: 'ask.answer', status: 'completed', duration_ms: null, metrics: {}, batch_index: null, findings: [],
              ask: { schema_version:1, kind:'answer', answer_id:id, part_index:index, part_count:answerParts.length, text }
            }) }));
          });
          const textCheck = featureId === 'ux-writer-v2' && ['check','recheck'].includes(operation);
          const editorialCreation = ['task-passport','text-reviewer'].includes(featureId) && operation === 'create';
          const sendToAlfaHub = textCheck && ['completed','partial'].includes(status)
            || editorialCreation && status === 'completed';
          if (isTest || !sendToAlfaHub) return;
          const hubEvent = Object.assign({}, result, { payload: Object.assign({}, result.payload, { proxy_version: proxyVersion }) });
          void rpc('alfa-keys').then(keys => deliverAlfaHub(hubEvent, keys, request, timeoutMs))
            .then(alfaHub => notify({ alfaHub }), () => notify({ alfaHub: { error: 'storage' } }));
        });
        batches.forEach((rows,index) => { void event('findings.batch',status,{},rows,index).then(enqueue); });
      }
    };
    active.set(id,activity); return activity;
  }
  return {
    readAlfaKeys: () => rpc('alfa-keys'), saveAlfaKeys: keys => rpc('save-alfa-keys', {keys}),
    begin, flush, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }, getState: () => diagnostics,
    async request(activity,url,options = {}) { let timer;const extra=activity?await Promise.race([activity.headers().catch(()=>({})),new Promise(resolve=>{timer=setTimeout(()=>resolve({}),150);})]).finally(()=>clearTimeout(timer)):{};const headers=Object.assign({},options.headers,extra);return request(url,Object.assign({},options,{headers})); },
    accept(m) {
      if (!m || m.type !== 'product-statistics-response') return false;
      const work = pending.get(m.requestId); if (!work) return true;
      pending.delete(m.requestId); clearTimeout(work.timer);
      if (m.operation !== work.operation || m.error) work.reject(Error(m.error || 'STATISTICS_STORAGE_REPLY_INVALID')); else work.resolve(m.result);
      return true;
    },
    diagnostics: () => Object.assign({}, diagnostics),
    close() { closed = true; clearTimeout(timer); for (const activity of active.values()) activity.finish('interrupted'); for (const work of pending.values()) { clearTimeout(work.timer); work.reject(Error('STATISTICS_CLOSED')); } pending.clear(); }
  };
}
module.exports = { createProductStatisticsClient, uuid, ENDPOINT };
