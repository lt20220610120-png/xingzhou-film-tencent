const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createLikeConnector,STRUCTURE}=require('./like-connector.cjs');
const MODEL='mock-seedance';
const model={id:MODEL,name:'Seedance 2.5',aspectRatios:['9:16'],resolutions:['480p'],durationByResolution:{'480p':Array.from({length:27},(_,i)=>4+i)},maxReferences:{image:4,audio:4,video:4,total:12}};
const project='https://www.ustori.com/projects/'+'a'.repeat(24),canvas='b'.repeat(24);
async function setup(t,{waitMs=1200,allowVideoSubmission=true}={}){const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-like-connector-'));let current='alice';const options={root,getOwner:()=>current,allowedRoots:()=>[root],port:0,waitMs,allowVideoSubmission};const service=createLikeConnector(options),port=await service.start();t.after(async()=>{await service.stop();fs.rmSync(root,{recursive:true,force:true});});const base='http://127.0.0.1:'+port;const code=service.pairing();let token;async function call(url,body,auth=true,headers={}){const r=await fetch(base+url,{method:body===undefined?'GET':'POST',headers:{...(auth?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(url==='/poll'?{version:3,...body}:body)});return {status:r.status,body:await r.json()};}token=(await call('/pair',{code:code.code},false)).body.token;const page={id:'7:document-a',url:project,canvasId:canvas,accountId:'1'.repeat(64),structure:STRUCTURE,canvasName:'当前画布',ready:true,canWrite:true,models:[model]};await call('/poll',{pages:[page]});return {root,service,options,page,call,owner:value=>current=value};}
const input=b=>({id:'job-1',kind:'video',model:MODEL,likeBindingId:b.id,likeOwnerKey:b.ownerKey,prompt:'人物参考@image1',ratio:'9:16',duration:30,resolution:'480p',references:[]});
test('pairing requires code and localhost/extension provenance, isolated persisted bindings survive restart',async t=>{const f=await setup(t);assert.equal((await f.call('/poll',{pages:[]},false)).status,403);assert.equal((await f.call('/poll',{pages:[]},true,{Origin:'https://evil.invalid'})).status,403);assert.equal((await f.call('/pair',{code:'wrong'},false)).status,403);const b=f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id});assert.equal(f.service.status().bindings.length,1);f.owner('bob');assert.equal(f.service.status().bindings.length,0);assert.throws(()=>f.service.bind({projectUrl:'https://evil.invalid/projects/'+'a'.repeat(24),canvasId:canvas}));f.owner('alice');const restored=createLikeConnector(f.options);assert.equal(restored.status().bindings[0].id,b.id);await restored.stop();});
test('generation command dispatches exactly once and does not replay after restart or duplicate caller',async t=>{const f=await setup(t),b=f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id});const run=f.service.submit(input(b));const poll=await f.call('/poll',{pages:[f.page]});assert.equal(poll.body.commands.length,1);assert.equal((await f.call('/poll',{pages:[f.page]})).body.commands.length,0);const command=poll.body.commands[0];await f.call('/reply',{id:command.id,ok:true,result:{status:'submitted',nodeId:'node',taskId:'remote-task'}});const result=await run;assert.equal(result.taskId,'remote-task');assert.equal((await f.service.submit(input(b))).taskId,'remote-task');const restored=createLikeConnector(f.options);assert.equal((await restored.submit(input(b))).taskId,'remote-task');await restored.stop();assert.ok(!fs.readFileSync(path.join(f.root,'connections.json'),'utf8').includes('人物参考'));});
test('lost browser reply stays uncertain, reconnect only queries original marker',async t=>{const f=await setup(t),b=f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id});const run=f.service.submit(input(b));await f.call('/poll',{pages:[f.page]});await assert.rejects(run,e=>e.beforeSubmission===false&&e.likeCanvasUrl===project);const query=f.service.query({likeJobId:'job-1'});const response=await f.call('/poll',{pages:[f.page]});assert.deepEqual(response.body.commands.map(c=>c.op),['taskStatus']);await f.call('/reply',{id:response.body.commands[0].id,ok:true,result:{status:'success',nodeId:'node',url:'https://cdn.example/result.mp4'}});assert.equal((await query).status,'success');});
test('wrong canvas, readonly, model and owner prevent submission; only selected in-root assets readable',async t=>{const f=await setup(t),b=f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id});const file=path.join(f.root,'selected.png');fs.writeFileSync(file,'selected');const run=f.service.submit({autoDownload:true,...input(b),references:[{kind:'image',filePath:file}]});const poll=await f.call('/poll',{pages:[f.page]});const asset=await fetch('http://127.0.0.1:'+f.service.port()+'/asset?jobId=job-1&index=0&id='+poll.body.commands[0].id,{headers:{Authorization:'Bearer '+fs.readFileSync(path.join(f.root,'browser-token.enc'),'utf8')}}).catch(()=>null);
 // Token is plain text in this isolated fixture, never a Like credential.
 assert.equal(asset.status,200);assert.equal(await asset.text(),'selected');await f.call('/reply',{id:poll.body.commands[0].id,ok:true,result:{status:'failed',message:'fixture rejected'}});await run;
 f.owner('bob');await assert.rejects(f.service.submit({autoDownload:true,...input(b),id:'other'}),/账号/);f.owner('alice');await assert.rejects(f.service.submit({autoDownload:true,...input(b),id:'bad-model',model:'unsupported'}),/型号|支持/);
 await assert.rejects(f.service.submit({autoDownload:true,...input(b),id:'outside',references:[{kind:'image',filePath:__filename}]}),/资料目录/);
});

