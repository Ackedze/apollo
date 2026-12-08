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
function valid(event) {
  try {
    if (!exact(event, ['figma_file_key', 'figma_file_name', 'page_id', 'user_id', 'user_name', 'payload'])) return false;
    if (!['figma_file_key', 'page_id', 'user_id'].every(k => scalar(event[k])) || !scalar(event.user_name, 240) || !scalar(event.figma_file_name, 240)) return false;
    const p = event.payload;
    if (!exact(p, ['schema_version', 'event_id', 'operation_id', 'parent_operation_id', 'feature', 'feature_id', 'skill_version', 'plugin_version', 'proxy_version', 'data_version', 'event_type', 'source', 'operation', 'status', 'started_at', 'occurred_at', 'duration_ms', 'platform', 'is_test', 'metrics', 'batch_index', 'findings'])) return false;
    if (p.schema_version !== 1 || !UUID.test(p.event_id) || !UUID.test(p.operation_id) || p.parent_operation_id !== null && !UUID.test(p.parent_operation_id)) return false;
    if (!Object.prototype.hasOwnProperty.call(FEATURES, p.feature_id) || FEATURES[p.feature_id] !== p.feature) return false;
    if (!['operation.started', 'operation.finished', 'findings.batch', 'execution.finished'].includes(p.event_type)) return false;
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
module.exports = { MAX_BYTES, FEATURES, EDITORIAL, UUID, canonical, byteSize, valid, hubProjection };
