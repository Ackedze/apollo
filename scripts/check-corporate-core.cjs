'use strict';
// Read-only package check. Use the same decoder and variant selection as the plugin.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const routes = require('../src/v3-audit/corporate-core-migrations.json');
const compiled = require('esbuild').buildSync({
  entryPoints:[path.resolve(__dirname,'../src/v3-audit/embedded-data.ts')],
  bundle:true, write:false, platform:'node', format:'cjs',
}).outputFiles[0].text;
const runtime = {exports:{}};
new Function('require','module','exports',compiled)(require,runtime,runtime.exports);
const web = ['Desktop','MobileWeb'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function inspect(text, matrix, watched=[]) {
  const {index} = await runtime.exports.readOfflineAuditIndex({source:'repository',text},()=>{});
  const {components:{rows}} = JSON.parse(text).payload;
  const children = new Map(), records = new Map(), issues = [], ties = [], conflicts = new Set();
  const counts = {direct:0, manual:0, missing:0, ambiguous:0, crossRole:0};
  const problem = (key,reason) => issues.push({key,reason});
  if (!index.inventoriesComplete) problem('manifest','coverage');
  for (const [key,row] of Object.entries(rows)) {
    if (row.type !== 'variant') continue;
    if (!children.has(row.componentKey)) children.set(row.componentKey,[]);
    children.get(row.componentKey).push(key);
  }
  function remember(key) {
    if (records.has(key) || conflicts.has(key)) return;
    const row = rows[key];
    if (!row || row.type==='ambiguous' || row.conflicts?.length) {
      if (row) conflicts.add(key);
      problem(key,row?'conflict':'missing');
      return;
    }
    records.set(key,{type:row.type,name:row.name,parent:row.componentKey,role:row.role,
      channels:row.platforms?.slice().sort(),status:row.status,closed:row.closed});
  }
  const mapped = new Set();
  for (const route of matrix) {
    const platforms = route.platform.split(' + ');
    for (const [from,to] of Object.entries(route.variants)) {
      if (mapped.has(from)) problem(from,'duplicate-source');
      mapped.add(from);
      for (const key of [from,to]) remember(key);
      const a = index.find(from), b = index.find(to);
      if (!rows[from] || a.state!=='found' || ![route.sourceKey,route.publishedSourceKey].includes(a.parentKey)) {
        problem(from,'source-parent');
        continue;
      }
      if (b.state!=='found' || b.parentKey!==route.targetKey || b.reference.status!=='current') {
        problem(to,'target-inactive-or-missing');
        continue;
      }
      remember(a.parentKey);
      remember(b.parentKey);
      // The matrix declares the source role. Calendar legitimately maps Part to Main.
      if (a.reference.role!==route.role) problem(from,'source-role');
      if (a.reference.role!==b.reference.role) counts.crossRole++;
      for (const channel of platforms) {
        if (!a.channels.includes(channel) || !b.channels.includes(channel)) problem(from,'channel');
        if (index.replacement(from,a.parentKey,channel)?.key!==to) problem(from,'dispatch');
      }
    }
  }
  for (const [parent,row] of Object.entries(rows)) {
    if (row.type!=='component' || !/\[Corporate\]/i.test(row.name)) continue;
    const channels = web.filter(p=>row.platforms.includes(p));
    if (!channels.length) continue;
    remember(parent);
    for (const key of children.get(parent) || [parent]) {
      remember(key);
      const source = index.find(key);
      if (source.state!=='found') {conflicts.add(key);problem(key,'source-conflict');continue;}
      const platform = channels.find(p=>source.channels.includes(p));
      if (!platform) {counts.missing++;problem(key,'no-web-channel');continue;}
      const direct = index.replacement(key,parent,platform);
      const choices = direct ? [direct] : index.replacementChoices(key,platform,keys=>ties.push({key,keys}));
      const valid = choices.filter(choice=>{
        const target = index.find(choice.key);
        const family = choice.migration?.targetFamilyKey;
        remember(choice.key);
        if (family) remember(family);
        if (!rows[choice.key] || target.state!=='found' || target.reference.status!=='current' ||
            target.parentKey!==family || !target.channels.includes(platform) || (!direct && target.reference.role!=='Main')) {
          problem(choice.key,'invalid-replacement');return false;
        }
        return true;
      });
      if (!valid.length) {counts.missing++;problem(key,'no-replacement');}
      else counts[direct?'direct':'manual']++;
      if (records.has(key)) records.get(key).targets=valid.map(choice=>choice.key).sort();
    }
  }
  // Track a changed key even if the new catalog no longer offers it in the UI.
  for (const key of watched) remember(key);
  counts.ambiguous=conflicts.size;
  return {dataId:index.dataId,counts,ties,issues,records,conflicts};
}

async function compare(before,after,matrix=routes) {
  const base=await inspect(before,matrix), next=await inspect(after,matrix,base.records.keys());
  const changes=[];
  for (const [key,old] of base.records) {
    const row=next.records.get(key);
    if (!row) {changes.push({key,fields:[next.conflicts.has(key)?'conflict':'removed']});continue;}
    const fields=Object.keys(old).filter(field=>JSON.stringify(old[field])!==JSON.stringify(row[field]));
    if (fields.length) changes.push({key,fields});
  }
  for (const key of next.records.keys()) if (!base.records.has(key)) changes.push({key,fields:['added']});
  return {matrixSha256:digest(JSON.stringify(matrix)),baseline:{dataId:base.dataId,counts:base.counts,ties:base.ties.length,issues:base.issues.length},
    candidate:{dataId:next.dataId,counts:next.counts,ties:next.ties,issues:next.issues},changes};
}
module.exports={compare};
if (require.main===module) {
  const [before,after]=process.argv.slice(2);
  if (!before || !after) throw Error('Usage: node scripts/check-corporate-core.cjs baseline.json candidate.json');
  const read=file=>fs.readFileSync(file==='-'?0:file,'utf8');
  compare(read(before),read(after)).then(result=>{
    console.log(JSON.stringify(result,null,2));
    if (result.candidate.issues.length) process.exitCode=1;
  }).catch(error=>{console.error(error.message);process.exitCode=1;});
}
