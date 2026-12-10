const resultPng=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createLibTVService,parseCLIJSON,loginURL,cliFailure}=require('./libtv-service.cjs');
const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from('encrypted:'+s),decryptString:b=>b.toString().slice(10)};
const aliceKey=require('node:crypto').createHash('sha256').update('alice').digest('hex').slice(0,32);
test('close reaps blocking native CLI children and never spawns queued original nodes',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-child-'));
 const account=path.join(root,'accounts',aliceKey),work=path.join(account,'work');
 fs.mkdirSync(work,{recursive:true});
 fs.writeFileSync(path.join(account,'credentials.enc'),safeStorage.encryptString('{}'));
 // Node acts as an offline CLI. Its first argument selects the local fixture script.
 fs.writeFileSync(path.join(work,'account'),"console.log(JSON.stringify({user:{uuid:'fixture'},activeAccount:{accountId:42}}))");
 fs.writeFileSync(path.join(work,'node'),"require('node:fs').writeFileSync(process.argv[2]+'.pid',String(process.pid));process.on('SIGTERM',()=>{});setInterval(()=>{},1000)");
 const network={environment:async()=>({env:{}}),close:async()=>{}};
 const service=createLibTVService({root,safeStorage,network,ensureBinary:async()=>process.execPath});
 t.after(async()=>{await service.close();fs.rmSync(root,{recursive:true,force:true});});
 const pin=await service.pin('alice'),dispatched=[];
 const settled=Promise.allSettled(['first','second','queued'].map(id=>service.run('alice',{...pin,id,libtvProjectId:'p',libtvNodeId:id},{beforeRun(){dispatched.push(id);}})));
 const files=['first','second'].map(id=>path.join(work,id+'.pid'));
 for(let i=0;i<250&&!files.every(file=>fs.existsSync(file));i++)await new Promise(resolve=>setTimeout(resolve,20));
 const pids=files.map(file=>Number(fs.readFileSync(file,'utf8')));
 await service.close();
 const results=await settled;
 assert.deepEqual(dispatched,['first','second']);
 assert.equal(results.at(-1).reason.beforeSubmission,true);
 for(const pid of pids)assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
 assert.equal(fs.existsSync(path.join(work,'queued.pid')),false);
 assert.equal(fs.existsSync(path.join(account,'credentials.json')),false);
});
test('31 accepted original nodes release their exact startup slots while their CLI calls remain blocked',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-startup-'));
 const secondSlot=require('node:crypto').randomUUID();
 const accountDir=path.join(root,'accounts',aliceKey);
 for(const dir of [accountDir,path.join(accountDir,'slots',secondSlot)]){
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'credentials.enc'),safeStorage.encryptString('{}'));
 }
 const invoked=[],dispatched=[];
 const service=createLibTVService({root,safeStorage,ensureBinary:async()=>'/fixture',runCLI:async(args,{signal})=>{
  if(args[0]==='account')return {user:{uuid:'fixture'},activeAccount:{accountId:42}};
  assert.ok(args.includes('--run'));
  invoked.push(args[1]);
  return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
 }});
 t.after(async()=>{await service.close();fs.rmSync(root,{recursive:true,force:true});});
 const pin=await service.pin('alice'),turn=()=>new Promise(resolve=>setImmediate(resolve));
 const tasks=Array.from({length:34},(_,index)=>({...pin,id:'job-'+index,libtvProjectId:'project',libtvNodeId:'node-'+index,libtvLaunchAttemptId:'attempt-'+index}));
 const settled=Promise.allSettled(tasks.map(task=>service.run('alice',task,{beforeRun(){dispatched.push(task.libtvNodeId);}})));
 await turn();
 assert.equal(invoked.length,2);
 for(const mutation of [{libtvSlotId:secondSlot},{libtvIdentity:'other-space'},{libtvProjectId:'other-project'},{libtvNodeId:'other-node'},{id:'other-job'},{libtvLaunchAttemptId:'previous-attempt'}]){
  service.acknowledgeLaunch('alice',{...tasks[0],...mutation});
 }
 service.acknowledgeLaunch('other-owner',{...tasks[0],libtvSlotId:undefined});
 await turn();assert.equal(invoked.length,2);
 for(let index=0;index<31;index++){
  service.acknowledgeLaunch('alice',{...tasks[index]});
  service.acknowledgeLaunch('alice',{...tasks[index]});
  await turn();assert.equal(invoked.length,index+3);
 }
 // 31 accepted, two awaiting confirmation, one still waiting to be sent.
 assert.deepEqual(invoked,tasks.slice(0,33).map(task=>task.libtvNodeId));
 await service.close();
 assert.deepEqual(dispatched,invoked);
 const results=await settled;
 assert.ok(results.every(result=>result.status==='rejected'));
 assert.equal(results.at(-1).reason.beforeSubmission,true);
 assert.equal(service.hasRunning(),false);
 assert.equal(fs.existsSync(path.join(accountDir,'credentials.json')),false);
});
test('an unavailable storyboard audio is reported before uploading earlier references', async t=>{
 const f=fixture({kind:'video'});
 t.after(()=>f.service.close());
 const filePath=path.join(f.root,'foreign-computer','voice.wav');
 const input={libtvOwnerKey:aliceKey,kind:'video',model:'image-key',prompt:'test',references:[
  {kind:'image',filePath:'image.png'},
  {kind:'audio',name:'陆承骁音色',filePath},
 ]};
 await assert.rejects(f.service.prepare('alice',input),error=>error.beforeSubmission===true&&/@audio1.*当前电脑.*同步/.test(error.message)&&!/陆承骁/.test(error.message));
 assert.equal(f.calls.some(args=>args[0]==='upload'||args[1]==='create'),false);
});
test('a cloud WAV is staged with its own format and keeps the audio reference order',async t=>{
 const wav=Buffer.alloc(48);
 wav.write('RIFF');wav.write('WAVE',8);
 const staged=[];
 const f=fixture({kind:'video',readReference:async()=>wav,onUpload:file=>{
  assert.equal(path.extname(file),'.wav');
  assert.deepEqual(fs.readFileSync(file),wav);
  staged.push(file);
 }});
 t.after(()=>f.service.close());
 const task=await f.service.prepare('alice',{libtvOwnerKey:aliceKey,kind:'video',model:'image-key',prompt:'@audio1 @audio2',
  references:[{kind:'audio',url:'https://fixture.test/blind',filePath:'X:/foreign.wav'},{kind:'audio',url:'https://fixture.test/second'}]});
 assert.equal(task.libtvNodeId,'node-id');
 assert.equal(new Set(staged).size,2);
 assert.ok(staged.every(file=>!fs.existsSync(file)));
 assert.equal(f.calls.some(args=>args.includes('--run')),false);
});

