const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./native-fixture.cjs');
function setup(){const messages=[],f=fixture(message=>messages.push(message));let sequence=0;const schemaVersion='apollo.glassur.v1';f.bridge.accept({type:'glassur-context',schemaVersion,revision:1,context:{channelId:'b2b',pickerLabel:'iOS'}});return Object.assign(f,{messages,async command(operation,payload={}){f.bridge.accept({type:'glassur-request',schemaVersion,revision:1,requestId:'glassur-e2e-'+(++sequence),operation,payload});for(let i=0;i<500&&f.bridge.busy();i++)await new Promise(r=>setImmediate(r));assert.equal(f.bridge.busy(),false);return messages.filter(m=>m.event).at(-1).event;}});}
test('actual Glassur controller runs the transferred Toggle recipe while leaving unsupported Toast untouched',async()=>{
 const f=setup(),scan=await f.command('scan');assert.equal(scan.rows.length,7);assert.equal(f.imports.length,0);assert.equal(scan.rows.filter(r=>r.executable).length,6);assert.equal(scan.rows.find(r=>r.id==='toast').executable,false);
 const done=await f.command('replace');assert.equal(done.replaced,6);assert.equal(done.failed,0);assert.equal(f.swaps.length,6);assert.equal(f.undos(),0);
 for(let i=0;i<6;i++){const node=f.node('toggle-'+i);assert.equal(node.width,64);assert.equal(node.height,28);assert.equal(node.componentProperties.IsSelected,'True');assert.equal(node.componentProperties.IsEnabled,'True');assert.equal(node.componentProperties['Show AX Label#9085:3'],false);}
 assert.equal(done.rows.find(r=>r.id==='toast').status,'pending');
});
test('actual recipe rechecks changed state instead of applying the old plan',async()=>{
 const f=setup();await f.command('scan');f.node('toggle-0').componentProperties.Checked='False';const done=await f.command('replace');
 assert.equal(done.rows.find(r=>r.id==='toggle-0').status,'failed');assert.equal(f.node('toggle-0').componentProperties.Checked,'False');assert(!f.swaps.includes('toggle-0'));assert.equal(f.undos(),0);
});
test('actual migration rollback stops the batch after the first failed swap',async()=>{
 const f=setup();await f.command('scan');f.fail(true);const done=await f.command('replace');assert.equal(done.replaced,0);assert.equal(done.failed,1);assert.equal(f.undos(),1);assert.equal(f.swaps.length,0);assert.equal(done.rows.filter(r=>r.status==='pending').length,6);
});

test('manual component choice remains visible without granting an unsupported replacement recipe',async()=>{
 const f=setup(),scan=await f.command('scan'),key=scan.rows.find(r=>r.executable).targetKey;
 const choice=await f.command('choose',{id:'toast',key,properties:{}}),toast=choice.rows.find(r=>r.id==='toast');
 assert.equal(toast.targetKey,key);assert.equal(toast.executable,false);assert.equal(toast.needsReview,true);assert.equal(f.swaps.length,0);assert.equal(f.imports.length,0);
});

for(const key of require('../fixtures/glassur-catalog.json').scope.excludedFamilies)test('excluded sheet '+key+' keeps its identity while nested components are scanned and replaced',async()=>{
 const f=setup(),sheet=f.wrapInSheet(key),scan=await f.command('scan');
 assert.equal(scan.rows.length,7);assert.equal(scan.rows.some(r=>r.id===sheet.id),false);assert.equal(scan.rows.filter(r=>r.executable).length,6);
 const done=await f.command('replace');assert.equal(done.replaced,6);assert.equal(done.failed,0);assert.equal(f.swaps.length,6);
 assert.equal((await sheet.getMainComponentAsync()).parent.key,key);assert.equal(f.node('toggle-0').parent.parent,sheet);
});

test('Light preview then Dark selection return preserves the plan and executes current LG Dark',async()=>{
 const f=setup();f.setTheme('Light');const scan=await f.command('scan');const key=scan.rows.find(r=>r.executable).targetKey;
 await f.command('choose',{id:'toggle-0',key,properties:{}});f.setTheme('Dark');f.select(true);const pending=f.messages.filter(m=>m.event?.type==='selection-confirmation').at(-1).event;
 await f.command('selection-decision',{decision:'stay',token:pending.token});const done=await f.command('replace');assert.equal(done.replaced,6);assert.equal(done.failed,0);assert.equal(done.rows.find(r=>r.id==='toggle-0').targetKey,key);
 for(let i=0;i<6;i++)assert.equal(f.node('toggle-'+i).resolvedVariableModes.glass,'Dark');
});

test('unsupported manual findings left after all available replacements do not keep the selection confirmation alive',async()=>{
 const f=setup();await f.command('scan');const done=await f.command('replace');assert.equal(done.replaced,6);assert.equal(done.rows.find(r=>r.id==='toast').status,'pending');
 const before=f.messages.filter(m=>m.event?.type==='selection-confirmation').length;f.select(true);await new Promise(r=>setImmediate(r));assert.equal(f.messages.filter(m=>m.event?.type==='selection-confirmation').length,before);
});


test('temporary import failure can be retried without rescanning or swapping twice',async()=>{
 const f=setup();await f.command('scan');const original=f.api.importComponentByKeyAsync;
 f.api.importComponentByKeyAsync=async()=>{throw Error('Temporary import failure');};
 const failed=await f.command('replace');assert.equal(failed.failed,6);assert.equal(f.swaps.length,0);assert.equal(failed.rows.filter(r=>r.retryable).length,6);
 f.api.importComponentByKeyAsync=original;const done=await f.command('replace');assert.equal(done.replaced,6);assert.equal(done.failed,0);assert.equal(new Set(f.swaps).size,6);
});
test('removed second source is counted as failed and does not stop other replacements',async()=>{
 const f=setup();await f.command('scan');f.node('toggle-1').removed=true;
 const done=await f.command('replace');assert.equal(done.replaced,5);assert.equal(done.failed,1);assert.equal(done.errors.length,1);
 const row=done.rows.find(r=>r.id==='toggle-1');assert.equal(row.status,'failed');assert.equal(row.retryable,false);assert.equal(row.executable,false);assert.equal(f.swaps.length,5);
});
test('retry still rejects changed source content before writing',async()=>{
 const f=setup();await f.command('scan');const original=f.api.importComponentByKeyAsync;f.api.importComponentByKeyAsync=async()=>{throw Error('offline');};await f.command('replace');
 f.api.importComponentByKeyAsync=original;f.node('toggle-0').componentProperties.Checked='False';const done=await f.command('replace');assert.equal(done.failed,1);assert.equal(done.replaced,5);assert(!f.swaps.includes('toggle-0'));assert.equal(f.node('toggle-0').componentProperties.Checked,'False');
});

test('invalid SegmentedControl remains an intervention with an explicit source error',async()=>{
 for(const selected of [[],[0,1]]){const f=setup();f.addSegmented(selected);const scan=await f.command('scan'),row=scan.rows.find(r=>r.id==='segmented');assert.equal(row.executable,false);assert(row.reason.includes(selected.length?'выбрано несколько':'не выбран ни один'));assert.deepEqual(row.manualFields,[]);const done=await f.command('replace');assert.equal(done.replaced,6);assert(!f.swaps.includes('segmented'));}
});