test('closed, wrong canvas, readonly and removed model cannot queue a paid command',async t=>{const f=await setup(t),b=f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id});for(const page of [{...f.page,canvasId:'other'},{...f.page,canWrite:false},{...f.page,models:[]}]){await f.call('/poll',{pages:[page]});await assert.rejects(f.service.submit({autoDownload:true,...input(b),id:'rejected'}),/结构|只读|型号/);assert.equal((await f.call('/poll',{pages:[page]})).body.commands.length,0);}await f.call('/poll',{pages:[]});await assert.rejects(f.service.submit({autoDownload:true,...input(b),id:'closed'}),/结构|只读|型号/);});
test('final paid authorization requires live pending command, current account and non-aborted signal',async t=>{const f=await setup(t),b=f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id}),controller=new AbortController();const run=f.service.submit({autoDownload:true,...input(b),signal:controller.signal});const p=(await f.call('/poll',{pages:[f.page]})).body.commands[0];const node={id:p.id,jobId:'job-1',nodeId:'node'};assert.equal((await f.call('/authorize',node)).status,409);assert.equal((await f.call('/node',node)).status,200);assert.equal((await f.call('/authorize',node)).status,200);assert.equal((await f.call('/authorize',node)).status,409);f.owner('bob');assert.equal((await f.call('/authorize',{id:p.id,jobId:'job-1'})).status,409);f.owner('alice');const rejected=assert.rejects(run);controller.abort();assert.equal((await f.call('/authorize',{id:p.id,jobId:'job-1'})).status,409);await rejected;await assert.rejects(f.service.submit({autoDownload:true,...input(b),id:'aborted-before-start',signal:controller.signal}),e=>e.beforeSubmission===true);});
test('expired dispatched command loses authorization and is never dispatched twice',async t=>{const f=await setup(t),b=f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id});const run=f.service.submit(input(b));const p=(await f.call('/poll',{pages:[f.page]})).body.commands[0];await assert.rejects(run);assert.equal((await f.call('/authorize',{id:p.id,jobId:'job-1'})).status,409);assert.equal((await f.call('/poll',{pages:[f.page]})).body.commands.length,0);});
test('adapter readiness error remains visible without becoming a writable binding',async t=>{const f=await setup(t);await f.call('/poll',{pages:[{id:'7:broken',url:project,ready:false,error:'网站画布结构已变化，请更新连接组件'}]});assert.match(f.service.status().pages[0].error,/结构或参数/);assert.throws(()=>f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id}),/请先/);});
test('Like generation manager reuses query/download only for an uncertain job',async t=>{const f=await setup(t);let submits=0,queries=0;const service={async submit(i){submits++;throw Object.assign(Error('fixture network lost'),{beforeSubmission:false});},async query(j){queries++;return{status:'success',url:'https://cdn.example/result.mp4'};},async download(j,dir){const filePath=path.join(dir,'result.mp4');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(filePath,'mock video');return{filePath};}};const jobs=require('./generation-jobs.cjs').createGenerationJobs(path.join(f.root,'generation'),{likeService:service});await assert.rejects(jobs.submit({autoDownload:true,...input({id:'binding',ownerKey:'owner'}),provider:'likeai',endpoint:'https://likeai.pro',profileId:'profile'}));const job=jobs.list()[0];assert.equal(job.status,'uncertain');assert.equal((await jobs.refresh({id:job.id})).status,'success');assert.equal(submits,1);assert.equal(queries,1);assert(fs.existsSync(jobs.list()[0].filePath));});

test('supported local audio/video imports retain media type for website upload nodes',async t=>{const f=await setup(t),b=f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id});const expected=[['aac','audio','audio/aac'],['ogg','audio','audio/ogg'],['flac','audio','audio/flac'],['mp4','audio','audio/mp4'],['webm','video','video/webm']];const refs=expected.map(([ext,kind])=>{const filePath=path.join(f.root,'selected.'+ext);fs.writeFileSync(filePath,'fixture');return{kind,filePath};});const run=f.service.submit({autoDownload:true,...input(b),references:refs});const command=(await f.call('/poll',{pages:[f.page]})).body.commands[0];const token=fs.readFileSync(path.join(f.root,'browser-token.enc'),'utf8');for(let index=0;index<expected.length;index++){const r=await fetch('http://127.0.0.1:'+f.service.port()+'/asset?jobId=job-1&id='+command.id+'&index='+index,{headers:{Authorization:'Bearer '+token}});assert.equal(r.headers.get('content-type'),expected[index][2]);assert.equal(await r.text(),'fixture');}await f.call('/reply',{id:command.id,ok:true,result:{status:'submitted',taskId:'mock-task'}});await run;});

