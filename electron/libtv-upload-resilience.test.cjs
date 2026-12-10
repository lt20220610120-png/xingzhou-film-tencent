const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {once,EventEmitter}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {createLibTVService,cliFailure}=require('./libtv-service.cjs');
const {uploadAttemptBudget,UPLOAD_PREPARATION_MAX_MS}=require('./libtv-upload-scheduler.cjs');
const {writeSyntheticPNG,writeSyntheticWAV,controlledUploadClock}=require('../scripts/fixtures/libtv-upload-test-media.cjs');

function fixture(t,{onAccount,onProject,onUpload,onRun,uploadClock,uploadRetryDelays=[20,40],reuseAcrossShots=false}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-resilient-'));
 const owner=crypto.createHash('sha256').update('fixture').digest('hex').slice(0,32);
 const accountDir=path.join(root,'accounts',owner);
 fs.mkdirSync(accountDir,{recursive:true});
 const safeStorage={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:buffer=>buffer.toString()};
 fs.writeFileSync(path.join(accountDir,'credentials.enc'),'{}');
 const events=new EventEmitter(),reads=[],uploads=[],runs=[],nodes=[],invalidations=[];
 const network={
  environment:async()=>({env:{}}),
  invalidate:hint=>{invalidations.push(hint);events.emit('invalidated');},
  close:async()=>{},
 };
 const runCLI=async(args,{signal})=>{
  if(args[0]==='account'){
   reads.push(performance.now());
   await onAccount?.(signal);
   return {user:{uuid:'fixture-user'},activeAccount:{accountId:1}};
  }
  if(args[0]==='model')return {modelKey:'sample',modelName:'示例',schema:{properties:{modeType:{items:{mixed2video:[0,8]}},count:[1],ratio:{enum:['16:9']}},config:{settings:['ratio']}}};
  if(args[0]==='project'){
   await onProject?.();
   return {projectUuid:'fixture-canvas'};
  }
  if(args[0]==='upload'){const [_,label]=args;uploads.push(label);events.emit('upload',label);await onUpload?.(label,signal,events);return {nodeKey:label};}
  if(args.includes('--run')){runs.push(args);return onRun?.()||{};}
  if(args[1]==='create'){nodes.push(args);return {newNodeKey:'generated-node'};}
  return {projectUuid:'fixture-canvas',nodeKey:args[1]};
 };
 const service=createLibTVService({root,safeStorage,network,runCLI,uploadClock,uploadRetryDelays,reuseAcrossShots,ensureBinary:async()=>'/fixture'});
 t.after(async()=>{await service.close();fs.rmSync(root,{recursive:true,force:true});});
 const references=[
  ...Array.from({length:6},(_,i)=>({kind:'image',filePath:writeSyntheticPNG(path.join(root,'image-'+i+'.png'),i)})),
  {kind:'audio',name:'角色甲',filePath:writeSyntheticWAV(path.join(root,'first.wav'),1)},
  {kind:'audio',name:'角色乙',filePath:writeSyntheticWAV(path.join(root,'second.wav'),2)},
 ];
 return {service,reads,uploads,runs,nodes,invalidations,references,events,accountDir,
  prepare:(signal,options={})=>service.prepare('fixture',{libtvOwnerKey:owner,kind:'video',model:'sample',prompt:'@image1 @audio2',references,signal,...options})};
}

test('six image and two audio uploads recover individually from reset, bare fetch failure, and proxy 502; paid run stays single-shot',async t=>{
 const remaining=new Map([
  ['参考-3',['ECONNRESET']],['参考-6',['TypeError: fetch failed']],['参考-8',['Proxy response (502) !== 200 when HTTP Tunneling','request fail: 503']],
 ]);
 const f=fixture(t,{onUpload(label){const failure=remaining.get(label)?.shift();if(failure)throw cliFailure(failure,'upload');},
  onRun(){throw cliFailure('TypeError: fetch failed','node');}});
 const task=await f.prepare();
 assert.equal(task.libtvNodeId,'generated-node');
 assert.deepEqual(Array.from({length:8},(_,index)=>f.uploads.filter(label=>label==='参考-'+(index+1)).length),[1,1,2,1,1,2,1,3]);
 assert.equal(f.nodes.length,1);
 assert.deepEqual(f.nodes[0].filter((_,i,args)=>args[i-1]==='--left'),Array.from({length:8},(_,i)=>'参考-'+(i+1)));
 assert.equal(f.runs.length,0);
 await assert.rejects(f.service.run('fixture',task),/提交生成/);
 assert.equal(f.runs.length,1);
});

