const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const ZIP=require('jszip');
const {downloadResult,downloadDiagnostic}=require('./libtv-download.cjs');
const {libtvResultURLs,cliFailure}=require('./libtv-service.cjs');
const {createGenerationJobs}=require('./generation-jobs.cjs');
const {failure}=require('./libtv-network-error.cjs');
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
const member='当前账号是会员，下载物不带社区水印，与 --watermark true 不一致：请改传 --watermark false。';
const free='当前账号不是会员，下载物会带社区水印，与 --watermark false 不一致：请改传 --watermark true，或开通会员后重试。';
function isolated(t) {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-download-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 return root;
}
function receipt(root,command,extra={}){
 return downloadResult({task:{id:'receipt-1',kind:'image',libtvNodeId:'node',libtvProjectId:'project',libtvIdentity:'account-original'},destDir:root,signal:new AbortController().signal,
  command,retryDelays:[1,2],attemptTimeout:5000,...extra});
}
test('exact 1.2.0 membership declaration negotiates once, never on an unknown or changing identity',async t=>{
 const root=isolated(t);
 for(const scenario of ['free','member','unknown','changed']){
  const assertions=[];
  const work=receipt(root,async args=>{
   assert.equal(args[0],'download');assert.equal(args.includes('--run'),false);
   assert.ok(args.includes('--watermark'));
   const mark=args[args.indexOf('--watermark')+1];assertions.push(mark);
   if(scenario==='unknown')throw cliFailure('读取会员态失败：会员态查询失败（code 892）\n无法确认账号会员态，已中止：--watermark 需要与会员态核对后才能下载，请稍后重试。','download');
   if(scenario!=='free'&&mark==='true')throw cliFailure(member,'download');
   if(scenario==='changed')throw cliFailure(free,'download');
   fs.writeFileSync(path.join(args.at(-1),'image.png'),image);
  });
  if(scenario==='unknown'||scenario==='changed')await assert.rejects(work,scenario==='unknown'?/会员态.*892/:/不是会员/);
  else assert.equal(!!(await work).watermarkNotice,scenario==='free');
  assert.deepEqual(assertions,scenario==='free'||scenario==='unknown'?['true']:['true','false']);
 }
});
test('a temporarily unready node and interrupted download retry in clean directories and ZIP order is stable',async t=>{
 let calls=0;const root=isolated(t);
 const result=await receipt(root,async args=>{
  const directory=args.at(-1);
  if(++calls===1)throw downloadDiagnostic('该节点（及组内子节点）没有可下载的资源（图片/视频/音频/脚本/文本）');
  if(calls===2){fs.writeFileSync(path.join(directory,'partial.png'),'truncated');throw failure('ECONNRESET');}
  const zip=new ZIP();zip.file('多图_10.png',Buffer.concat([image,Buffer.from('10')]));zip.file('多图_2.png',image);
  fs.writeFileSync(path.join(directory,'results.zip'),await zip.generateAsync({type:'nodebuffer'}));
 });
 assert.equal(calls,3);assert.equal(result.files.length,2);assert.deepEqual(fs.readFileSync(result.filePath),image);
 assert.equal(fs.readdirSync(path.join(root,'libtv-receipt-1')).length,1);
});
test('a newly issued result URL may briefly return 404; unrelated account failures stay terminal',()=>{
 assert.equal(cliFailure('下载失败 HTTP 404: https://fixture.invalid/signed','download').code,'LIBTV_RESULT_PENDING');
 assert.equal(cliFailure('HTTP 404','account').retryable,false);
});
test('text named image.png is rejected and never published as an asset',async t=>{
 await assert.rejects(receipt(isolated(t),async args=>fs.writeFileSync(path.join(args.at(-1),'image.png'),'HTML error')),/有效图片/);
});
test('node detail, multiple exact matches and numeric completion status are scoped to the original key',()=>{
 assert.deepEqual(libtvResultURLs({matches:[{nodeKey:'other',data:{url:['https://fixture.invalid/wrong']}},{nodeKey:'original',data:{url:['https://fixture.invalid/ok']}}]},'original'),['https://fixture.invalid/ok']);
});
test('explicit original-node refresh completes a live paid waiter once and late run failure cannot overwrite recovered media',async t=>{
 const root=isolated(t),run=Promise.withResolvers(),downloadGate=Promise.withResolvers();
 let starts=0,downloads=0,queries=0;
 const jobs=createGenerationJobs(root,{libtvService:{
  prepare:async()=>({jobId:'node',libtvNodeId:'node',libtvProjectId:'canvas'}),
  run:async(_id,_job,{beforeRun})=>{beforeRun();starts++;return run.promise;},
  query:async()=>{queries++;return{matches:[{nodeKey:'other',data:{taskInfo:{status:3}}},{nodeKey:'node',data:{taskInfo:{status:2}}}]};},
  download:async()=>{downloads++;await downloadGate.promise;return{filePath:path.join(root,'pic.png'),watermarkNotice:'社区水印'};},
 }});
 const job=await jobs.submit({provider:'libtv',kind:'image',model:'image',prompt:'synthetic',accountId:'u'});
 const waiting=jobs.waitForCompletion(job.id);
 const active=()=>jobs.refresh({id:job.id,manual:true,accountId:'u'});
 const pending=[active(),active()];
 await new Promise(r=>setImmediate(r));assert.equal(downloads,1);
 downloadGate.resolve();await Promise.all(pending);
 assert.equal((await waiting).status,'success');
 run.reject(Error('late poll failure'));
 await new Promise(r=>setImmediate(r));
 assert.equal(jobs.list()[0].warning,'社区水印');
 assert.deepEqual([starts,queries,downloads],[1,1,1]);
});