test('one canvas prepares a single submission at a time before starting the next',async t=>{
 const f=await setup(t,{waitMs:5000}),b=f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id});
 const first=f.service.submit(input(b)),second=f.service.submit({...input(b),id:'job-2'});
 const settled=Promise.allSettled([first,second]);
 const poll=async()=>(await f.call('/poll',{pages:[f.page]})).body.commands;
 const reply=command=>f.call('/reply',{id:command.id,ok:true,result:{status:'submitted',taskId:'remote-'+command.jobId}});
 const commands=await poll();
 assert.deepEqual(commands.map(c=>c.jobId),['job-1']);
 assert.equal((await poll()).length,0);
 await reply(commands[0]);
 const next=await poll();
 assert.deepEqual(next.map(c=>c.jobId),['job-2']);await reply(next[0]);
 assert.ok((await settled).every(result=>result.status==='fulfilled'));
});

test('stopping preparation releases the selected references with the command',async t=>{
 const f=await setup(t,{waitMs:5000}),b=f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id}),abort=new AbortController();
 const filePath=path.join(f.root,'chosen.png');fs.writeFileSync(filePath,'fixture');
 const stopped=assert.rejects(f.service.submit({...input(b),signal:abort.signal,references:[{kind:'image',filePath}]}));
 await f.call('/poll',{pages:[f.page]});abort.abort();await stopped;
 const response=await fetch('http://127.0.0.1:'+f.service.port()+'/asset?jobId=job-1&index=0',{headers:{Authorization:'Bearer '+fs.readFileSync(path.join(f.root,'browser-token.enc'),'utf8')}});
 assert.equal(response.status,404);
});

test('website revision, project list and changed website account cannot queue a command',async t=>{
 const f=await setup(t),b=f.service.bind({projectUrl:project+'?returnTo=/all-projects?kind=drama',canvasId:canvas,pageId:f.page.id});
 for(const page of [{...f.page,structure:'/static/new.js'},{...f.page,accountId:'2'.repeat(64)},
   {...f.page,url:'https://www.ustori.com/all-projects?kind=drama'}]){
  await f.call('/poll',{pages:[page]});
  await assert.rejects(f.service.submit(input(b)),/结构|账号/);
  assert.deepEqual((await f.call('/poll',{pages:[page]})).body.commands,[]);
 }
 assert.match(f.service.status().pages[0].error,/列表/);
});
test('candidate can pair and bind without granting generation or creating a task',async t=>{
 const f=await setup(t,{allowVideoSubmission:false}),b=f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id});
 assert.equal(f.service.status().submissionEnabled,false);
 await assert.rejects(f.service.submit(input(b)),error=>error.beforeSubmission===true&&/官网/.test(error.message));
 assert.deepEqual((await f.call('/poll',{pages:[f.page]})).body.commands,[]);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.root,'connections.json'),'utf8')).jobs,[]);
});

test('an older paired extension may observe the canvas but cannot receive a new paid task',async t=>{
 const f=await setup(t),b=f.service.bind({projectUrl:project,canvasId:canvas,pageId:f.page.id});
 await f.call('/poll',{version:2,pages:[f.page]});
 assert.equal(f.service.status().bindings[0].connected,true);
 await assert.rejects(f.service.submit(input(b)),/重新加载/);
 assert.deepEqual((await f.call('/poll',{version:2,pages:[f.page]})).body.commands,[]);
});

test('an accepted UStori storyboard task downloads back into the original version without resubmitting',async t=>{
 const f=await setup(t);
 let submitted=0,downloads=0;
 const service={
  async submit(){submitted++;return{status:'submitted',taskId:'remote',nodeId:'original'};},
  async query(){return{status:'success',url:'https://cdn.example/clip.mp4'};},
  async download(job,directory){downloads++;assert.equal(job.storyboardVersionId,'variation');
   const filePath=path.join(directory,'clip.mp4');fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(filePath,'clip');return{filePath};}
 };
 const jobs=require('./generation-jobs.cjs').createGenerationJobs(path.join(f.root,'generation'),{likeService:service});
 const shot={...input({id:'binding',ownerKey:'owner'}),provider:'likeai',endpoint:'https://www.ustori.com',
  referenceAccountId:'owner',projectId:'project',storyboardVersionId:'variation',shotId:'internal-shot',shotLabel:'1-1-2',resultDomain:'storyboard'};
 const started=await jobs.submit(shot);
 await assert.rejects(jobs.submit(shot),/原任务/);
 const completed=await jobs.refresh({id:started.id});
 assert.equal(completed.status,'success');
 assert.equal(completed.shotId,shot.shotId);
 assert.equal(completed.storyboardVersionId,shot.storyboardVersionId);
 assert.equal(completed.referenceAccountId,shot.referenceAccountId);
 assert.equal(completed.storage,'local');
 assert.equal(submitted,1);
 assert.equal(downloads,1);
});
