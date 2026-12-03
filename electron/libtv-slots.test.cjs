const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createLibTVService,cliFailure}=require('./libtv-service.cjs');
const {setTimeout:delay}=require('node:timers/promises');
const key=crypto.randomBytes(32);
const storage={isEncryptionAvailable:()=>true,
 encryptString(text){const nonce=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,nonce);return Buffer.concat([nonce,cipher.update(text),cipher.final(),cipher.getAuthTag()]);},
 decryptString(bytes){const cipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(-16));return Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]).toString();}};
const owner='desktop-alice',ownerKey=crypto.createHash('sha256').update(owner).digest('hex').slice(0,32);
async function until(check){for(let i=0;i<300;i++){const value=await check();if(value)return value;await delay(4);}throw Error('fixture timeout');}
function fixture(t,extra={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-slot-test-')),pending=[],paid=[],opened=[],hold=new Map();
 let port=19001,fail='',result;const opts={root,safeStorage:storage,ensureBinary:async()=>'/official-fixture',openExternal:async url=>opened.push(url),...extra,
  runCLI:async(args,{configDir,onStderr,signal})=>{
   const file=path.join(configDir,'credentials.json');
   if(args[0]==='login'){
    const gate=Promise.withResolvers(),url='https://www.liblib.tv/zh?callback_url='+encodeURIComponent('http://127.0.0.1:'+(++port)+'/callback');
    pending.push({url,finish:user=>gate.resolve(user)});onStderr(url);
    const user=await gate.promise;
    if(fs.existsSync(configDir))fs.writeFileSync(file,JSON.stringify({user,secret:'private-'+user,space:1}));
    return {};
   }
   const record=JSON.parse(fs.readFileSync(file,'utf8'));
   if(args[0]==='account'){
    if(args[1]==='list')return {accounts:[{accountId:1,accountName:'个人空间'},{accountId:2,accountName:'团队空间'}]};
    if(args[1]==='use'){record.space=Number(args[2]);fs.writeFileSync(file,JSON.stringify(record));return {};}
    return {user:{uuid:record.user,nickname:record.user},activeAccount:{accountId:record.space,accountName:record.space===1?'个人空间':'团队空间',...(record.user==='new-3'?{remainingCredits:8}:{})},teamId:record.space===1?0:2};
   }
   if(args[0]==='download'&&extra.onDownload)return extra.onDownload(record,args);
   if(args[0]==='model'&&args[1]==='search')return {matches:[{modelKey:record.user+'-model',modelName:'可用模型'}]};
   if(args[0]==='model')return {modelKey:args[1],modelName:'可用模型',modality:'image',schema:{properties:{modeType:{items:{image2image:[0,14]}}}}};
   if(args[0]==='project')return {projectUuid:'project-'+record.user+'-'+record.space};
   if(args.includes('--run')){paid.push([record.user,record.space]);if(hold.has(record.user))await hold.get(record.user).promise;if(fail)throw cliFailure(fail,'node');return result||{nodeKey:'node',data:{taskInfo:{status:2}}};}
   if(args.includes('create'))return {nodeKey:'node'};return result||{nodeKey:'node',data:{url:[]}};
  }};
 let service=createLibTVService(opts);
 t.after(async()=>{await service.close();fs.rmSync(root,{recursive:true,force:true});});
 return {root,opts,pending,paid,hold,opened,get service(){return service;},set failure(value){fail=value;},set response(value){result=value;},
  async restart(){await service.close();service=createLibTVService(opts);},
  async login(user,slot,who=owner){
   const count=pending.length;await service.startLogin(who,slot?{libtvSlotId:slot}:{});
   await until(()=>pending[count]);const waiting=await service.status(who);
   assert.equal(waiting.loginUrl,pending[count].url);assert.ok(waiting.loginBatchId);
   pending[count].finish(user);return until(async()=>{const row=await service.status(who);return !row.pendingLogin&&row;});
  }};
}
function files(dir){return fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>path.join(f.parentPath,f.name));}
test('five browser accounts, duplicate renewal, wrong account refused, scope-specific space, canvas, catalogs, confirmed balance and selection',async t=>{
 const f=fixture(t);
 for(let i=1;i<=5;i++)await f.login('new-'+i);
 const state=await f.service.status(owner),slots=state.slots;
 assert.equal(slots.length,5);assert.equal(slots.find(s=>s.userName==='new-3').quota.balance,8);
 assert.equal(slots[0].quota.state,'unknown');
 const a=slots[0],b=slots[1],owned=await f.service.pin(owner);
 assert.equal(owned.libtvSlotId,a.libtvSlotId);
 const rename=await f.service.slotAction(owner,{...a,action:'rename',remark:'主号'});assert.equal(rename.remark,'主号');
 await f.service.slotAction(owner,{...b,action:'default'});assert.equal((await f.service.pin(owner)).libtvSlotId,b.libtvSlotId);
 const wrong=await f.login('new-2',a.libtvSlotId);assert.match(wrong.loginError,/另一个 LibTV 账号/);
 const same=await f.login('new-2');assert.equal(same.slots.length,5);assert.match(same.loginNotice,/刷新/);
 assert.deepEqual((await f.service.models(owner,a)).imageModels.map(m=>m.id),['new-1-model']);
 await assert.rejects(f.service.prepare(owner,{...a,kind:'image',model:'new-2-model',prompt:'fixture'}),/不可用/);
 const task=await f.service.prepare(owner,{...owned,kind:'image',model:'new-1-model',prompt:'fixture'});
 await f.service.run(owner,task);assert.deepEqual(f.paid,[['new-1',1]]);
 const prevSpace=await f.service.useAccount(owner,'2',a);assert.equal(prevSpace.accountName,'团队空间');
 await assert.rejects(f.service.query(owner,task),/个人空间/);
 const renewed=await f.login('new-1',a.libtvSlotId);assert.equal(renewed.slots.find(s=>s.libtvSlotId===a.libtvSlotId).accountName,'团队空间');
 await assert.rejects(f.service.createProject(owner,'stale',a),/个人空间/);await f.service.useAccount(owner,'1',prevSpace);await f.service.query(owner,task);
 assert.equal((await f.service.projects(owner,a)).selectedId,task.libtvProjectId);assert.equal((await f.service.projects(owner,b)).projects.length,0);
 assert.equal((await f.service.status('desktop-bob')).slots.length,0);
 assert.equal(await f.service.claim('desktop-bob',task).catch(()=>null),null);
 await f.restart();assert.equal((await f.service.status(owner)).defaultSlotId,b.libtvSlotId);
 assert.equal(files(f.root).some(f=>path.basename(f)==='credentials.json'||fs.readFileSync(f).includes('private-new-')),false);
});
test('cancel, different browser, stale finishing callback and auth timeout cannot commit a foreign credential',async t=>{
 const f=fixture(t,{loginTimeout:180});
 await f.service.startLogin(owner);await until(()=>f.pending.length===1);
 const first=await f.service.status(owner);
 await f.service.slotAction(owner,{action:'openLogin',loginBatchId:first.loginBatchId});
 assert.deepEqual(f.opened,[first.loginUrl]);
 await f.service.cancelLogin(owner,{loginBatchId:first.loginBatchId});
 await f.service.startLogin(owner);await until(()=>f.pending.length===2);
 const second=await f.service.status(owner);
 await f.service.cancelLogin(owner,{loginBatchId:first.loginBatchId});assert.equal((await f.service.status(owner)).loginBatchId,second.loginBatchId);
 f.pending[0].finish('wrong');f.pending[1].finish('right');await until(async()=>!(await f.service.status(owner)).pendingLogin);
 const linked=await f.service.status(owner);assert.deepEqual(linked.slots.map(s=>s.userName),['right']);
 await f.service.startLogin(owner);await until(async()=>(await f.service.status(owner)).loginError.includes('超时'));
 assert.equal((await f.service.status(owner)).slots.length,1);assert.equal(files(f.root).some(f=>f.endsWith('credentials.json')),false);
});
test('crash recovery seals original and new slots without opening either; onboarding a legacy identity keeps owner and space',async t=>{
 const f=fixture(t),dir=path.join(f.root,'accounts',ownerKey),slot=crypto.randomUUID(),uncommitted=crypto.randomUUID();
 for(const suffix of ['',path.join('slots',slot),path.join('authorization',uncommitted)]){
  const dest=path.join(dir,suffix);fs.mkdirSync(dest,{recursive:true});fs.writeFileSync(path.join(dest,'credentials.json'),JSON.stringify({user:suffix?'additional':'legacy',secret:'unsealed-fixture',space:1}));
 }
 await f.restart();
 assert.equal(files(dir).filter(f=>f.endsWith('credentials.enc')).length,2);
 assert.equal(files(dir).some(f=>fs.readFileSync(f).includes('unsealed-fixture')),false);
 const linked=await f.service.status(owner);assert.equal(linked.slots.length,2);assert.equal(linked.userName,'legacy');
 const task={libtvIdentity:linked.identity,libtvProjectId:'old-canvas',libtvNodeId:'old-node'};
 assert.equal((await f.service.claim(owner,task)).libtvSlotId,'primary');
 for(const field of Object.keys(task))await assert.rejects(f.service.claim(owner,{...task,[field]:''}),/缺少/);
 await assert.rejects(f.service.claim(owner,{...task,libtvOwnerKey:'other'}),/其他行舟/);
});
test('independent command leases, quotas scoped to exact dispatch and manual release; metadata refresh cannot remove refusal',async t=>{
 const f=fixture(t);await f.login('one');const data=await f.login('two');const [a,b]=data.slots;
 const taskA={...a,libtvProjectId:'canvas',libtvNodeId:'node',createdAt:'2026-01-02T00:00:00Z'},taskB={...taskA,...b};
 for(const name of ['one','two'])f.hold.set(name,Promise.withResolvers());
 const running=[f.service.run(owner,taskA),f.service.run(owner,taskB)];await until(()=>f.paid.length===2);
 assert.equal(files(f.root).filter(f=>f.endsWith('credentials.json')).length,2);
 f.hold.get('one').resolve();await running[0];assert.equal(files(f.root).filter(f=>f.endsWith('credentials.json')).length,1);
 f.hold.get('two').resolve();await running[1];assert.equal(files(f.root).filter(f=>f.endsWith('credentials.json')).length,0);
 f.failure='HTTP 402: insufficient credits';
 const rejected={...taskA,createdAt:'2026-01-03T00:00:00Z'};
 await assert.rejects(f.service.run(owner,rejected),/one · 个人空间积分不足/);
 const current=async()=> (await f.service.status(owner,a)).quota;
 assert.equal((await current()).state,'insufficient');await f.service.models(owner,a);assert.equal((await current()).state,'insufficient');
 assert.equal((await f.service.status(owner,b)).quota.state,'unknown');
 const team=await f.service.useAccount(owner,'2',a);assert.equal((await current()).state,'unknown');await f.service.useAccount(owner,'1',team);
 f.response={nodeKey:'node',data:{taskInfo:{status:2},url:['https://example.test/result.png']}};
 await f.service.query(owner,taskA);assert.equal((await current()).state,'insufficient','older paid task cannot override newer refusal');
 f.failure='';await f.service.run(owner,{...taskA,createdAt:'2026-01-04T00:00:00Z'});assert.equal((await current()).state,'unknown');
 f.response={nodeKey:'node',data:{taskInfo:{status:3,failedReason:'积分不足'}}};
 await f.service.query(owner,{...taskA,createdAt:'2026-01-05T00:00:00Z'});assert.equal((await current()).state,'insufficient');
 await f.service.slotAction(owner,{...a,action:'clearQuota'});assert.equal((await current()).state,'unknown');
 await f.service.query(owner,rejected);assert.equal((await current()).state,'unknown');
 assert.equal(cliFailure('HTTP 403: insufficient credits','node').code,'LIBTV_QUOTA');
 assert.notEqual(cliFailure('HTTP 429: rate limit, quota exhausted','node').code,'LIBTV_QUOTA');
 assert.notEqual(cliFailure('credit amount field invalid','node').code,'LIBTV_QUOTA');
});