test('localizing an existing linked video verifies ownership before every cache hit and coalesces concurrent downloads',async t=>{
 const root=isolated(t),file=path.join(root,'local.mp4');
 const job={id:'linked',kind:'video',provider:'libtv',status:'success',storage:'link',url:'https://example.invalid/v.mp4',
  referenceAccountId:'alice',libtvIdentity:'scope',libtvNodeId:'original',libtvProjectId:'canvas'};
 fs.writeFileSync(path.join(root,'generation-jobs.json'),JSON.stringify([job]));
 let downloads=0,claims=0,identity='scope';const gate=Promise.withResolvers(),started=Promise.withResolvers();
 const jobs=createGenerationJobs(root,{libtvService:{
  claim:async()=>{claims++;return{libtvIdentity:identity};},
  download:async()=>{downloads++;started.resolve();await gate.promise;fs.copyFileSync(path.join(__dirname,'fixtures/preview-seek.mp4'),file);
   return{filePath:file,files:[file],watermarkNotice:'非会员带水印'};},
 }});
 const localize=owner=>jobs.localizeLibTV({id:'linked',accountId:owner});
 const first=localize('alice');await started.promise;
 await assert.rejects(localize('other'),/原行舟账号/);
 const another=localize('alice');gate.resolve();
 for(const receipt of await Promise.all([first,another])){
  assert.equal(receipt.filePath,file);assert.equal(receipt.storage,'link');assert.equal(receipt.url,job.url);
 }
 assert.equal((await localize('alice')).filePath,file);assert.equal(downloads,1);assert.equal(claims,3);
 identity='different';await assert.rejects(localize('alice'),/原 LibTV 账号与空间/);
});

test('a large original-canvas query gets its own per-attempt time budget in each network mode',async t=>{
 const {createLibTVService}=require('./libtv-service.cjs');
 const root=isolated(t),hash=require('node:crypto').createHash('sha256').update('fixture-user').digest('hex').slice(0,32);
 const ownerDir=path.join(root,'accounts',hash);
 fs.mkdirSync(ownerDir,{recursive:true});fs.writeFileSync(path.join(ownerDir,'credentials.enc'),'{}');
 const service=createLibTVService({root,safeStorage:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()},
  readAttemptTimeout:10,queryAttemptTimeout:250,retryDelays:[],ensureBinary:async()=>'/synthetic',
  runCLI:async(args,{signal})=>{
   if(args[0]==='account')return{user:{uuid:'a'},activeAccount:{accountId:12},teamId:0};
   assert.deepEqual(args,['node','original','-p','canvas']);
   await require('node:timers/promises').setTimeout(50,undefined,{signal});
   return{nodeKey:'original',data:{taskInfo:{status:2}}};
  }});
 t.after(()=>service.close());
 for(const mode of ['direct','system','custom']){
  await service.saveNetworkSettings({mode,proxyUrl:'socks5://localhost:7897'});
  const status=await service.status('fixture-user');
  const task={id:'recovery',libtvOwnerKey:status.ownerKey,libtvIdentity:status.identity,libtvNodeId:'original',libtvProjectId:'canvas'};
  assert.equal((await service.query('fixture-user',task)).nodeKey,'original');
 }
});
test('an indefinitely stalled read-only download has a bounded timeout and retry budget',async t=>{
 const keepAlive=setInterval(()=>{},200);
 const root=isolated(t);let calls=0;
 try{
  await assert.rejects(receipt(root,async (_,{signal})=>{
   calls++;await require('node:timers/promises').setTimeout(30000,null,{signal});
  },{attemptTimeout:8,retryDelays:[1]}),e=>e.networkCode==='ETIMEDOUT');
  assert.equal(calls,2);
 }finally{clearInterval(keepAlive);}
});
