import test from 'node:test';
import assert from 'node:assert/strict';
import {getArtModelQueue,requestArtModel} from './artModelQueue.js';
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
test('33 automatic requests use five actual slots, reserve the sixth for manual work and report the rest queued',async()=>{
 const hold=gate();let active=0,peak=0,calls=0;
 const api={aiChat:async()=>{calls++;active++;peak=Math.max(peak,active);await hold.promise;active--;return 'ok'}};
 const jobs=Array.from({length:33},()=>requestArtModel(api,{},{}));
 await new Promise(r=>setImmediate(r));const queue=getArtModelQueue(api);
 assert.equal(calls,5);assert.deepEqual(queue.status(),{active:5,queued:28,limit:6});
 const manual=requestArtModel(api,{},{manual:true});await new Promise(r=>setImmediate(r));assert.equal(calls,6);assert.equal(queue.status().queued,28);
 hold.resolve();await Promise.all([...jobs,manual]);assert.equal(peak,6);assert.equal(queue.status().active,0);
});
test('cancelled queued work does not call the API and cannot block an independent task',async()=>{
 const hold=gate(),job={cancelled:false};let calls=0;
 const api={aiChat:async()=>{calls++;await hold.promise}};
 const running=Array.from({length:5},()=>requestArtModel(api,{}));
 const cancelled=requestArtModel(api,{}, {job}).catch(e=>e);job.cancelled=true;
 const independent=requestArtModel(api,{}, {manual:true});hold.resolve();await Promise.all([...running,independent]);
 assert.match((await cancelled).message,/停止/);assert.equal(calls,6);
});

test('temporarily unavailable providers resume within four paced retries and keep a stable request id',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const replies=[{httpStatus:502,error:'WorkBuddy · 上游不可用'},{httpStatus:429,retryAfterMs:15000,error:'限流'},{code:'STREAM_INCOMPLETE',error:'连接断开',partialText:'未完整回包'}],started=[],progress=[];
 const api={aiChat:async p=>{started.push([Date.now(),p.taskId]);return replies.length?{ok:false,...replies.shift()}:{ok:true,output:'恢复正文'};}};
 const job={onModelRetry:status=>progress.push(status)};
 const request=requestArtModel(api,{taskId:'episode-6',resultEnvelope:true},{job});
 let settled=false;request.finally(()=>{settled=true;}).catch(()=>{});
 for(let i=0;i<90&&!settled;i++){await new Promise(r=>setImmediate(r));t.mock.timers.tick(500);}
 assert.equal((await request).output,'恢复正文');
 assert.equal(started.length,4);
 assert.ok(started.every(([,id])=>id==='episode-6'));
 assert.ok(started[1][0]-started[0][0]>=2000);
 assert.ok(started[2][0]-started[1][0]>=15000);
 assert.ok(started[3][0]-started[2][0]>=8000);
 assert.equal(progress.filter(Boolean).length,3);
});

test('persistent temporary failures reject after five calls, while permanent failures do not retry',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 for(const failure of [{httpStatus:502,error:'上游不可用'},...([400,401,403,404].map(httpStatus=>({httpStatus,error:'配置或鉴权故障'}))),{transportCode:'ECONNREFUSED',error:'WorkBuddy 未启动'}]){
  let calls=0;const provider={aiChat:async()=>{calls++;return {ok:false,...failure};}};
  const result=requestArtModel(provider,{resultEnvelope:true}).then(value=>value,error=>error);
  for(let i=0;i<16;i++){await new Promise(r=>setImmediate(r));t.mock.timers.tick(3000);}
  const final=await result;
  assert.match(final.message||final.error,new RegExp(failure.error));
  assert.equal(calls,failure.httpStatus===502?5:1);
  if(failure.httpStatus===502)assert.match(final.message,/4 次自动重试/);
 }
});

test('retrying tasks do not occupy slots and are paced when multiple failures recover together',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const seen=new Set(),retries=[];
 const api={aiChat:async p=>{
  if(p.taskId==='fresh')return 'available';
  if(seen.has(p.taskId)){retries.push(Date.now());return 'recovered';}
  seen.add(p.taskId);return {ok:false,httpStatus:503,error:'切号中'};
 }};
 const runs=Array.from({length:5},(_,i)=>requestArtModel(api,{taskId:'entry-'+i,resultEnvelope:true}));
 await new Promise(r=>setImmediate(r));
 assert.equal(await requestArtModel(api,{taskId:'fresh'}),'available');
 for(let i=0;i<55;i++){t.mock.timers.tick(100);await new Promise(r=>setImmediate(r));}
 assert.deepEqual(await Promise.all(runs),Array(5).fill('recovered'));
 assert.ok(retries.every((at,i)=>i===0||at-retries[i-1]>=600));
});

test('WorkBuddy native cooldown and outer retries share a budget and respect long Retry-After',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const attempts=[];
 const api={aiChat:async p=>{
  attempts.push(p.artAdmissionRetryBudget);
  return {ok:false,httpStatus:429,error:'模拟号池限流',artAdmissionRetries:Math.min(2,p.artAdmissionRetryBudget),retryAfterMs:180000};
 }};
 const result=requestArtModel(api,{taskId:'rate-limited'}).catch(error=>error);
 await new Promise(r=>setImmediate(r));
 t.mock.timers.tick(179999);await new Promise(r=>setImmediate(r));
 assert.deepEqual(attempts,[4]);
 t.mock.timers.tick(1);await new Promise(r=>setImmediate(r));
 assert.deepEqual(attempts,[4,1]);
 assert.match((await result).message,/4 次自动重试/);
});
