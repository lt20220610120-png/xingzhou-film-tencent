const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const https=require('node:https');
const {pathToFileURL}=require('node:url');
const {createCloudAccessService,configureCloudFetch,setLicenseDecorator,clearCloudReadCaches}=require('./cloud-access-service.cjs');
const {gatewayUrls}=require('./cloud-config.public.cjs');
const {createSessionStore}=require('./session-store.cjs');
const {createSecureIpc}=require('./ipc-security.cjs');

function deferred(){
 let resolve;
 const promise=new Promise(done=>{resolve=done;});
 return {promise,resolve};
}
const signedIn=id=>Response.json({account:{id,username:id}});
const unauthorized=()=>Response.json({error:'登录已失效，请重新登录'},{status:401});
const banned=()=>Response.json({error:'账号已被停用'},{status:403});
const upstream=status=>Response.json({error:'模拟网关不可用'},{status});

function fixture(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'xz-session-guard-'));
 const safeStorage={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>bytes.toString()};
 const store=createSessionStore(directory,safeStorage),sessionFile=path.join(directory,'cloud-session.json');
 const originalRequest=https.request;
 const handlers=new Map(),entryFile=path.join(directory,'index.html'),frame={url:pathToFileURL(entryFile).href};
 const win={isDestroyed:()=>false,webContents:{mainFrame:frame}};
 const changes=[],revocations=[],calls=[],entered=[],released=deferred();
 let remote=()=>signedIn('a'),blocked=false,licenseError=null,onlineRuns=0;
 let guard;
 const service=createCloudAccessService(directory,{safeStorage,onInvalidSession:reason=>{revocations.push(reason);guard.invalidate(reason);}});
 store.write({token:'fixture-a',account:{id:'a'}});
 configureCloudFetch(async(url,request)=>{
  const payload=JSON.parse(request.body);
  if(payload.action==='login')return Response.json({token:'fixture-b',account:{id:'b',username:'b'}});
  if(payload.action==='logout')return Response.json({ok:true});
  assert.equal(payload.action,'session');
  calls.push({url,account:request.headers.Authorization==='Bearer fixture-b'?'b':'a'});
  return remote(request);
 });
 // Native HTTPS recovery is stubbed as well. Neither adapter can contact a remote service.
 https.request=()=>{
  const request=new EventEmitter();
  request.write=()=>{};
  request.end=()=>queueMicrotask(()=>request.emit('error',Object.assign(Error('fixture network down'),{code:'ECONNRESET'})));
  request.destroy=error=>queueMicrotask(()=>request.emit('error',error));
  return request;
 };
 t.after(()=>{released.resolve();configureCloudFetch();setLicenseDecorator(null);clearCloudReadCaches();https.request=originalRequest;fs.rmSync(directory,{recursive:true,force:true});});
 guard=createSecureIpc({ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},getWindow:()=>win,entryFile,isDev:false,
  getAccessService:()=>service,getLocalAccount:async(channel)=>channel==='ai-chat'?service.readAccount():null,
  getLicenseClient:()=>({needsLicense:channel=>channel==='ai-chat',requireActive:()=>{if(licenseError)throw licenseError;}}),
  isStorageLocked:()=>blocked,onIdentityChange:reason=>changes.push(reason)});
 guard.handle('ai-chat',async(event,payload)=>{
  const owner=service.readAccount().id;
  entered.push({owner,stage:payload.stage,signal:event.securitySignal});
  if(payload.hold)await released.promise;
  event.securitySignal.throwIfAborted();
  return {ok:true,output:payload.output??owner};
 });
 guard.handle('generation-refresh',()=>{onlineRuns++;return true;});
 guard.handle('auth-session',()=>service.session({allowCached:async()=>true}));
 guard.handle('auth-login',(_,p)=>service.login(p));
 guard.handle('auth-logout',()=>service.logout());
 const invoke=(channel,payload)=>handlers.get(channel)({sender:win.webContents,senderFrame:frame},payload);
 return {service,sessionFile,changes,revocations,calls,entered,invoke,released,
  setRemote:callback=>{remote=callback;},lock:()=>{blocked=true;},setLicenseError:error=>{licenseError=error;},
  get onlineRuns(){return onlineRuns;}};
}
async function until(check){
 for(let i=0;i<350;i++){if(check())return;await new Promise(setImmediate);}
 assert.fail('模拟操作未到达约定检查点');
}
async function artRun(f){
 const {runContinuousArtAnalysis}=await import('../core/artContinuousAnalysis.js');
 const project={id:crypto.randomUUID(),episodes:Array.from({length:25},(_,i)=>{
  const n=i+1;
  return {id:'episode-'+n,episodeNumber:n,content:n+'-1 码头 日 外\n渔船靠岸。'};
 })};
 let ledger={workflow:'automatic',episodes:{}};
 const api={artReviewLoadLocal:async()=>ledger,artReviewSaveLocal:async({data})=>{ledger=structuredClone(data);},analysisLoad:async()=>null,
  aiChat:payload=>{
   let output,stage,n;
   if(payload.artBackground){stage='background';output=JSON.stringify({background:'港口日常',era:'当代',tone:'生活写实'});}
   else if(payload.messages[0].content.includes('你是剧本场记')){
    stage='voice';const input=JSON.parse(payload.messages[1].content);n=input.episodeNumber;
    output=JSON.stringify({scenes:input.scenes.map(scene=>({sceneId:scene.sceneId,speakers:[]}))});
   }else{
    stage='inventory';n=Number(payload.messages.map(row=>row.content).join('').match(/当前输出只包含第(\d+)集/)?.[1]);assert.ok(n);
    output='### 第'+n+'集\n人物：\n- 无\n场景：\n- 【码头】临水的木栈桥和停泊区。\n道具：\n- 无\n【逐场资产对应表】\n'+
     JSON.stringify({scenes:[{sceneId:n+'-1',assets:[{category:'scene',name:'【码头】'}],...(n>1?{speakers:[]}:{} )}]});
   }
   return f.invoke('ai-chat',{stage:stage+':'+n,output,hold:stage==='voice'&&n===1||stage==='inventory'&&n===2});
  }
 };
 return runContinuousArtAnalysis({project,api,profile:{id:'mock',model:'mock'},pipeline:true,job:{}});
}
const temporary=[
 ['network',()=>{throw Object.assign(Error('fetch failed'),{code:'ECONNRESET'});}],
 ['timeout',()=>{throw Object.assign(Error('云端响应超时'),{timeout:true});}],
 [502,()=>upstream(502)],[503,()=>upstream(503)],[504,()=>upstream(504)],[500,()=>upstream(500)],
 ['edge 403',()=>new Response('<html>Forbidden</html>',{status:403})],
 ['JSON edge 403',()=>Response.json({error:'边缘代理拒绝请求'},{status:403})],
 ['empty 200',()=>Response.json({ok:true})],['bad id 200',()=>Response.json({account:{id:'  '}})],
 ['foreign id 200',()=>signedIn('foreign')],
];
for(const [label,response] of temporary)test('online '+label+' refuses only its own request while 25 local episodes finish',async t=>{
 const f=fixture(t),run=artRun(f);run.catch(()=>{});
 await until(()=>f.entered.some(row=>row.stage==='voice:1')&&f.entered.some(row=>row.stage==='inventory:2'));
 const before=fs.readFileSync(f.sessionFile);
 f.setRemote(response);
 try{
  const attempts=await Promise.allSettled([f.invoke('generation-refresh',{id:'online'}),f.invoke('generation-refresh',{id:'online'})]);
  assert.deepEqual(f.changes,[]);
  assert.deepEqual(f.revocations,[]);
  assert.deepEqual(fs.readFileSync(f.sessionFile),before);
  assert.equal(f.onlineRuns,0);
  assert.ok(f.entered.every(row=>!row.signal.aborted));
  for(const attempt of attempts){
   assert.equal(attempt.status,'rejected');
   assert.equal(attempt.reason.code,'CLOUD_SESSION_UNAVAILABLE');
   assert.equal(attempt.reason.status,503);
   assert.match(attempt.reason.message,/暂时无法核验登录状态/);
  }
  assert.equal(f.calls.length,label.toString().includes('200')?1:gatewayUrls().length+1,'并发复核只共享一组网关请求');
 }finally{f.released.resolve();}
 const result=await run;
 assert.equal(result.completed,25);assert.deepEqual(result.errors,[]);
});
for(const [label,response,source] of [['401',unauthorized,'session-revoked'],['封禁',banned,'account-disabled'],['账号对象封禁',()=>Response.json({account:{id:'a',banned:true}}),'account-disabled']]){
 test('confirmed '+label+' clears credentials and cancels affected work with a safe source',async t=>{
  const f=fixture(t);const running=f.invoke('ai-chat',{hold:true});
  const stopped=assert.rejects(running,/登录状态已变化，任务已停止/);
  await until(()=>f.entered.length===1);
  f.setRemote(response);
  await assert.rejects(f.invoke('generation-refresh'),error=>error.status===401);
  assert.deepEqual(f.changes,[source]);assert.deepEqual(f.revocations,[source]);
  assert.equal(fs.existsSync(f.sessionFile),false);
  assert.equal(f.entered[0].signal.aborted,true);
  assert.match(f.entered[0].signal.reason.message,label==='401'?/吊销/:/停用/);
  f.released.resolve();await stopped;
 });
}
for(const logout of [true,false])test('explicit '+(logout?'logout':'login switch')+' stops the old account',async t=>{
 const f=fixture(t),running=f.invoke('ai-chat',{hold:true});
 const stopped=assert.rejects(running,/登录状态已变化，任务已停止/);
 await until(()=>f.entered.length===1);
 await f.invoke(logout?'auth-logout':'auth-login',{username:'b'});
 assert.equal(f.service.readAccount()?.id,logout?undefined:'b');
 assert.ok(f.changes.length&&f.changes.every(source=>source===(logout?'auth-logout':'auth-login')));
 assert.equal(f.entered[0].signal.aborted,true);
 f.released.resolve();await stopped;
});
for(const [label,response] of [['401',unauthorized],['封禁',banned],['成功',()=>signedIn('a')],['503',()=>upstream(503)]]){
 test('stale A '+label+' cannot affect B or dispatch the old handler',async t=>{
  const f=fixture(t),reply=deferred();
  f.setRemote(()=>reply.promise.then(response));
  const old=f.invoke('generation-refresh',{id:'online-a'});
  const denied=assert.rejects(old,/登录状态已变化/);
  await until(()=>f.calls.length===1);
  await f.invoke('auth-login',{username:'b'});
  const before=fs.readFileSync(f.sessionFile),changes=f.changes.slice();
  const current=f.invoke('ai-chat',{hold:true});
  await until(()=>f.entered.length===1);
  reply.resolve();
  await denied;
  assert.deepEqual(fs.readFileSync(f.sessionFile),before);
  assert.deepEqual(f.changes,changes);assert.deepEqual(f.revocations,[]);
  assert.equal(f.entered[0].signal.aborted,false);assert.equal(f.onlineRuns,0);
  f.released.resolve();assert.deepEqual(await current,{ok:true,output:'b'});
 });
}
test('directory migration and license preflight reject before online lookup without changing identity',async t=>{
 const f=fixture(t),expected=Error('软件授权未生效或已到期');
 f.setLicenseError(expected);
 await assert.rejects(f.invoke('ai-chat',{}),expected);
 f.lock();
 await assert.rejects(f.invoke('generation-refresh',{}),/资料目录正在迁移/);
 assert.deepEqual(f.calls,[]);assert.deepEqual(f.changes,[]);assert.equal(f.service.readAccount().id,'a');
});
test('a 401 from the independent license challenge is not a session revocation',async t=>{
 const f=fixture(t),expected=Object.assign(Error('设备挑战暂不可用'),{status:401,code:'LICENSE_CHALLENGE_FAILED'});
 setLicenseDecorator(async()=>{throw expected;});
 await assert.rejects(f.invoke('generation-refresh',{}),expected);
 assert.equal(f.onlineRuns,0);assert.deepEqual(f.calls,[]);assert.deepEqual(f.changes,[]);
 assert.equal(f.service.readAccount().id,'a');
});

