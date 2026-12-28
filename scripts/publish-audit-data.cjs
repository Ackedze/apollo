'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const base='https://dwjnndpxzqizrcwpasrs.supabase.co/storage/v1/object/public/apollo-knowledge/';
const names=['athena-audit.json','liquid-glass-registry.json'];
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function preparePair(directory){
 const result=require('esbuild').buildSync({stdin:{contents:'module.exports=Object.assign({},require("./src/v3-audit/embedded-data"),require("./src/v3-audit/liquid-glass"))',resolveDir:path.join(__dirname,'..')},bundle:true,write:false,platform:'node',format:'cjs'});
 const module={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,require);
 const files=names.map(name=>{const raw=fs.readFileSync(path.join(directory,name));return {name,raw,value:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)),gzip:zlib.gzipSync(raw,{level:9})};});
 const [index,registry]=files;
 if(index.raw.length>32*1024*1024||registry.raw.length>1024*1024)throw Error('AUDIT_DATA_TOO_LARGE');
 await module.exports.readOfflineAuditIndex({source:'repository',text:index.raw.toString('utf8')},()=>{});
 const snapshot=registry.value;
 if(snapshot.schemaVersion!=='apollo.liquid-glass-pages.v1'||!snapshot.registries?.[index.value.dataId]||!snapshot.registries[snapshot.migrationIndexDataId]?.migration?.catalog)throw Error('AUDIT_REGISTRY_PAIR_MISMATCH');
 for(const [id,value] of Object.entries(snapshot.registries))await module.exports.readLiquidGlassRegistry(value,id,()=>{});
 const version=sha(Buffer.from(files.map(file=>sha(file.raw)).join('\n')));
 return {version,dataId:index.value.dataId,files};
}
async function publish(directory,project){
 const pair=await preparePair(directory),temp=fs.mkdtempSync(path.join(os.tmpdir(),'apollo-audit-publish-'));
 const config={version:pair.version,dataId:pair.dataId,files:{}};
 try{
  const cli=path.join(path.resolve(project),'node_modules/.bin/supabase');
  for(const file of pair.files){
   const key='audit/'+pair.version+'/'+file.name+'.gz',url=base+key,target=path.join(temp,file.name+'.gz');
   fs.writeFileSync(target,file.gzip);
   // Identical versions are idempotent; never overwrite a populated version path.
   const before=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(45000)});
   if(before.ok){if(sha(Buffer.from(await before.arrayBuffer()))!==sha(file.gzip))throw Error('AUDIT_IMMUTABLE_OBJECT_MISMATCH');}
   else{
    if(![400,404].includes(before.status))throw Error('AUDIT_STORAGE_HTTP_'+before.status);
    execFileSync(cli,['storage','cp',target,'ss:///apollo-knowledge/'+key,'--content-type','application/gzip','--cache-control','max-age=31536000','--experimental','--linked','--dns-resolver','https'],{cwd:path.resolve(project),stdio:['ignore','pipe','pipe']});
   }
   const response=await fetch(url,{redirect:'error',headers:{Origin:'null'},signal:AbortSignal.timeout(45000)});
   if(!response.ok||response.headers.get('access-control-allow-origin')!=='*')throw Error('AUDIT_PUBLIC_DOWNLOAD_UNAVAILABLE');
   const bytes=Buffer.from(await response.arrayBuffer());
   if(sha(bytes)!==sha(file.gzip)||sha(zlib.gunzipSync(bytes))!==sha(file.raw))throw Error('AUDIT_PUBLIC_HASH_MISMATCH');
   config.files[file.name]={url,bytes:file.raw.length,sha256:sha(file.raw),gzipBytes:bytes.length,gzipSha256:sha(bytes)};
  }
  const target=path.join(__dirname,'../src/v3-audit/static-data.json');
  const directoryForPlugin=path.join(path.dirname(target),'public');
  fs.mkdirSync(directoryForPlugin,{recursive:true});
  for(const file of pair.files)fs.writeFileSync(path.join(directoryForPlugin,file.name+'.gz'),file.gzip);
  fs.writeFileSync(target,JSON.stringify(config,null,2)+'\n');
  console.log(JSON.stringify({version:pair.version,dataId:pair.dataId,files:config.files}));
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
module.exports={preparePair};
if(require.main===module){
 const [directory,project]=process.argv.slice(2);
 if(!directory||!project){console.error('Usage: node scripts/publish-audit-data.cjs <accepted-indexes-directory> <linked-supabase-project-directory>');process.exitCode=1;}
 else publish(directory,project).catch(error=>{console.error(error.message);process.exitCode=1;});
}
