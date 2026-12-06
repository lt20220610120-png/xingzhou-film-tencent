const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createGenerationJobs}=require('./generation-jobs.cjs');
global.fetch=async()=>{throw Error('Test forbids production network calls');};
test('preparing LibTV references has no node to poll and is kept separate from official generation failure',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-receipt-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.writeFileSync(path.join(dir,'generation-jobs.json'),JSON.stringify([
  {id:'preparing',provider:'libtv',status:'submitting',kind:'video'},
  {id:'sent',provider:'libtv',status:'submitted',kind:'video',libtvNodeId:'n',libtvProjectId:'p'},
 ]));
 let reads=0;
 const jobs=createGenerationJobs(dir,{libtvService:{query:async()=>{
  reads++;return{data:{taskInfo:{status:'3',failedReason:'模型拒绝该请求 https://example.test/file?token=private Bearer hidden123'}}};
 }}});
 assert.equal((await jobs.refresh({id:'preparing'})).status,'submitting');
 assert.equal(reads,0);
 const failed=await jobs.refresh({id:'sent'});
 assert.equal(failed.status,'failed');
 assert.match(failed.error,/LibTV 生成失败 · 模型拒绝该请求/);
 assert.doesNotMatch(failed.error,/https:|private|hidden123/);
 assert.equal(reads,1);
});
test('official query taskInfo numeric failure is terminal and never downloads placeholders',async()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-status-'));fs.writeFileSync(path.join(dir,'generation-jobs.json'),JSON.stringify([{id:'j',provider:'libtv',status:'submitted',kind:'video',libtvNodeId:'n',libtvProjectId:'p'}]));const jobs=createGenerationJobs(dir,{libtvService:{query:async()=>({nodeKey:'n',data:{taskInfo:{loading:false,status:3,failedReason:'model failed'},url:[]}}),download:async()=>{throw Error('must not download failed');}}});assert.equal((await jobs.refresh({id:'j',accountId:'user'})).status,'failed');});
const input={provider:'libtv',kind:'video',endpoint:'https://www.liblib.tv',model:'video',prompt:'隔离测试',accountId:'fixture',projectId:'p',shotId:'s'};
test('a preparing LibTV request is visible only to internal batch dedupe, and a reference failure preserves historical rows',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-hidden-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const historical={id:'older',provider:'libtv',status:'failed',submissionAttempted:false,kind:'video'};
 fs.writeFileSync(path.join(dir,'generation-jobs.json'),JSON.stringify([historical]));
 const started=Promise.withResolvers(),prepare=Promise.withResolvers();
 const service={prepare:()=>{started.resolve();return prepare.promise;},run:async()=>assert.fail('paid run must not start')};
 const jobs=createGenerationJobs(dir,{libtvService:service});
 const requesting=jobs.submit(input);
 await started.promise;
 assert.deepEqual(jobs.list(),[historical]);
 assert.equal(jobs.list({includePreparing:true})[0].status,'submitting');
 await assert.rejects(jobs.submit(input),/正在准备/);
 const reason=Object.assign(Error('@audio2 上传参考素材失败（ECONNRESET） https://upload.example.invalid/path?token=root-private\nCookie: sid=fixture-session'),{code:'LIBTV_NETWORK'});
 prepare.reject(reason);
 await assert.rejects(requesting,error=>{
  assert.match(error.message,/@audio2 上传参考素材失败（ECONNRESET）/);
  assert.doesNotMatch(error.message,/upload\.example|root-private|fixture-session/);
  assert.equal(error.cause,undefined);
  return error.beforeSubmission&&error.code==='LIBTV_NETWORK';
 });
 assert.deepEqual(jobs.list({includePreparing:true}),[historical]);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'generation-jobs.json'),'utf8')),[historical]);
});
test('a LibTV run preflight failure retains the original built node and its reason',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-run-gate-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const jobs=createGenerationJobs(dir,{libtvService:{
  prepare:async()=>({jobId:'node',libtvNodeId:'node',libtvProjectId:'canvas'}),
  run:async()=>{throw Error('读取账号失败（TLS_TIMEOUT）');},
 }});
 const job=await jobs.submit(input);
 assert.equal(job.remoteStatus,'awaiting-confirmation');
 assert.equal(job.libtvNodeId,'node');
 assert.equal(job.submissionAttempted,false);
 assert.match(job.warning,/读取账号失败/);
 assert.equal(jobs.list().length,1);
});
test('LibTV reports launch verification while the official run is pending and preserves project association',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-jobs-'));let finish,runs=0,downloads=0;
 const service={prepare:async()=>({jobId:'n',libtvNodeId:'n',libtvProjectId:'p',libtvOwnerKey:'o',libtvIdentity:'identity'}),run:async(_account,_task,{beforeRun})=>{beforeRun();runs++;return await new Promise(r=>finish=r);},download:async()=>{downloads++;const filePath=path.join(dir,'done.mp4');fs.writeFileSync(filePath,'video');return{filePath,files:[filePath]};},query:async()=>({data:{url:['https://cdn/result.mp4']}})};
 const jobs=createGenerationJobs(dir,{libtvService:service});const j=await jobs.submit({autoDownload:true,provider:'libtv',kind:'video',endpoint:'https://www.liblib.tv',model:'v',prompt:'x',accountId:'user',projectId:'collab',shotId:'shot'});
 assert.equal(j.status,'submitting');assert.equal(j.remoteStatus,'verifying-start');assert.equal(j.projectId,'collab');assert.equal(JSON.stringify(j).includes('accountId'),false);assert.equal(runs,1);
 assert.equal(downloads,0,'no download before the result is available');
 finish({});await new Promise(r=>setImmediate(r));assert.equal(jobs.list()[0].status,'success');assert.equal(downloads,1);assert.equal(runs,1);
});
test('restarted LibTV job recovery queries and downloads original node without --run',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-recovery-'));fs.writeFileSync(path.join(dir,'generation-jobs.json'),JSON.stringify([{id:'j',provider:'libtv',status:'submitted',kind:'image',libtvNodeId:'n',libtvProjectId:'p'}]));let runs=0;
 const service={query:async()=>({nodes:[{nodeKey:'n',data:{url:['https://cdn/x.png']}}]}),run:async()=>runs++,download:async()=>({filePath:path.join(dir,'x.png')})};const jobs=createGenerationJobs(dir,{libtvService:service});const result=await jobs.refresh({id:'j',accountId:'user'});assert.equal(result.status,'success');assert.equal(runs,0);
});
test('download failure leaves identity recoverable and a retry never resubmits generation',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-download-'));let fail=true,runs=0;const service={prepare:async()=>({libtvNodeId:'n',libtvProjectId:'p',jobId:'n'}),run:async(_account,_task,{beforeRun})=>{beforeRun();runs++;return{};},query:async()=>({data:{url:['https://cdn/x']}}),download:async()=>{if(fail)throw Error('下载失败');return{filePath:path.join(dir,'x.png')};}};const jobs=createGenerationJobs(dir,{libtvService:service});const j=await jobs.submit({autoDownload:true,provider:'libtv',kind:'image',endpoint:'https://www.liblib.tv',model:'m',prompt:'x',accountId:'user'});await new Promise(r=>setImmediate(r));assert.equal(jobs.list()[0].status,'downloading');fail=false;assert.equal((await jobs.refresh({id:j.id,accountId:'user'})).status,'success');assert.equal(runs,1);
});
test('restart does not mistake a newly created node placeholder for the paid result',async()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-placeholder-'));fs.writeFileSync(path.join(dir,'generation-jobs.json'),JSON.stringify([{id:'j',provider:'libtv',status:'submitted',kind:'image',libtvNodeId:'n',libtvProjectId:'p',libtvInitialUrls:['https://cdn/placeholder.png']}]));let downloads=0;const jobs=createGenerationJobs(dir,{libtvService:{query:async()=>({data:{url:['https://cdn/placeholder.png']}}),download:async()=>{downloads++;return{filePath:'wrong.png'};}}});assert.equal((await jobs.refresh({id:'j',accountId:'user'})).remoteStatus,'awaiting-confirmation');assert.equal(downloads,0);});

test('a scope change during provider preparation prevents the paid run itself',async()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-final-gate-'));let permitted=true,runs=0;const jobs=createGenerationJobs(dir,{beforeDispatch:async()=>{if(!permitted)throw Error('operator narrowed scope');},libtvService:{prepare:async()=>{permitted=false;return{jobId:'node',libtvNodeId:'node',libtvProjectId:'p'}},run:async()=>{runs++;return{};}}});await assert.rejects(jobs.submit({autoDownload:true,provider:'libtv',kind:'video',endpoint:'https://www.liblib.tv',model:'m',prompt:'test',accountId:'user'}),/operator narrowed scope/);assert.equal(runs,0);assert.deepEqual(jobs.list(),[]);fs.rmSync(dir,{recursive:true,force:true});});

test('a paid LibTV network failure only queries the original node during recovery',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-run-recovery-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 let prepares=0,runs=0,reads=0;
 const service={
  prepare:async()=>{prepares++;return {jobId:'original',libtvNodeId:'original',libtvProjectId:'canvas'};},
  run:async(_account,_task,{beforeRun})=>{beforeRun();runs++;throw Object.assign(Error('模拟提交连接重置'),{code:'LIBTV_NETWORK',networkCode:'ECONNRESET'});},
  download:async(_account,job)=>{assert.equal(job.libtvNodeId,'original');return {filePath:path.join(directory,'official.mp4')};},
  query:async(_account,job)=>{reads++;assert.equal(job.libtvNodeId,'original');return reads===1?{}:{data:{url:['https://cdn.example.invalid/result.mp4']}};},
 };
 const jobs=createGenerationJobs(directory,{libtvService:service});
 const job=await jobs.submit({provider:'libtv',kind:'video',endpoint:'https://www.liblib.tv',model:'video',prompt:'隔离测试',accountId:'fixture'});
 await assert.rejects(jobs.waitForCompletion(job.id),/模拟提交连接重置/);
 assert.equal(jobs.list()[0].remoteStatus,'awaiting-confirmation');
 const restarted=createGenerationJobs(directory,{libtvService:service});
 assert.equal((await restarted.refresh({id:job.id,accountId:'fixture'})).status,'success');
 assert.deepEqual({prepares,runs,reads},{prepares:1,runs:1,reads:2});
});

test('canvas-only submissions never run a node and recover its manually generated result after restart',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-draft-'));
 let runs=0,state='waiting',downloads=0;
 const service={
  prepare:async()=>({jobId:'node',libtvNodeId:'node',libtvProjectId:'canvas',libtvInitialUrls:['https://cdn/placeholder.mp4']}),
  run:async()=>{runs++;},
  query:async()=>({data:{taskInfo:{loading:state==='running',taskId:state==='running'?'original':undefined},url:[state==='done'?'https://cdn/generated.mp4':'https://cdn/placeholder.mp4']}}),
  download:async(_user,job)=>{assert.equal(job.libtvNodeId,'node');downloads++;return {filePath:path.join(dir,'generated.mp4')};},
 };
 try{
  const job=await createGenerationJobs(dir,{libtvService:service}).submit({autoDownload:true,provider:'libtv',kind:'video',endpoint:'https://www.liblib.tv',model:'m',prompt:'scene',libtvSubmissionMode:'canvas',accountId:'u'});
  assert.equal(job.remoteStatus,'awaiting-canvas');
  const restarted=createGenerationJobs(dir,{libtvService:service});
  const refresh=()=>restarted.refresh({id:job.id,accountId:'u'});
  assert.equal((await refresh()).remoteStatus,'awaiting-canvas');
  state='running';assert.equal((await refresh()).remoteStatus,'running');
  state='done';assert.equal((await refresh()).status,'success');
  assert.equal(downloads,1);assert.equal(runs,0);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('read-only refresh never starts a verified idle node, follows website transitions and downloads by node',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-follow-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const updates=[];
 fs.writeFileSync(path.join(dir,'generation-jobs.json'),JSON.stringify([{id:'job',provider:'libtv',kind:'image',status:'uncertain',
  remoteStatus:'awaiting-confirmation',libtvNodeId:'n',libtvProjectId:'p',libtvKnownUnsent:true}]));
 let remote,downloads=0;
 const jobs=createGenerationJobs(dir,{onLibTVUpdate:job=>updates.push(job.status+':'+job.remoteStatus),libtvService:{
  query:async(_user,job)=>{assert.equal(job.libtvNodeId,'n');return {nodeKey:'n',nodeType:'image',data:{params:{},url:[],...remote}};},
  run:async()=>assert.fail('a query must never start generation'),
  async download(){if(!downloads++)throw Object.assign(Error('等待水印服务'),{code:'LIBTV_RESULT_PENDING'});return {filePath:path.join(dir,'verified.png')};}
 }});
 const read=()=>jobs.refresh({id:'job',accountId:'fixture',manual:true});
 assert.equal((await read()).libtvIdleVerified,true);
 remote={taskInfo:{taskId:'original',status:0,loading:true,progressPercent:1}};
 assert.equal((await read()).remoteStatus,'queued');
 remote.taskInfo={taskId:'original',status:1,loading:true,progressPercent:35};
 assert.equal((await read()).libtvProgress,35);
 remote.taskInfo={taskId:'original',status:2,loading:false,progressPercent:100};
 const waiting=await read();
 assert.equal(waiting.status,'downloading');assert.match(waiting.warning,/官网已完成/);
 assert.equal((await read()).status,'success');
 assert.equal(downloads,2);
 assert.ok(updates.includes('success:success'));
});

test('a lost first read after node creation keeps the receipt for the zero-charge monitor',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-created-proof-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const jobs=createGenerationJobs(dir,{libtvService:{
  prepare:async(_owner,input)=>{
   input.onNodeCreated({libtvNodeId:'original',libtvProjectId:'canvas'});
   throw Error('模拟建点后首次读取断线');
  },
  async run(){assert.fail('failed first read cannot start generation');},
  async query(){return {nodeKey:'original',nodeType:'video',data:{params:{}}};}
 }});
 const receipt=await jobs.submit(input);
 assert.equal(receipt.libtvNodeId,'original');
 assert.equal(receipt.libtvKnownUnsent,true);
 assert.equal(receipt.remoteStatus,'awaiting-confirmation');
 assert.equal((await jobs.refresh({id:receipt.id,accountId:'fixture',manual:true})).libtvIdleVerified,true);
});

test('confirmation starts at dispatch, shares an active original-node read and retries weak evidence once',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-fast-confirm-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 t.mock.timers.enable({apis:['setTimeout']});
 const entered=Promise.withResolvers(),release=Promise.withResolvers(),firstRead=Promise.withResolvers();
 const queries=[],acks=[],updates=[];
 const manager=createGenerationJobs(dir,{onLibTVUpdate:job=>updates.push(job.remoteStatus),libtvService:{
  prepare:async()=>({libtvNodeId:'node',libtvProjectId:'canvas'}),
  run:async(_owner,job,options)=>{entered.resolve({job,options});return release.promise;},
  query:async(_owner,job,options)=>{
   queries.push([job.libtvLaunchAttemptId,options.verifyLaunch]);
   if(queries.length===1)return firstRead.promise;
   return {nodeKey:'node',data:{taskInfo:{status:0,taskId:'original'}}};
  },
  acknowledgeLaunch:(_owner,job)=>acks.push(job.libtvLaunchAttemptId),
 }});
 const submitting=manager.submit(input);
 const {job,options}=await entered.promise;
 assert.equal(job.remoteStatus,'waiting-send');
 assert.equal(job.submissionAttempted,false);
 assert.ok(job.libtvLaunchAttemptId);
 const refresh=()=>manager.refresh({id:job.id,accountId:input.accountId,manual:true});
 await refresh();
 t.mock.timers.tick(20000);
 assert.equal(queries.length,0);
 options.beforeRun();
 const sent=await submitting;
 assert.equal(sent.remoteStatus,'verifying-start');
 assert.equal(sent.submissionAttempted,true);
 t.mock.timers.tick(1499);
 assert.equal(queries.length,0);
 const manual=refresh();
 t.mock.timers.tick(1);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(queries.length,1);
 firstRead.resolve({nodeKey:'node',data:{taskInfo:{loading:true}}});
 await manual;
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(manager.list()[0].remoteStatus,'verifying-start');
 assert.deepEqual(acks,[]);
 t.mock.timers.tick(1999);
 assert.equal(queries.length,1);
 t.mock.timers.tick(1);
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(queries,[[job.libtvLaunchAttemptId,true],[job.libtvLaunchAttemptId,true]]);
 assert.deepEqual(acks,[job.libtvLaunchAttemptId]);
 assert.deepEqual(updates,['waiting-send','verifying-start','queued']);
 release.reject(Error('late connector failure'));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(manager.list()[0].remoteStatus,'queued');
});

