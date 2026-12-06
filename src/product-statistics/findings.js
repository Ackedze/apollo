'use strict';
const { buildV3Groups } = require('../v3-audit/ui-model');
const text = v => typeof v === 'string' && v.trim() ? v.slice(0,180) : null;
const code = v => typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,180}$/.test(v)?v:null;
const classification = v => v === 'compliant' || v === 'expected' ? 'passed' : ['violation','allowed','unknown','not-applicable','passed','warning'].includes(v) ? v : 'unknown';
function designOutcome(result, settings) {
  const summary = buildV3Groups(result, settings), findings = [];
  const categories = summary.groups.flatMap(group => group.categories).concat(summary.theme ? [summary.theme] : [], summary.unconfirmed ? [summary.unconfirmed] : []);
  let checked = 0;
  for (const category of categories) {
    if (category.id === 'changesWip') continue;
    checked += category.entries.length;
    for (const row of category.entries) {
      const item = row.item || {};
      for (const diff of row.diffs?.length ? row.diffs : [null]) {
        const assessment = diff?.assessment;
        findings.push({ finding_id: 'f' + findings.length, node_id: text(diff?.nodeId || item.id),
          component_key: text(item.componentKey), component_name: text(item.componentName || item.reference?.name),
          category: category.id, property: text(diff?.details?.property || item.reason),
          rule_id: text(assessment?.ruleId || assessment?.rule_id || item.ruleId),
          classification: classification(diff ? assessment?.verdict : row.classification), severity: text(assessment?.severity || item.severity),
          reason_code: code(assessment?.reasonCode || item.reason || item.liquidGlassReason || category.id) });
      }
    }
  }
  if(!settings.hideCustomizations){for(const item of result?.visibleViews?.changes||[]){for(const diff of item.diffs||[]){if(diff.visible===false||!['allowed','expected'].includes(diff.assessment?.verdict))continue;findings.push({finding_id:'f'+findings.length,node_id:text(diff.nodeId||item.id),component_key:text(item.componentKey),component_name:text(item.componentName||item.reference?.name),category:'changes',property:text(diff.details?.property),rule_id:text(diff.assessment?.ruleId),classification:diff.assessment.verdict==='expected'?'passed':'allowed',severity:text(diff.assessment?.severity),reason_code:code(diff.assessment?.reasonCode)});}}}
  return { findings, metrics: { checked, violations: findings.filter(f => f.classification === 'violation').length,
    allowed: findings.filter(f => f.classification === 'allowed').length, unknown: findings.filter(f => f.classification === 'unknown').length,
    coverage_complete: !summary.incomplete }, status: summary.incomplete ? 'partial' : 'completed' };
}
function textOutcome(validation) {
  const findings = (validation.findings || []).map((f,index) => ({ finding_id:'f'+index,node_id:text(f.nodeId),component_key:null,component_name:null,
    category:text(f.category || f.type) || 'texts',property:null,rule_id:text(f.ruleId || f.rule_id),
    classification: f.severity === 'warning' ? 'warning' : 'violation',severity:text(f.severity),reason_code:text(f.code || f.reasonCode || f.category) }));
  const incomplete = !!validation.coverageGaps?.length || !!validation.unverifiedTexts?.length;
  return { findings, metrics:{ violations:findings.filter(f=>f.classification==='violation').length,unknown:incomplete?null:0,coverage_complete:!incomplete },status:incomplete?'partial':'completed' };
}
module.exports = { designOutcome, textOutcome };
