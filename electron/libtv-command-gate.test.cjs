const test=require('node:test'),assert=require('node:assert/strict');
const {createLibTVCommandGate}=require('./libtv-command-gate.cjs');
test('31 simulated submissions use bounded launch and transfer lanes while original-node reads remain available',async()=>{
 const gate=createLibTVCommandGate({spacing:0,maxIO:4,maxTransfers:2,maxLaunching:2});
 let launching=0,transfers=0,largestLaunch=0,largestTransfer=0;
 const work=Array.from({length:31},(_,id)=>gate.run('transfer',id,null,async()=>{
  largestTransfer=Math.max(largestTransfer,++transfers);
  await new Promise(resolve=>setImmediate(resolve));
  transfers--;
 }).then(()=>gate.run('launch',id,null,async()=>{
  largestLaunch=Math.max(largestLaunch,++launching);
  await gate.run('read',id,null,async()=>{});
  await new Promise(resolve=>setImmediate(resolve));
  launching--;
  gate.acknowledge(id);
  await new Promise(resolve=>setImmediate(resolve));
 })));
 await Promise.all(work);
 assert.equal(largestLaunch,2);assert.equal(largestTransfer,2);
});
test('startup checks bypass a backlog while ordinary reads and transfers still get turns',async()=>{
 const gate=createLibTVCommandGate({spacing:0,maxIO:1});
 const first=Promise.withResolvers();
 const work=[gate.run('read',null,null,()=>first.promise)];
 const order=[];
 for(const [kind,id] of [['transfer',1],['read',2],['read',3],['verify',4],['verify',5],['verify',6]]){
  work.push(gate.run(kind,null,null,()=>order.push(id)));
 }
 first.resolve();await Promise.all(work);
 assert.deepEqual(order,[4,1,5,2,6,3]);
});
test('an aborted queue seat never runs its command',async()=>{
 const gate=createLibTVCommandGate({spacing:0,maxLaunching:1});
 const pair=Promise.withResolvers(),started=Promise.withResolvers();
 const first=gate.run('launch',1,null,()=>{started.resolve();return pair.promise;});
 await started.promise;
 const controller=new AbortController();
 const queued=gate.run('launch',2,controller.signal,()=>assert.fail('aborted launch ran'));
 controller.abort();
 await assert.rejects(queued,{name:'AbortError'});pair.resolve();await first;
});

test('upload seats do not consume download and launch-verification I/O capacity',async()=>{
 const gate=createLibTVCommandGate({spacing:0,maxIO:1,maxTransfers:1});
 const held=Promise.withResolvers(),started=[];
 const uploads=['a','b'].map(id=>gate.run('upload',id,null,async()=>{
  started.push(id);
  await held.promise;
 }));
 try{
  await gate.run('verify','launch',null,()=>started.push('launch check'));
  await gate.run('transfer','download',null,()=>started.push('download'));
  assert.deepEqual(started,['a','b','launch check','download']);
 }finally{held.resolve();await Promise.all(uploads);}
});