test('restarting reads waiting, verifying and legacy launching receipts without replaying a paid command',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-launch-restart-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const states=['waiting-send','verifying-start','launching'];
 const rows=states.map((remoteStatus,index)=>({id:String(index),provider:'libtv',status:'submitting',kind:'image',
  remoteStatus,libtvNodeId:'n',libtvProjectId:'p',libtvKnownUnsent:index===0,submissionAttempted:index!==0}));
 fs.writeFileSync(path.join(dir,'generation-jobs.json'),JSON.stringify(rows));
 const manager=createGenerationJobs(dir,{libtvService:{
  query:async()=>({nodeKey:'n',nodeType:'image',data:{params:{}}}),
  run:()=>assert.fail('restart must only read originals'),
 }});
 for(const row of rows){
  const recovered=await manager.refresh({id:row.id,accountId:'owner'});
  assert.equal(recovered.remoteStatus,'awaiting-confirmation');
  assert.equal(recovered.libtvIdleVerified,row.libtvKnownUnsent);
 }
});

test('a read from an older attempt cannot confirm a later launch on the same node',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-stale-confirm-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'generation-jobs.json'),entered=Promise.withResolvers(),read=Promise.withResolvers();
 const row={id:'job',provider:'libtv',kind:'image',status:'submitting',remoteStatus:'verifying-start',
  libtvNodeId:'n',libtvProjectId:'p',libtvLaunchAttemptId:'previous'};
 fs.writeFileSync(file,JSON.stringify([row]));
 const manager=createGenerationJobs(dir,{libtvService:{
  query:()=>{entered.resolve();return read.promise;},
  acknowledgeLaunch:()=>assert.fail('must not acknowledge a stale attempt'),
 }});
 const refreshing=manager.refresh({id:row.id,accountId:'owner'});
 await entered.promise;
 fs.writeFileSync(file,JSON.stringify([{...row,libtvLaunchAttemptId:'current'}]));
 read.resolve({nodeKey:'n',data:{taskInfo:{status:1,taskId:'previous-job'}}});
 const result=await refreshing;
 assert.equal(result.remoteStatus,'verifying-start');
 assert.equal(result.libtvLaunchAttemptId,'current');
 assert.equal(result.libtvConfirmedStarted,undefined);
});