test('verified personal download uses the official environment transport; team download retains its exact scoped credential lease',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-slot-download-')),ownerDir=path.join(root,'accounts',ownerKey);
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 for(const team of [0,99]){
  fs.mkdirSync(ownerDir,{recursive:true});
  fs.writeFileSync(path.join(ownerDir,'credentials.enc'),storage.encryptString(JSON.stringify({usertoken:'fixture-token',useruuid:'official-user',webid:'fixture-web',activeAccountId:1,activeTeamId:team})));
  let observed=0;
  const service=createLibTVService({root,safeStorage:storage,ensureBinary:async()=>'/fixture',runCLI:async(args,ctx)=>{
   if(args[0]==='account')return {user:{uuid:'official-user'},activeAccount:{accountId:1},teamId:team,accountsCount:team?2:1};
   assert.equal(args[0],'download');assert.equal(ctx.authToken,team?null:'fixture-token');
   assert.equal(fs.existsSync(path.join(ctx.configDir,'credentials.json')),!!team);
   assert.equal(fs.existsSync(path.join(ownerDir,'credentials.json')),!!team);
   observed++;
   fs.writeFileSync(path.join(args.at(-1),'valid.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'));
   return {};
  }});
  const pin=await service.pin(owner);
  await service.download(owner,{...pin,id:'safe-file-'+team,kind:'image',libtvNodeId:'node',libtvProjectId:'original-canvas'},root);
  assert.equal(observed,1);assert.equal(fs.existsSync(path.join(ownerDir,'credentials.json')),false);
  await service.close();
 }
});
test('an account response with no valid space cannot authorize a generation or task claim',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-slot-no-space-'));
 const service=createLibTVService({root,safeStorage:storage,ensureBinary:async()=>'/fixture',runCLI:async args=>{
  assert.equal(args[0],'account');return {user:{uuid:'verified-user'}};
 }});
 t.after(async()=>{await service.close();fs.rmSync(root,{recursive:true,force:true});});
 await assert.rejects(service.pin(owner),/有效账号空间/);
 await assert.rejects(service.prepare(owner,{kind:'image',libtvOwnerKey:ownerKey,model:'some'}),/有效账号空间/);
});

