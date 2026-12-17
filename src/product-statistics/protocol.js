const MAX_BYTES = 131072;
const FEATURES = Object.freeze({
  'design-check': 'check', 'ux-writer-v2': 'check', landing: 'generation',
  'layer-names': 'tool', reglyph: 'tool', 'task-passport': 'tool', 'text-reviewer': 'tool', ask: 'ask'
});
const EDITORIAL = Object.freeze(['ux-writer-v2', 'task-passport']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const scalar = (v, max = 180) => v === null || typeof v === 'string' && v.length > 0 && v.length <= max;
const count = v => v === null || Number.isSafeInteger(v) && v >= 0 && v <= 1e12;
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).sort().join(',') === keys.slice().sort().join(',');
const date = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && v.length <= 32 && Number.isFinite(Date.parse(v));
const METRICS = ['checked', 'violations', 'allowed', 'unknown', 'not_applicable', 'findings_total',
  'detail_batches', 'replaced', 'failed', 'renamed', 'applied', 'undone', 'screens', 'nodes',
  'roots', 'generated', 'input_tokens', 'output_tokens', 'total_tokens', 'cache_read_tokens',
  'cache_write_tokens', 'reasoning_tokens', 'output_stage', 'provider', 'model', 'error_code', 'coverage_complete'];
