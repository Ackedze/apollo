const VERSION='apollo.editorial-native-read.v1';
const HEADER='X-Apollo-Editorial-Native-Read';
const sceneId=value=>typeof value==='string' && /^[a-zA-Z0-9:;_-]{1,160}$/.test(value);

function nativeReadRequest(run,kind,allowedIds,originalReviewer=false) {
  if (run.nativeReadVersion!==VERSION || run.nativeRead==null) return null;
  const {id,kind:requestedKind,screenIds}=run.nativeRead;
  if (!sceneId(id) || requestedKind!==kind || !Array.isArray(screenIds) || !screenIds.length ||
      kind==='ux-screen-texts'&&screenIds.length!==1 ||
      new Set(screenIds).size!==screenIds.length || screenIds.some(value=>!allowedIds.has(value)||!originalReviewer&&!sceneId(value))) {
    throw Error('EDITORIAL_NATIVE_READ_INVALID');
  }
  return {id,kind,screenIds};
}

function nativeReadResponse({id,kind},value) {
  return Array.isArray(value) ? {id,kind,results:value} : {id,kind,status:value};
}

module.exports={VERSION,HEADER,nativeReadRequest,nativeReadResponse};