test('a persistent failure shows a sanitized network category and bounded attempt count',async t=>{
 const f=fixture(t,{onUpload(label){
  if(label==='参考-8')throw cliFailure("Fetch failed, code: ECONNRESET, host: 'libtv-resource-prod.oss-accelerate.aliyuncs.com' https://hidden.invalid/a?token=redact", 'upload');
 }});
 await assert.rejects(f.prepare(),error=>error.beforeSubmission===true&&/@audio2.*未提交生成.*连接被重置/.test(error.message)
  &&/ECONNRESET/.test(error.message)&&/3/.test(error.message)&&!/token|redact|hidden.invalid/.test(error.message));
 assert.equal(f.uploads.filter(label=>label==='参考-8').length,3);
 assert.equal(f.nodes.length,0);assert.equal(f.runs.length,0);
});

test('authorization, invalid certificate, and a missing local file fail without retrying reference uploads',async t=>{
 for(const reason of ['request fail: 403','fetch failed: ERR_TLS_CERT_ALTNAME_INVALID','ENOENT']){
  const f=fixture(t,{onUpload(){throw cliFailure(reason,'upload');}});
  await assert.rejects(f.prepare(),error=>error.beforeSubmission===true);
  assert.ok(f.uploads.length<=2,reason);
  assert.equal(new Set(f.uploads).size,f.uploads.length,reason);
 }
});

test('external cancel and service shutdown abort upload backoff without another command or plaintext credential',async t=>{
 for(const cancel of ['external','close']){
  const f=fixture(t,{onUpload(){throw cliFailure('ETIMEDOUT','upload');}}), controller=new AbortController();
  const invalidated=once(f.events,'invalidated');
  const observed=assert.rejects(f.prepare(controller.signal),error=>error.beforeSubmission===true&&/停止|取消/.test(error.message));
  await invalidated;
  if(cancel==='external')controller.abort();
  else await f.service.close();
  const outcome=await Promise.race([observed.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),150))]);
  assert.equal(outcome,true,'abort must interrupt backoff');
  assert.ok(f.uploads.length<=2);
  assert.equal(new Set(f.uploads).size,f.uploads.length);
  assert.equal(fs.existsSync(path.join(f.accountDir,'credentials.json')),false);
 }
});

test('account verification and reference upload can cross a five-second network disruption',async t=>{
 function outage(reason){
  const attempts=[];
  return {attempts,fail(){
   attempts.push(performance.now());
   if(attempts.at(-1)-attempts[0]<5000)throw cliFailure(reason,'test');
  }};
 }
 const read=outage('ETIMEDOUT'),upload=outage('TypeError: fetch failed');
 const checking=fixture(t,{onAccount:read.fail});
 const uploading=fixture(t,{uploadRetryDelays:[1500,4400],onUpload(label){if(label==='参考-1')upload.fail();}});
 await Promise.all([checking.prepare(),uploading.prepare()]);
 for(const outage of [read,upload]){
  const [first,second,third]=outage.attempts;
  assert.equal(outage.attempts.length,3);
  assert.ok(second-first>=1350,'do not immediately consume the second attempt');
  assert.ok(third-second>=3800,'allow a longer pause before the last attempt');
 }
 assert.deepEqual([checking.runs.length,uploading.runs.length],[0,0]);
});

test('cancelling during account verification backoff prevents more reads or preparation',async t=>{
 const f=fixture(t,{onAccount(){throw cliFailure('ETIMEDOUT','account');}});
 const controller=new AbortController(),retrying=once(f.events,'invalidated');
 const outcome=assert.rejects(f.prepare(controller.signal),error=>error.beforeSubmission&&/停止/.test(error.message));
 await retrying;
 controller.abort();
 assert.equal(await Promise.race([outcome.then(()=>true),delay(150,false)]),true);
 assert.equal(f.reads.length,1);
 assert.deepEqual([f.uploads.length,f.nodes.length,f.runs.length],[0,0,0]);
 assert.equal(fs.existsSync(path.join(f.accountDir,'credentials.json')),false);
});