function canonical(v) {
  return JSON.stringify(v, function (key, value) {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value;
  });
}
function byteSize(v) { return encodeURIComponent(canonical(v)).replace(/%[0-9A-F]{2}/g, 'x').length; }
function splitAnswer(text) {
  try {
    if (typeof text !== 'string' || !text.trim() || /[\u0000\uD800-\uDFFF]/u.test(text) || byteSize(text) > 2097152) return null;
    const parts = text.match(/[\s\S]{1,12000}/gu);
    return parts && parts.length <= 256 ? parts : null;
  } catch { return null; }
}
const link = value => typeof value === 'string' && value.length <= 2048
  && /^https?:\/\/[^\s\u0000-\u0020\u007f<>"\\]+$/i.test(value) && !/^https?:\/\/[^/]*@/i.test(value);
function validAsk(p) {
  const a = p.ask;
  if (a === undefined) return !['ask.feedback', 'ask.action', 'ask.answer'].includes(p.event_type);
  if (p.feature_id !== 'ask' || p.operation !== 'ask' || p.source !== 'plugin' || a?.schema_version !== 1) return false;
  if (a.kind === 'question') return exact(a, ['schema_version','kind','question','answer_id','outcome','unanswered','sources','sources_complete'].concat(a.answer_parts === undefined ? [] : ['answer_parts']))
    && ['operation.started','operation.finished'].includes(p.event_type)
    && typeof a.question === 'string' && a.question.trim().length > 0 && a.question.length <= 8000
    && (a.answer_id === null || a.answer_id === p.operation_id)
    && (a.answer_parts === undefined || p.event_type === 'operation.finished' && ['completed','partial'].includes(p.status) && a.answer_id === p.operation_id && Number.isSafeInteger(a.answer_parts) && a.answer_parts >= 0 && a.answer_parts <= 256)
    && (p.event_type === 'operation.started' ? a.outcome === null && a.answer_id === null : ['answered','partial','not_found','unknown','error','timeout','empty','cancelled','busy','interrupted'].includes(a.outcome))
    && Array.isArray(a.unanswered) && a.unanswered.length <= 12 && a.unanswered.every(s => typeof s === 'string' && s.length > 0 && s.length <= 8000)
    && typeof a.sources_complete === 'boolean' && Array.isArray(a.sources) && a.sources.length <= 32 && a.sources.every(s => exact(s, ['url','title','kind']) && link(s.url) && typeof s.title === 'string' && s.title.length > 0 && s.title.length <= 240 && ['source','help'].includes(s.kind))
    && new Set(a.sources.map(s => s.url)).size === a.sources.length;
  if (a.answer_id !== p.operation_id || p.status !== 'completed') return false;
  if (a.kind === 'answer') return p.event_type === 'ask.answer' && exact(a, ['schema_version','kind','answer_id','part_index','part_count','text'])
    && Number.isSafeInteger(a.part_count) && a.part_count > 0 && a.part_count <= 256
    && Number.isSafeInteger(a.part_index) && a.part_index >= 0 && a.part_index < a.part_count
    && typeof a.text === 'string' && a.text.length > 0 && a.text.length <= 24000 && [...a.text].length <= 12000 && !/[\u0000\uD800-\uDFFF]/u.test(a.text);
  if (a.kind === 'feedback') return p.event_type === 'ask.feedback' && exact(a, ['schema_version','kind','answer_id','reaction']) && ['up','down'].includes(a.reaction);
  return a.kind === 'action' && p.event_type === 'ask.action' && exact(a, ['schema_version','kind','answer_id','action','url'])
    && (a.action === 'copy' ? a.url === null : ['source','help'].includes(a.action) && link(a.url));
}
function valid(event) {
  try {
    if (!exact(event, ['figma_file_key', 'figma_file_name', 'page_id', 'user_id', 'user_name', 'payload'])) return false;
    if (!['figma_file_key', 'page_id', 'user_id'].every(k => scalar(event[k])) || !scalar(event.user_name, 240) || !scalar(event.figma_file_name, 240)) return false;
    const p = event.payload;
    if (!exact(p, ['schema_version', 'event_id', 'operation_id', 'parent_operation_id', 'feature', 'feature_id', 'skill_version', 'plugin_version', 'proxy_version', 'data_version', 'event_type', 'source', 'operation', 'status', 'started_at', 'occurred_at', 'duration_ms', 'platform', 'is_test', 'metrics', 'batch_index', 'findings'].concat(p.ask === undefined ? [] : ['ask']))) return false;
    if (p.schema_version !== 1 || !UUID.test(p.event_id) || !UUID.test(p.operation_id) || p.parent_operation_id !== null && !UUID.test(p.parent_operation_id)) return false;
    if (!Object.prototype.hasOwnProperty.call(FEATURES, p.feature_id) || FEATURES[p.feature_id] !== p.feature) return false;
    if (!['operation.started', 'operation.finished', 'findings.batch', 'execution.finished', 'ask.feedback', 'ask.action', 'ask.answer'].includes(p.event_type) || !validAsk(p)) return false;
    if (!['plugin', 'proxy'].includes(p.source) || (p.source === 'proxy') !== (p.event_type === 'execution.finished')) return false;
    if (!['check', 'recheck', 'scan', 'apply', 'undo', 'create', 'edit', 'ask'].includes(p.operation)) return false;
    if (!['running', 'completed', 'partial', 'failed', 'cancelled', 'interrupted'].includes(p.status) || (p.event_type === 'operation.started') !== (p.status === 'running')) return false;
    if (!date(p.started_at) || !date(p.occurred_at) || !count(p.duration_ms) || typeof p.is_test !== 'boolean') return false;
    if (!['skill_version', 'plugin_version', 'proxy_version', 'data_version', 'platform'].every(k => scalar(p[k]))) return false;
    if (!p.metrics || Array.isArray(p.metrics) || typeof p.metrics !== 'object' || !Object.entries(p.metrics).every(([k,v]) => METRICS.includes(k) && (['output_stage', 'provider', 'model', 'error_code'].includes(k) ? scalar(v) : k === 'coverage_complete' ? v === null || typeof v === 'boolean' : count(v)))) return false;
    if (!Array.isArray(p.findings) || p.findings.length > 100 || !count(p.batch_index)) return false;
    if (p.event_type === 'findings.batch' ? p.batch_index === null || !p.findings.length : p.findings.length !== 0 || p.batch_index !== null) return false;
    const seen = new Set();
    for (const f of p.findings) {
      if (!exact(f, ['finding_id', 'node_id', 'component_key', 'component_name', 'category', 'property', 'rule_id', 'classification', 'severity', 'reason_code'])) return false;
      if (!scalar(f.finding_id) || f.finding_id === null || seen.has(f.finding_id)) return false;
      seen.add(f.finding_id);
      if (!['violation', 'allowed', 'unknown', 'not-applicable', 'passed', 'warning'].includes(f.classification)) return false;
      if (!['node_id', 'component_key', 'component_name', 'category', 'property', 'rule_id', 'severity', 'reason_code'].every(k => scalar(f[k]))) return false;
    }
    return byteSize(event) <= MAX_BYTES;
  } catch { return false; }
}
// The external projection is deliberately smaller than the product event.
function hubProjection(event) {
  const p = event.payload;
  if (!EDITORIAL.includes(p.feature_id) || p.source !== 'plugin' || p.event_type !== 'operation.finished' || p.is_test) return null;
  return Object.assign({}, event, { payload: {
    schema_version: 1, event_id: p.event_id, operation_id: p.operation_id,
    skill_id: p.feature_id, skill_version: p.skill_version, plugin_version: p.plugin_version,
    started_at: p.started_at, duration_ms: p.duration_ms, status: p.status,
    operation: p.operation, metrics: p.metrics
  }});
}
module.exports = { MAX_BYTES, FEATURES, EDITORIAL, UUID, canonical, byteSize, splitAnswer, valid, hubProjection };
