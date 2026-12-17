const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const code=require('esbuild').buildSync({entryPoints:[path.join(__dirname,'../src/v3-audit/utils/sha256.ts')],bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text;
const native={exports:{}};new Function('module','exports','require',code)(native,native.exports,require);
const {sha256Hex}=native.exports;
const expected=text=>crypto.createHash('sha256').update(text,'utf8').digest('hex');

test('native SHA-256 matches independent FIPS vectors including one million characters',async()=>{
 for(const [text,digest] of [
  ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq','248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
  ['a'.repeat(1000000),'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'],
 ])assert.equal(await sha256Hex(text),digest);
});

test('native SHA keeps UTF-8, surrogate replacement and padding correct across word/block boundaries',async()=>{
 for(const size of [1,3,4,5,55,56,63,64,65,119,120,127,128,129,4095,4096,4097]){
  for(const suffix of ['', '\u0000\u007f', 'Привет', '🙂', '\ud800', '\udc00', '\ud800x']){
   const text='a'.repeat(size)+suffix;
   assert.equal(await sha256Hex(text),expected(text),'length='+size+' suffix='+JSON.stringify(suffix));
  }
 }
 for(let offset=0;offset<4;offset++){
  const text='x'.repeat(offset)+'aЖ🙂\u0000\u07ff\u0800\ud800x'.repeat(97);
  assert.equal(await sha256Hex(text),expected(text));
 }
});

test('native SHA keeps cooperative cancellation before completing a large input',async()=>{
 let checks=0;
 await assert.rejects(sha256Hex('x'.repeat(65536),()=>{if(++checks===3)throw Error('CANCEL_CHECK');}),/CANCEL_CHECK/);
 assert.equal(checks,3);
});
