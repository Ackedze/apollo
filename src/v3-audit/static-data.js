'use strict';
const delivery=require('./static-data.json');

// Bound the decompressed body, including gzip streams whose HTTP size is small.
async function readDataBytes(response,signal,limit,code,onProgress=()=>{},gzip=false){
 if(Number(response.headers.get('content-length'))>limit){await response.body?.cancel();throw Error(code);}
 let body=response.body;
 if(gzip){
  if(!body)throw Error(code);
  body=body.pipeThrough(new DecompressionStream('gzip'));
 }
 if(!body?.getReader){
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(signal.aborted)throw Error('AUDIT_CANCELLED');
  if(!bytes.length||bytes.length>limit)throw Error(code);
  return bytes;
 }
 const reader=body.getReader(),chunks=[];let size=0,lastReport=-Infinity;
 const cancel=()=>{void reader.cancel().catch(()=>{});};
 signal.addEventListener('abort',cancel,{once:true});
 try{
  for(;;){
   if(signal.aborted)throw Error('AUDIT_CANCELLED');
   const {done,value}=await reader.read();
   if(signal.aborted)throw Error('AUDIT_CANCELLED');
   if(done)break;
   if(!value.byteLength)continue;
   size+=value.byteLength;if(size>limit)throw Error(code);
   chunks.push(value);
   const now=Date.now();if(now-lastReport>=100){onProgress(size);lastReport=now;}
  }
  if(!size)throw Error(code);
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return bytes;
 }catch(error){cancel();throw Error(signal.aborted?'AUDIT_CANCELLED':error.message==='AUDIT_CANCELLED'?error.message:code);}
 finally{signal.removeEventListener('abort',cancel);reader.releaseLock();}
}
module.exports={delivery,readDataBytes};