test('switching the desktop session after dispatch stops the scheduled confirmation',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-close-confirm-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 t.mock.timers.enable({apis:['setTimeout']});
 const session=new AbortController(),release=Promise.withResolvers();
 let reads=0;
 const manager=createGenerationJobs(dir,{libtvSessionSignal:()=>session.signal,libtvService:{
  prepare:async()=>({libtvNodeId:'n',libtvProjectId:'p'}),
  run:async(_owner,_job,{beforeRun})=>{beforeRun();return release.promise;},
  query:async()=>{reads++;return {};},
 }});
 const job=await manager.submit(input);
 session.abort();
 t.mock.timers.tick(6000);
 await new Promise(resolve=>setImmediate(resolve));
 release.resolve({});
 await assert.rejects(manager.waitForCompletion(job.id),/本地等待已停止/);
 assert.equal(reads,0);
 assert.equal(manager.list()[0].libtvKnownUnsent,false);
});

test('two inconclusive reads leave a live launch unacknowledged until its original node reports acceptance',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-uncertain-launch-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 t.mock.timers.enable({apis:['setTimeout']});
 const release=Promise.withResolvers(),acks=[];
 let attempts=0,reads=0,accepted=false;
 const manager=createGenerationJobs(dir,{libtvService:{
  prepare:async()=>({libtvNodeId:'n',libtvProjectId:'p'}),
  run:async(_owner,_job,{beforeRun})=>{attempts++;beforeRun();return release.promise;},
  query:async()=>{
   reads++;
   return {nodeKey:'n',nodeType:'video',data:accepted?{taskInfo:{taskId:'remote',status:1}}:{params:{}}};
  },
  acknowledgeLaunch:(_owner,job)=>acks.push(job.libtvLaunchAttemptId),
 }});
 const sent=await manager.submit(input);
 t.mock.timers.tick(1500);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(manager.list()[0].remoteStatus,'verifying-start');
 t.mock.timers.tick(2000);
 await new Promise(resolve=>setImmediate(resolve));
 const pending=manager.list()[0];
 assert.equal(pending.remoteStatus,'awaiting-confirmation');
 assert.equal(pending.status,'uncertain');
 assert.equal(pending.libtvKnownUnsent,false);
 assert.equal(pending.libtvIdleVerified,false);
 assert.equal(pending.submissionAttempted,true);
 assert.deepEqual(acks,[]);
 await manager.refresh({id:sent.id,accountId:input.accountId,startOriginal:true});
 t.mock.timers.tick(20000);
 assert.equal(reads,2);
 accepted=true;
 const running=await manager.refresh({id:sent.id,accountId:input.accountId});
 assert.equal(running.remoteStatus,'running');
 assert.equal(attempts,1);
 assert.deepEqual(acks,[sent.libtvLaunchAttemptId]);
 release.reject(Error('CLI closed after remote confirmation'));
 await new Promise(resolve=>setImmediate(resolve));
});