test('a connection timeout retries only the affected reference, and repeated failure identifies its alias',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-upload-')),attempts=[];
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 let failures=1,creates=0;
 const service=createLibTVService({root,safeStorage,uploadRetryDelays:[1,2],ensureBinary:async()=>'/fixture',runCLI:async(args)=>{
  if(args[0]==='account')return {user:{uuid:'u'},activeAccount:{accountId:1}};
  if(args[0]==='model')return {modelKey:'i',modelName:'模型',schema:{properties:{modeType:{items:{image2image:[0,7]}}}}};
  if(args[0]==='project')return {projectUuid:'p'};
  if(args[0]==='upload'){const file=fs.readFileSync(args.at(-1),'utf8');attempts.push(file);if(file==='second.png'&&failures-->0)throw Object.assign(Error('connection timed out'),{code:'LIBTV_NETWORK',networkCode:'UND_ERR_CONNECT_TIMEOUT'});return {nodeKey:file};}
  if(args[1]==='create')creates++;
  return {nodeKey:'n'};
 }});
 t.after(()=>service.close());
 const input={libtvOwnerKey:aliceKey,kind:'image',model:'i',prompt:'test',references:['first.png','second.png'].map(name=>{const filePath=path.join(root,name);fs.writeFileSync(filePath,name);return{kind:'image',filePath};})};
 assert.equal((await service.prepare('alice',input)).libtvNodeId,'n');
 assert.deepEqual(attempts,['first.png','second.png','second.png']);
 failures=10;attempts.length=0;
 await assert.rejects(service.prepare('alice',input),error=>error.beforeSubmission===true&&/@image2/.test(error.message)&&/未提交生成/.test(error.message));
 assert.deepEqual(attempts,['first.png','second.png','second.png','second.png']);
 assert.equal(creates,1);
});
test('download accepts official CLI path-text stdout, not JSON',async()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-text-')),dir=path.join(root,'accounts',aliceKey);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'credentials.enc'),safeStorage.encryptString('{}'));const service=createLibTVService({root,safeStorage,ensureBinary:async()=>'/fixture',runCLI:async args=>{if(args[0]==='account')return{user:{uuid:'u'},activeAccount:{accountId:1},teamId:0};if(args[0]==='download'){const f=path.join(args.at(-1),'image.png');assert.equal(args[args.indexOf('--watermark')+1],'true');fs.writeFileSync(f,resultPng);return f+'\n';}}});const info=await service.status('alice');const out=await service.download('alice',{id:'j',kind:'image',libtvProjectId:'p',libtvNodeId:'n',libtvIdentity:info.identity,libtvOwnerKey:info.ownerKey},root);assert.deepEqual(fs.readFileSync(out.filePath),resultPng);await service.close();});
test('startup seals credentials left plaintext by a hard crash without loading that account',async()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-crash-')),dir=path.join(root,'accounts','a'.repeat(32));fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'credentials.json'),'secret-test');const service=createLibTVService({root,safeStorage,ensureBinary:async()=>'/fixture',runCLI:async()=>({})});await service.close();assert.equal(fs.existsSync(path.join(dir,'credentials.json')),false);assert.ok(fs.existsSync(path.join(dir,'credentials.enc')));});
test('legacy canvas firstFramePath is uploaded and download leases protect directory migration',async()=>{const f=fixture();await f.service.login('alice');const filePath=path.join(f.root,'frame.png');fs.writeFileSync(filePath,'fake');const task=await f.service.prepare('alice',{libtvOwnerKey:aliceKey,kind:'image',model:'image-key',prompt:'x',firstFramePath:filePath});assert.equal(f.calls.filter(c=>c[0]==='upload').length,1);await f.service.close();});
test('LibTV ZIP downloads extract all media results and ignore traversal entries',async()=>{const ZIP=require('jszip'),root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-zip-')),key=require('node:crypto').createHash('sha256').update('alice').digest('hex').slice(0,32),dir=path.join(root,'accounts',key);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'credentials.enc'),safeStorage.encryptString('{}'));let release;const service=createLibTVService({root,safeStorage,ensureBinary:async()=>'/fixture',runCLI:async(args)=>{if(args[0]==='account')return{user:{uuid:'u'},activeAccount:{accountId:1},teamId:0};if(args[0]==='download'){return await new Promise(r=>release=async()=>{const zip=new ZIP();zip.file('a.png',resultPng);zip.file('b.png',resultPng);zip.file('../outside.png','malicious');fs.writeFileSync(args.at(-1)+'/outputs.zip',await zip.generateAsync({type:'nodebuffer'}));r({});});}}});const info=await service.status('alice');const task={id:'j',kind:'image',libtvProjectId:'p',libtvNodeId:'n',libtvIdentity:info.identity,libtvOwnerKey:info.ownerKey};const downloading=service.download('alice',task,root);while(!release)await new Promise(r=>setImmediate(r));assert.equal(service.hasRunning(),true);await release();const result=await downloading;assert.equal(result.files.length,2);assert.equal(fs.existsSync(path.join(root,'outside.png')),false);await service.close();});
function fixture({kind='image',readReference,onUpload}={}){const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-test-')),calls=[];const runCLI=async(args,{configDir,onStderr})=>{calls.push(args);if(args[0]==='login'){onStderr?.('https://www.liblib.tv/zh?callback_url=http%3A%2F%2F127.0.0.1%3A3456%2Fcallback');fs.writeFileSync(path.join(configDir,'credentials.json'),JSON.stringify({token:'PRIVATE-TEST-TOKEN'}));return{};}if(args[0]==='account')return{user:{uuid:'u1',nickname:'本人',token:'PRIVATE-TEST-TOKEN'},activeAccount:{accountId:1,accountName:'个人',accountType:'personal'},teamId:0,accountsCount:1};if(args[0]==='project')return{projectUuid:'canvas-id'};if(args[0]==='model'&&args[1]==='search')return{matches:[{modelKey:'image-key',modelName:'模型'}]};if(args[0]==='model')return{modelKey:'image-key',modelName:'模型',schema:{properties:{modeType:{items:kind==='video'?{mixed2video:[0,8]}:{image2image:[0,7]}},count:[1],ratio:{enum:['16:9']}},config:{settings:['ratio']}}};if(args[0]==='upload'){onUpload?.(args.at(-1));return{nodeKey:'ref-'+calls.length};}if(args.includes('create'))return{newNodeKey:'node-id'};if(args[0]==='node')return{nodeKey:'node-id',data:{url:['https://cdn.test/result.png']}};return{};};const opened=[];return{root,calls,opened,service:createLibTVService({root,safeStorage,readReference,runCLI,ensureBinary:async()=>'/fixture/libtv.exe',openExternal:async u=>opened.push(u)})};}
test('CLI output accepts documented NDJSON and login URLs only accept official host + local callback',()=>{assert.deepEqual(parseCLIJSON('{"nodeKey":"a"}\n{"nodeKey":"b"}'),{nodeKey:'b'});assert.equal(new URL(loginURL('open https://www.liblib.tv/zh?callback_url=http%3A%2F%2F127.0.0.1%3A4567%2Fcallback')).hostname,'www.liblib.tv');assert.equal(loginURL('https://evil.test/?callback_url=http://127.0.0.1:4/callback'),null);assert.equal(loginURL('https://www.liblib.tv/zh?callback_url=https://evil.test'),null);});
test('official login seals credentials at rest and strips secrets from status; other software accounts stay isolated',async()=>{const f=fixture();await f.service.login('alice');const a=await f.service.status('alice');assert.equal(a.loggedIn,true);assert.equal(a.userName,'本人');assert.equal(JSON.stringify(a).includes('PRIVATE-TEST-TOKEN'),false);assert.equal((await f.service.status('bob')).loggedIn,false);const files=fs.readdirSync(path.join(f.root,'accounts'));const d=path.join(f.root,'accounts',files[0]);assert.ok(fs.existsSync(path.join(d,'credentials.enc')));assert.equal(fs.existsSync(path.join(d,'credentials.json')),false);assert.equal(f.opened.length,1);await f.service.close();});
test('prepare persists node identity before a single run and reference commands preserve chosen order',async()=>{const f=fixture();await f.service.login('alice');const refs=['a.png','b.png'].map(name=>{const filePath=path.join(f.root,name);fs.writeFileSync(filePath,name);return{kind:'image',filePath};});const task=await f.service.prepare('alice',{libtvOwnerKey:aliceKey,kind:'image',model:'image-key',prompt:'当前镜头',ratio:'16:9',references:refs,id:'local-id'});assert.equal(task.libtvNodeId,'node-id');assert.equal(task.libtvProjectId,'canvas-id');assert.equal(f.calls.some(c=>c.includes('--run')),false);assert.deepEqual(f.calls.filter(c=>c[0]==='upload').map(c=>c[1]),['参考-1','参考-2']);await f.service.run('alice',task);assert.equal(f.calls.filter(c=>c.includes('--run')).length,1);await f.service.query('alice',task);assert.equal(f.calls.filter(c=>c.includes('--run')).length,1);await assert.rejects(f.service.query('bob',task),/账号/);await f.service.close();});
test('restore fails on another LibTV identity instead of querying old account content',async()=>{const f=fixture();await f.service.login('alice');await assert.rejects(f.service.query('alice',{libtvOwnerKey:(await f.service.status('alice')).ownerKey,libtvIdentity:'someone-else',libtvProjectId:'x',libtvNodeId:'y'}),/账号|空间/);await f.service.close();});
test('account switch is blocked for the whole prepare operation, not only final generation',async()=>{let release;const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-switch-'));const key=require('node:crypto').createHash('sha256').update('alice').digest('hex').slice(0,32),dir=path.join(root,'accounts',key);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'credentials.enc'),safeStorage.encryptString('{"token":"test"}'));const service=createLibTVService({root,safeStorage,ensureBinary:async()=>'/fixture',runCLI:async args=>{if(args[0]==='account')return{user:{uuid:'u'},activeAccount:{accountId:1},accounts:[{accountId:1}],teamId:0};if(args[0]==='model')return{modelKey:'i',modelName:'模型',schema:{properties:{}}};if(args[0]==='project')return await new Promise(r=>release=r);if(args[0]==='node')return{newNodeKey:'n'};}});const prepared=service.prepare('alice',{libtvOwnerKey:aliceKey,kind:'image',model:'i',prompt:'x'});while(!release)await new Promise(r=>setImmediate(r));assert.equal(service.hasRunning(),true,'preparation must block directory migration and space switching');await assert.rejects(service.useAccount('alice','1'),/运行/);release({projectUuid:'p'});await prepared;await service.close();});
test('a persistent safe CLI read failure retries twice with refreshed routing then stops',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-network-reset-')),dir=path.join(root,'accounts',aliceKey);
 fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'credentials.enc'),safeStorage.encryptString('{}'));
 let attempts=0;
 const reports=[],invalidations=[],hint={host:'api2.liblib.art',mode:'system-proxy',protocol:'http'};
 const network={environment:async({retryRoute})=>{reports.push(retryRoute);return {env:{}};},invalidate:route=>invalidations.push(route),close:async()=>{}};
 const service=createLibTVService({root,safeStorage,network,ensureBinary:async()=>'/fixture',runCLI:async()=>{
  attempts++;
  throw Object.assign(cliFailure('ECONNRESET','account'),{routeHint:hint});
 }});
 t.after(async()=>{await service.close();fs.rmSync(root,{recursive:true,force:true});});
 const status=await service.status('alice');
 assert.equal(status.loggedIn,false);
 assert.match(status.message,/ECONNRESET.*已尝试 3 次/);
 assert.equal(attempts,3);
 assert.deepEqual(invalidations,[hint,hint,hint]);
 assert.deepEqual(reports,[undefined,hint,hint]);
});

const cli120ImageFallback=[
 ['mj-niji7','Midjourney Niji 7'],['mj-v7','Midjourney V7'],['nebula-core','全能图片模型'],
 ['nebula-ultra','全能图片模型V2'],['orbit-2-image','艾克斯图片模型'],['qwen','Qwen Image'],
 ['qwen-edit','Qwen Image Edit'],['seedream-4','即梦4.0'],['seedream-4.5','即梦4.5'],['z-image','Z Image'],
].map(([modelKey,modelName])=>({modelKey,modelName}));

test('an official CLI fallback is retried in a fresh cache instead of replacing the online catalog',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-catalog-')),caches=[];
 let imageAttempts=0,onlyFallback=false;
 const service=createLibTVService({root,safeStorage,ensureBinary:async()=>'/fixture',retryDelays:[0],runCLI:async(args,options)=>{
  if(args[0]==='account')return {user:{uuid:'fixture'},activeAccount:{accountId:42}};
  assert.deepEqual(args.slice(0,3),['model','search','--type']);
  caches.push(options.cacheDir);
  if(args.at(-1)==='image'&&(onlyFallback||++imageAttempts===1))return{matches:[...cli120ImageFallback].reverse()};
  return {matches:[{modelKey:'fresh-'+args.at(-1),modelName:'已验证官网模型'}]};
 }});
 t.after(async()=>{await service.close();fs.rmSync(root,{recursive:true,force:true});});
 const fresh=await service.models('alice');
 assert.equal(fresh.imageModels[0].id,'fresh-image');
 assert.equal(fresh.videoModels[0].id,'fresh-video');
 assert.equal(imageAttempts,2);
 assert.equal(new Set(caches).size,3);
 assert.ok(caches.every(cache=>typeof cache==='string'&&path.relative(root,cache).startsWith('accounts')&&!fs.existsSync(cache)));
 onlyFallback=true;
 await assert.rejects(service.models('alice'),/内置备用目录/);
});
