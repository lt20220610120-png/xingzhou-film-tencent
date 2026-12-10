const {test}=require('node:test');
const assert=require('node:assert/strict');
const {failure}=require('./libtv-network-error.cjs');
const {createLibTVUploadScheduler,uploadAttemptBudget,uploadPreparationBudget,UPLOAD_MAX_FILE_BYTES}=require('./libtv-upload-scheduler.cjs');

function controlledClock(){
 let time=0,sequence=0;
 const pending=new Map();
 const flush=async()=>{for(let pass=0;pass<25;pass++)await Promise.resolve();};
 return {
  now:()=>time,
  setTimer(fn,delay){const id=++sequence;pending.set(id,{at:time+delay,fn});return id;},
  clearTimer:id=>pending.delete(id),
  random:()=>0.5,
  flush,
  async advance(ms){
   const target=time+ms;
   await flush();
   for(;;){
    const next=[...pending].sort((a,b)=>a[1].at-b[1].at)[0];
    if(!next||next[1].at>target)break;
    const [id,timer]=next;pending.delete(id);time=timer.at;timer.fn();await flush();
   }
   time=target;await flush();
  }
 };
}
const deferred=()=>Promise.withResolvers();

test('upload budgets use actual bytes and a single shared material limit',()=>{
 const MiB=1024*1024;
 assert.equal(uploadAttemptBudget(1),90_000);
 assert.equal(uploadAttemptBudget(12*MiB),222_000);
 assert.equal(uploadAttemptBudget(UPLOAD_MAX_FILE_BYTES),1_800_000);
 assert.equal(uploadPreparationBudget([]),240_000);
 assert.equal(uploadPreparationBudget([12*MiB]),769_000);
 assert.equal(uploadPreparationBudget([1,1,1,1,1,1,1,1,1,1,1,1,1,1]),3_600_000);
});

test('weak transport lowers future uploads to one without aborting an in-flight upload, then two successes restore two',async()=>{
 const clock=controlledClock();
 const scheduler=createLibTVUploadScheduler({...clock,spacingMs:0});
 const launches=[],first=deferred(),second=deferred(),third=deferred(),fourth=deferred(),fifth=deferred();
 const job=(name,hold,scope='account/space')=>scheduler.run({scope,bytes:1,upload:({attempt,signal})=>{
  launches.push(name+'/'+attempt);
  assert.equal(signal.aborted,false);
  return hold.promise;
 }});
 const a=job('a',first),b=job('b',second),c=job('c',third),d=job('d',fourth),e=job('e',fifth);
 await clock.flush();assert.deepEqual(launches,['a/1','b/1']);
 first.reject(failure('ECONNRESET',{routeHint:{mode:'direct'}}));await clock.flush();
 assert.deepEqual(launches,['a/1','b/1']);
 second.resolve();await clock.flush();assert.deepEqual(launches,['a/1','b/1','c/1']);
 third.resolve();await clock.flush();assert.deepEqual(launches,['a/1','b/1','c/1','d/1','e/1']);
 fourth.resolve();fifth.resolve();
 // The mock for a deliberately returns the same rejected promise on both retries.
 const failed=assert.rejects(a,{networkCode:'ECONNRESET'});
 await clock.advance(13_000);
 await failed;await Promise.all([b,c,d,e]);
 assert.deepEqual(launches.slice(-2),['a/2','a/3']);
});

test('429 holds only the affected account and space while another scope can use both upload slots',async()=>{
 const clock=controlledClock();
 const scheduler=createLibTVUploadScheduler({...clock,spacingMs:0});
 const launches=[],lock=deferred();
 const limited=scheduler.run({scope:'A/space-1',bytes:1,upload:({attempt})=>{
  launches.push('limited/'+attempt);
  if(attempt===1)throw failure('HTTP_429');
 }});
 await clock.flush();
 const waiting=scheduler.run({scope:'A/space-1',bytes:1,upload:()=>launches.push('same scope')});
 const next=scope=>scheduler.run({scope,bytes:1,upload:async()=>{launches.push(scope);await lock.promise;}});
 const b=next('B/space-1'),c=next('A/space-2');
 await clock.flush();assert.deepEqual(launches,['limited/1','B/space-1','A/space-2']);
 lock.resolve();await Promise.all([b,c]);
 await clock.advance(9_999);assert.equal(launches.length,3);
 await clock.advance(1);await Promise.all([waiting,limited]);
 assert.deepEqual(launches.slice(3),['same scope','limited/2']);
});

