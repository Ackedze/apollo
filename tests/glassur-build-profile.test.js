const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {glassurBuildProfile}=require('../scripts/glassur-build-profile.cjs');
const {build}=require('esbuild');
const root=path.join(__dirname,'..');
test('Glassur uses a separate local identity, output and endpoint; normal Apollo keeps its profile',()=>{
 const local=glassurBuildProfile(root,true),normal=glassurBuildProfile(root,false);
 assert.equal(local.manifest.name,'Apollo (Глазурь)');assert.notEqual(local.manifest.id,require('../manifest.json').id);
 assert.equal(local.directory,path.join(root,'dist/glassur'));assert.equal(local.manifest.main,'code.js');
 assert(local.manifest.networkAccess.allowedDomains.includes('http://localhost:3002'));
 assert(!local.manifest.networkAccess.allowedDomains.includes('http://localhost:3001'));
 assert.equal(normal.manifest,null);assert.equal(normal.plugins.length,0);assert.equal(normal.endpoint,'http://localhost:3001');
});
test('the Glassur build redirects existing client defaults and full URLs without modifying their sources',async()=>{
 const manifestPath=path.join(root,'manifest.json'),manifestBefore=fs.readFileSync(manifestPath,'utf8');
 const profile=glassurBuildProfile(root,true);
 const result=await build({absWorkingDir:root,entryPoints:['src/contract-data.js','src/token-journal-client.js','src/v3-audit/ui-client.js','src/audit-statistics/client.js','src/landing/ui.js'],bundle:true,write:false,outdir:'unused',platform:'browser',format:'iife',plugins:profile.plugins});
 const text=result.outputFiles.map(f=>f.text).join('\n');
 assert(!text.includes('http://localhost:3001'));assert(text.includes('http://localhost:3002'));
 assert.equal(fs.readFileSync(manifestPath,'utf8'),manifestBefore);
});