test('an attempt deadline interrupts a real reference command and all three attempts leave the paid command untouched',async t=>{
 const clock=controlledUploadClock(),timeouts=[Promise.withResolvers(),Promise.withResolvers(),Promise.withResolvers()];
 let seen=0;
 const f=fixture(t,{uploadClock:clock,uploadRetryDelays:[3_000,10_000],async onUpload(_label,signal){
  const item=timeouts[seen++];
  try{await delay(15_000,undefined,{signal});}finally{item.resolve();}
 }});
 const image=f.references[0],attemptMs=uploadAttemptBudget(fs.statSync(image.filePath).size);
 const started=once(f.events,'upload');
 const failure=assert.rejects(f.prepare(undefined,{references:[image],prompt:'@image1'}),error=>error.beforeSubmission&&/@image1.*ETIMEDOUT/.test(error.message));
 await started;
 for(const [index,backoff] of [3_000,10_000,0].entries()){
  const next=backoff&&once(f.events,'upload');
  await clock.advance(attemptMs);
  await timeouts[index].promise;
  if(backoff){await clock.advance(backoff);await next;}
 }
 await failure;
 assert.equal(f.uploads.length,3);
 assert.deepEqual([f.nodes.length,f.runs.length],[0,0]);
 assert.equal(fs.existsSync(path.join(f.accountDir,'credentials.json')),false);
});

test('the preparation deadline stops a stalled preflight without touching the paid command',async t=>{
 const clock=controlledUploadClock(),entered=Promise.withResolvers();
 const f=fixture(t,{uploadClock:clock,async onAccount(signal){entered.resolve();await delay(15_000,undefined,{signal});}});
 const failure=assert.rejects(f.prepare(),error=>error.beforeSubmission&&/准备超时.*未提交生成/.test(error.message));
 await entered.promise;
 await clock.advance(UPLOAD_PREPARATION_MAX_MS);
 await failure;
 assert.equal(f.reads.length,1);
 assert.deepEqual([f.uploads.length,f.nodes.length,f.runs.length],[0,0,0]);
});

test('a verified option reuses identical WAV bytes across shots while retaining two independent generated nodes',async t=>{
 const f=fixture(t,{reuseAcrossShots:true});
 const original=f.references[6],same={...original,name:'相同采样异名'};
 await f.prepare(undefined,{id:'audio-first',references:[original],prompt:'@audio1'});
 await f.prepare(undefined,{id:'audio-second',references:[same],prompt:'@audio1'});
 assert.deepEqual(f.uploads,['参考-1']);
 assert.equal(f.nodes.length,2);
 assert.notEqual(f.nodes[0][2],f.nodes[1][2]);
 assert.deepEqual(f.nodes.map(args=>args[args.indexOf('--left')+1]),['参考-1','参考-1']);
 assert.equal(f.runs.length,0);
});

test('cancelling while another preparation is creating the canvas does not wait for that request',async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const f=fixture(t,{onProject(){entered.resolve();return release.promise;}});
 const first=f.prepare();
 await entered.promise;
 const controller=new AbortController();
 const second=assert.rejects(f.prepare(controller.signal),error=>error.beforeSubmission&&/停止/.test(error.message));
 try{
  await delay(20);
  controller.abort();
  assert.equal(await Promise.race([second.then(()=>true),delay(150,false)]),true);
 }finally{
  release.resolve();
  await Promise.all([first,second]);
 }
 assert.deepEqual([f.uploads.length,f.nodes.length,f.runs.length],[8,1,0]);
});

test('earlier successful HTTP diagnostics do not hide a later bare fetch failure',()=>{
 const generic=cliFailure('model HTTP 200\nHTTP 302\nTypeError: fetch failed','upload');
 assert.equal(generic.networkCode,'FETCH_FAILED');
 assert.equal(generic.retryable,true);
});