test('a stale account restore rejects instead of writing a logged-out result into the new renderer session',async t=>{
 const f=fixture(t),reply=deferred();
 f.setRemote(()=>reply.promise.then(()=>signedIn('a')));
 const denied=assert.rejects(f.invoke('auth-session'),{code:'ACCOUNT_CHANGED'});
 await until(()=>f.calls.length===1);
 await f.invoke('auth-login',{username:'b'});
 reply.resolve();await denied;
 assert.equal(f.service.readAccount().id,'b');assert.deepEqual(f.revocations,[]);
});

test('the actual session deadline aborts each attempt and never dispatches the waiting handler',async t=>{
 const f=fixture(t),requests=[];
 t.mock.timers.enable({apis:['setTimeout']});
 f.setRemote(({signal})=>{requests.push(signal);return new Promise(()=>{});});
 const denied=assert.rejects(f.invoke('generation-refresh'),{status:503,code:'CLOUD_SESSION_UNAVAILABLE'});
 for(let i=1;i<=gatewayUrls().length+1;i++){
  await until(()=>requests.length===i);
  t.mock.timers.tick(30000);
  assert.equal(requests[i-1].aborted,true);
 }
 await denied;
 assert.equal(f.onlineRuns,0);assert.deepEqual(f.changes,[]);assert.equal(f.service.readAccount().id,'a');
});
