const fs=require('node:fs');
const path=require('node:path');
function glassurBuildProfile(root,enabled){
 const endpoint=enabled?'http://localhost:3002':'http://localhost:3001';
 const directory=path.join(root,'dist',...(enabled?['glassur']:[]));
 const plugins=enabled?[{name:'glassur-proxy-endpoint',setup(build){
  build.onLoad({filter:/\.[cm]?[jt]sx?$/},async args=>{
   if(!args.path.startsWith(path.join(root,'src')+path.sep))return;
   const source=await fs.promises.readFile(args.path,'utf8');
   if(!source.includes('http://localhost:3001'))return;
   return {contents:source.replaceAll('http://localhost:3001',endpoint),loader:path.extname(args.path).slice(1),resolveDir:path.dirname(args.path)};
  });
 }}]:[];
 const manifest=enabled?Object.assign({},JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8')),
  {name:'Apollo (Глазурь)',id:'apollo-glassur-local-development',main:'code.js',ui:'ui.html'}):null;
 if(manifest)manifest.networkAccess=Object.assign({},manifest.networkAccess,{allowedDomains:manifest.networkAccess.allowedDomains.map(domain=>domain.replace('http://localhost:3001',endpoint))});
 return {endpoint,directory,plugins,manifest};
}
module.exports={glassurBuildProfile};
