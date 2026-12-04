const test=require('node:test'),assert=require('node:assert/strict');
const {createGenerationMonitor}=require('./generation-monitor.cjs');
test('UStori resumes original storyboard result lookup after losing the remote receipt',async()=>{
 const calls=[],task={id:'shot-job',kind:'video',provider:'likeai',status:'uncertain',likeJobId:'shot-job',referenceAccountId:'owner'};
 const monitor=createGenerationMonitor({authorize:async()=>({id:'owner'}),jobs:()=>({list:()=>[task],refresh:async options=>calls.push(options.id)}),
  getProfiles:()=>assert.fail('UStori looks up the original task without loading other profiles')});
 await monitor.pump();
 assert.deepEqual(calls,['shot-job']);
});
test('invalidating the monitor aborts an in-flight provider read without publishing stale updates',async()=>{
 let signal,started;const entered=new Promise(resolve=>started=resolve),updates=[];
 const task={id:'a',kind:'video',status:'submitted',jobId:'remote-a',profileId:'v',endpoint:'https://provider.invalid',referenceAccountId:'owner'};
 const monitor=createGenerationMonitor({authorize:async()=>({id:'owner'}),jobs:()=>({list:()=>[task],refresh:async options=>{
  signal=options.signal;started();
  if(signal)await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
  return task;
 }}),getProfiles:async()=>[{id:'v',endpoint:task.endpoint}],onUpdate:row=>updates.push(row)});
 const work=monitor.pump();await entered;assert.ok(signal);
 monitor.cancel();await work;
 assert.equal(signal.aborted,true);assert.deepEqual(updates,[]);
});
test('a video monitor with no due work never loads the workspace profiles',async()=>{
 const monitor=createGenerationMonitor({authorize:async()=>({id:'owner'}),jobs:()=>({list:()=>[{id:'a',kind:'video',status:'success',jobId:'finished',referenceAccountId:'owner'}]}),getProfiles:()=>assert.fail('profiles must only load for due work')});
 await monitor.pump();
});
test('independent monitor polls own original tasks concurrently and never submits',async()=>{
 let release;const blocked=new Promise(r=>release=r),calls=[];const tasks=['slow','ready','failed','other','unknown'].map(id=>({id,kind:'video',status:id==='failed'?'failed':id==='unknown'?'uncertain':'submitted',jobId:id==='unknown'?null:'up-'+id,profileId:'v',endpoint:'https://provider.invalid/v1',referenceAccountId:id==='other'?'other':'owner'}));
 const m=createGenerationMonitor({authorize:async()=>({id:'owner'}),jobs:()=>({list:()=>tasks,refresh:async p=>{calls.push(p.id);if(p.id==='slow')await blocked;return {id:p.id,status:'success'};}}),getProfiles:async()=>[{id:'v',endpoint:'https://provider.invalid/v1',apiKey:'fixture'}],concurrency:2});
 const first=m.pump();await new Promise(r=>setImmediate(r));assert.deepEqual(calls,['slow','ready']);await m.pump();assert.equal(calls.filter(i=>i==='slow').length,1);release();await first;assert(!calls.includes('unknown'));assert(!calls.includes('failed'));assert(!calls.includes('other'));
});
test('monitor retries read failures with cooldown and rejects changed provider and inactive owner',async()=>{let now=100000,calls=0,owner='owner';const tasks=[{id:'a',kind:'video',status:'downloading',url:'https://cdn.invalid/a',profileId:'v',endpoint:'https://old.invalid',referenceAccountId:'owner'}],profiles=[{id:'v',endpoint:'https://changed.invalid'}];const m=createGenerationMonitor({authorize:async()=>owner?{id:owner}:null,jobs:()=>({list:()=>tasks,refresh:async()=>{calls++;throw Error('network');}}),getProfiles:async()=>profiles,now:()=>now});await m.pump();assert.equal(calls,0);profiles[0].endpoint='https://old.invalid';await m.pump();assert.equal(calls,1);await m.pump();assert.equal(calls,1);now+=31000;await m.pump();assert.equal(calls,2);owner='';now+=31000;await m.pump();assert.equal(calls,2);});

test('LibTV monitors pending and manual-canvas original nodes with staggered idle backoff and no write authorization',async()=>{
 const {libtvPollAt}=require('./generation-monitor.cjs');
 const hour=3600000;
 let now=100*hour;
 const tasks=[
  {id:'awaiting',kind:'image',status:'uncertain',remoteStatus:'awaiting-confirmation'},
  {id:'canvas',kind:'video',status:'submitted',remoteStatus:'awaiting-canvas'},
  {id:'sleeping',kind:'image',status:'downloading',libtvLastChangeAt:now-25*hour,libtvLastQueryAt:now-hour},
 ].map(row=>({provider:'libtv',libtvProjectId:'project',libtvNodeId:row.id,referenceAccountId:'owner',...row}));
 assert.equal(libtvPollAt(tasks[2],now),Infinity);
 const reads=[];
 const monitor=createGenerationMonitor({jobs:()=>({list:()=>tasks,refresh:async options=>{
  assert.equal(options.startOriginal,undefined);
  const row=tasks.find(j=>j.id===options.id);
  row.libtvLastQueryAt=now;reads.push(row.id);return row;
 }}),getProfiles:()=>assert.fail('LibTV does not use other providers’ settings'),authorize:async()=>({id:'owner'}),now:()=>now});
 await monitor.pump();
 assert.deepEqual(reads,['awaiting','canvas']);
 await monitor.pump();
 assert.equal(reads.length,2);
 tasks[2].libtvWakeAt=now;
 await monitor.pump();
 assert.equal(reads.at(-1),'sleeping');
 assert.equal(libtvPollAt({...tasks[2],libtvWakeAt:now-15*60*1000},now),now+30000);
});
