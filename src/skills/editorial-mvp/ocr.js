// Only pinned data goes back into the original inert OCR script. Neither the
// engine nor executable markup comes from the Proxy.
function toBase64(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let text = '';
  for (let i = 0; i < bytes.length; i += 24576) {
    text += btoa(String.fromCharCode(...bytes.subarray(i,i+24576)));
  }
  return text;
}

async function restoreOcr(html, endpoint, signal, hashText) {
  const pins = [...html.matchAll(/__APOLLO_OCR_(rus|eng)-([a-f0-9]{64})_(\d+)_([a-f0-9]{64})__/g)];
  if (pins.length !== 2 || pins[0][1] !== 'rus' || pins[1][1] !== 'eng') throw Error('OCR_ARCHIVE');
  const languages = await Promise.all(pins.map(async ([,lang,sha,size,textSha]) => {
    const response = await fetch(endpoint+'/editorial-mvp/v1/ocr/'+lang+'-'+sha, {
      headers: { 'X-Figma-Reviewer':'1' }, cache:'no-store', credentials:'omit', redirect:'error', signal,
    });
    if (!response.ok) throw Error(response.status === 404 ? 'OCR_UPDATE' : 'OCR_UNAVAILABLE');
    if (response.headers.get('Content-Length') !== size) throw Error('OCR_SIZE');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== Number(size)) throw Error('OCR_SIZE');
    if (globalThis.crypto?.subtle) {
      const hash = await crypto.subtle.digest('SHA-256',bytes);
      const hex = Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
      if (hex !== sha) throw Error('OCR_INTEGRITY');
      return toBase64(bytes);
    }
    // The existing portable SHA-256 reader hashes UTF-8 text in restricted iframes.
    const data = toBase64(bytes);
    if (await hashText(data,()=>signal.throwIfAborted()) !== textSha) throw Error('OCR_INTEGRITY');
    return data;
  }));
  signal.throwIfAborted();
  return html.replace(pins[0][0],languages[0]).replace(pins[1][0],languages[1]);
}

module.exports = { restoreOcr };