test('an attempt starts its own timer at a seat and all retries use the same 30-minute budget',async()=>{
 const clock=controlledClock();
 const scheduler=createLibTVUploadScheduler({...clock,spacingMs:0});
 const gates=[deferred(),deferred()];
 const holders=gates.map(gate=>scheduler.run({scope:'other',bytes:UPLOAD_MAX_FILE_BYTES,upload:()=>gate.promise}));
 const attempts=[];
 const job=scheduler.run({scope:'other',bytes:32*1024*1024,upload:({attempt,signal,timeoutMs,queuedMs})=>{
  attempts.push({at:clock.now(),attempt,timeoutMs,queuedMs});
  return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
 }});
 const failed=assert.rejects(job,{networkCode:'ETIMEDOUT'});
 await clock.advance(60_000);assert.deepEqual(attempts,[]);
 gates.forEach(gate=>gate.resolve());await clock.flush();
 assert.deepEqual(attempts[0],{at:60_000,attempt:1,timeoutMs:542_000,queuedMs:60_000});
 await clock.advance(1_740_000);
 await failed;await Promise.all(holders);
 assert.deepEqual(attempts.map(row=>row.attempt),[1,2,3]);
 assert.ok(attempts.at(-1).at+attempts.at(-1).timeoutMs<=1_800_000);
});

test('certificate, authentication and cancelled attempts leave both upload seats available',async()=>{
 const clock=controlledClock();
 const scheduler=createLibTVUploadScheduler({...clock,spacingMs:0});
 const certificate=failure('ERR_TLS_CERT_ALTNAME_INVALID');
 await assert.rejects(scheduler.run({scope:'same',bytes:1,upload(){throw certificate;}}),{networkCode:'ERR_TLS_CERT_ALTNAME_INVALID'});
 await assert.rejects(scheduler.run({scope:'same',bytes:1,upload(){throw failure('HTTP_403');}}),{networkCode:'HTTP_403'});
 const controller=new AbortController(),late=deferred();
 const active=scheduler.run({scope:'same',bytes:1,signal:controller.signal,upload:()=>late.promise});
 const aborted=assert.rejects(active,{name:'AbortError'});
 await clock.flush();controller.abort();late.reject(controller.signal.reason);await aborted;
 const gate=deferred(),seen=[];
 const pair=['a','b'].map(letter=>scheduler.run({scope:'same',bytes:1,upload:()=>{seen.push(letter);return gate.promise;}}));
 await clock.flush();assert.deepEqual(seen,['a','b']);
 gate.resolve();await Promise.all(pair);
});

test('cancellation clears waiting/backoff and the upload route hint follows only its own retry',async()=>{
 const clock=controlledClock();
 const scheduler=createLibTVUploadScheduler({...clock,spacingMs:0});
 const controller=new AbortController(),hint={mode:'system-proxy',protocol:'http'};
 const events=[];
 const a=scheduler.run({scope:'same',bytes:1,signal:controller.signal,upload:({attempt,retryRoute})=>{
  events.push([attempt,retryRoute]);throw failure('FETCH_FAILED',{routeHint:hint});
 }});
 const aborted=assert.rejects(a,{name:'AbortError'});
 await clock.advance(3_000);assert.deepEqual(events,[[1,undefined],[2,hint]]);
 controller.abort();await aborted;await clock.advance(20_000);
 assert.equal(events.length,2);
});

test('cooldown restores the second seat and a cancelled queued attempt never touches transport',async()=>{
 const clock=controlledClock();
 const scheduler=createLibTVUploadScheduler({...clock,spacingMs:0});
 await assert.rejects(scheduler.run({scope:'same',bytes:1,maxAttempts:1,
  upload(){throw failure('FETCH_FAILED');}}),{networkCode:'FETCH_FAILED'});
 const held=deferred(),started=[];
 const keep=who=>{started.push(who);return held.promise;};
 const one=scheduler.run({scope:'same',bytes:1,upload:()=>keep('active')});
 const signal=new AbortController();
 const queued=scheduler.run({scope:'same',bytes:1,signal:signal.signal,upload:()=>keep('cancelled')});
 const cancelled=assert.rejects(queued,{name:'AbortError'});
 await clock.flush();assert.deepEqual(started,['active']);
 signal.abort();await cancelled;
 const two=scheduler.run({scope:'same',bytes:1,upload:()=>keep('after cooldown')});
 await clock.advance(44_999);assert.deepEqual(started,['active']);
 await clock.advance(1);assert.deepEqual(started,['active','after cooldown']);
 held.resolve();await Promise.all([one,two]);
});
