'use strict';
const p = require('./protocol');
const ALFA_KEYS = 'apollo.alfa-hub.keys';
const PREFIX = 'apollo.product-statistics.v1:';
const CONNECTION = require('./public-connection.json');
const ENDPOINT = 'https://dwjnndpxzqizrcwpasrs.supabase.co/functions/v1/apollo-telemetry';
function validConnection(v) { return v && v.endpoint === ENDPOINT && /^apd_[A-Za-z0-9_-]{43}$/.test(v.token); }
function createProductStatisticsBridge({ api, storage, post, hash, maxBytes = 4 * 1024 * 1024, maxRecords = 1024 }) {
  let serial = Promise.resolve();
  const read = async () => {
    const events = []; let bytes = 0, unreadable = 0;
    const keys = (await storage.keysAsync()).filter(k => k.startsWith(PREFIX));
    for (const key of keys) {
      try {
        const event = await storage.getAsync(key);
        if (!p.valid(event) || key !== PREFIX + event.payload.event_id) throw Error();
        events.push(event); bytes += p.byteSize(event);
      } catch (_) { unreadable++; }
    }
    return { events, bytes, unreadable, count: keys.length };
  };
  const context = () => {
    const value = { figma_file_key: null, figma_file_name: null, page_id: null, user_id: null, user_name: null };
    try { value.figma_file_key = api.fileKey || null; value.figma_file_name = api.root.name || null; value.page_id = api.currentPage.id || null; } catch (_) {}
    try { value.user_id = api.currentUser && api.currentUser.id || null; value.user_name = api.currentUser && api.currentUser.name || null; } catch (_) {}
    for(const key of Object.keys(value)){value[key]=typeof value[key]==='string'&&value[key].trim()?value[key].slice(0,['figma_file_name','user_name'].includes(key)?240:180).replace(/[\uD800-\uDBFF]$/,''):null;}
    return value;
  };
  async function execute(m) {
    if (m.operation === 'alfa-keys') return await storage.getAsync(ALFA_KEYS) || { dev: '', prod: '' };
    if (m.operation === 'save-alfa-keys') {
      const keys = {};
      for (const name of ['dev', 'prod']) {
        const key = m.keys?.[name];
        if (typeof key !== 'string' || !/^[\x21-\x7e]{0,4096}$/.test(key.trim())) throw Error('ALFA_KEYS_INVALID');
        keys[name] = key.trim();
      }
      await storage.setAsync(ALFA_KEYS, keys);
      return true;
    }
    if (m.operation === 'pending') {
      const rows = await read();
      return Object.assign(rows, { hashes: rows.events.map(hash), connection: validConnection(CONNECTION) ? CONNECTION : null });
    }
    if (!p.valid(m.event)) throw Error('STATISTICS_EVENT_INVALID');
    const key = PREFIX + m.event.payload.event_id, existing = await storage.getAsync(key);
    if (m.operation === 'put') {
      if (existing && p.canonical(existing) !== p.canonical(m.event)) throw Error('STATISTICS_ID_CONFLICT');
      if (!existing) {
        const rows = await read();
        if (rows.count >= maxRecords || rows.bytes + p.byteSize(m.event) > maxBytes) throw Error('STATISTICS_QUEUE_FULL');
        await storage.setAsync(key, m.event);
      }
    } else if (m.operation === 'ack') {
      if (existing && p.canonical(existing) === p.canonical(m.event)) await storage.deleteAsync(key);
    } else throw Error('STATISTICS_OPERATION_INVALID');
    return { event_id: m.event.payload.event_id };
  }
  return { accept(m) {
    if (!m || m.type !== 'product-statistics-request') return false;
    if(m.operation==='context'){post({type:'product-statistics-response',requestId:m.requestId,operation:m.operation,result:context()});return true;}
    serial = serial.then(async () => {
      try { post({ type: 'product-statistics-response', requestId: m.requestId, operation: m.operation, result: await execute(m) }); }
      catch (error) { post({ type: 'product-statistics-response', requestId: m.requestId, operation: m.operation, error: error.message || 'STATISTICS_STORAGE_UNAVAILABLE' }); }
    });
    return true;
  } };
}
module.exports = { createProductStatisticsBridge, validConnection, ENDPOINT, PREFIX };