test('downloads follow original space across accounts, remember watermark, recover timeouts and accept reconnected original slot',async t=>{
 const seen=[];
 const media=path.join(__dirname,'fixtures','preview-seek.mp4');
 let timeout=true,member=true;
 const f=fixture(t,{retryDelays:[1,2],validateDownloadMedia:async()=>'.mp4',onDownload(record,args){
  const flag=args[args.indexOf('--watermark')+1];
  seen.push([record.user,flag]);
  if(record.user==='A'&&flag==='true'&&member)throw cliFailure('当前账号是会员，下载物不带社区水印，与 --watermark true 不一致：请改传 --watermark false。','download');
  if(record.user==='A'&&flag==='false'&&!member)throw cliFailure('当前账号不是会员，下载物会带社区水印，与 --watermark false 不一致：请改传 --watermark true，或开通会员后重试。','download');
  if(record.user==='B'&&timeout){timeout=false;throw cliFailure('读取会员态失败：UND_ERR_CONNECT_TIMEOUT','download');}
  fs.copyFileSync(media,path.join(args.at(-1),'clip.mp4'));
 }});
 for(const name of ['A','B','C'])await f.login(name);
 const {slots}=await f.service.status(owner);
 const task=(name,id)=>({...slots.find(slot=>slot.userName===name),id,kind:'video',libtvNodeId:id,libtvProjectId:'original'});
 const a=task('A','a'),b=task('B','b'),c=task('C','c');
 await f.service.logout(owner,c);
 await f.service.download(owner,a,f.root);
 await f.service.download(owner,{...a,id:'a2'},f.root);
 await f.service.download(owner,b,f.root);
 member=false;
 assert.match((await f.service.download(owner,{...a,id:'a3'},f.root)).watermarkNotice,/水印/);
 await assert.rejects(f.service.claim(owner,c,{allowReconnectedSlot:true}),{code:'LIBTV_ORIGINAL_ACCOUNT'});
 await f.login('C');
 const reconnected=await f.service.claim(owner,c,{allowReconnectedSlot:true});
 assert.equal((await f.service.claim(owner,{...c,libtvSlotId:crypto.randomUUID()},{allowReconnectedSlot:true})).libtvSlotId,reconnected.libtvSlotId);
 assert.equal(reconnected.libtvIdentity,c.libtvIdentity);
 await f.service.download(owner,{...c,...reconnected},f.root);
 assert.deepEqual(seen,[['A','true'],['A','false'],['A','false'],['B','true'],['B','true'],['A','false'],['A','true'],['C','true']]);
 assert.equal(f.paid.length,0);
});
