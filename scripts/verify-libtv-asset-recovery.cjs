// Real Electron + local project media store. Only the official connector transport is simulated.
const {app,BrowserWindow,ipcMain,nativeImage,protocol,safeStorage}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {setTimeout:pause}=require('node:timers/promises');
const {createLocalCollabService}=require('../electron/local-collab-service.cjs');
const {createLocalProjectMedia}=require('../electron/local-project-media.cjs');
const {createGenerationJobs}=require('../electron/generation-jobs.cjs');
const {createLibTVService}=require('../electron/libtv-service.cjs');
const {verifyReceipt}=require('../electron/libtv-asset-recovery.cjs');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-recover-libtv-'));
const automatic=process.argv.includes('--automatic');
const account={id:'wave-three-isolated',username:'qa',isProducer:true};
app.setPath('userData',root);
app.setPath('sessionData',root);
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{scheme:'xzmedia',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
app.whenReady().then(async()=>{
 let server,win,connector,exitCode=0;
 try {
  const {createServer}=await import('vite');
  server=await createServer({root:path.resolve(__dirname,'..'),configFile:false,cacheDir:path.join(root,'vite'),optimizeDeps:{entries:['scripts/fixtures/wave-three-ui.html']},server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
  await server.listen();
  const base=server.resolvedUrls.local[0];
  const media=createLocalProjectMedia({root:path.join(root,'media')});
  const local=createLocalCollabService({cloud:{listProjects:async()=>[]},getSession:()=>({token:'fixture',account}),getDirectory:()=>root,mediaFor:()=>media});
  const store=await local.createProject({name:'隔离原图恢复',script:'第一集\n1-1 门口 日 内',episodes:[{number:1,title:'第一集',content:'1-1 门口 日 内'}]});
  const asset=await local.createAsset({projectId:store.id,category:'character',name:'【隔离人物-常服】',description:'测试',episodes:[1]});
  const ownerKey=crypto.createHash('sha256').update(account.id).digest('hex').slice(0,32);
  const legacy=path.join(root,'connector','accounts',ownerKey);
  fs.mkdirSync(legacy,{recursive:true});
  assert.ok(safeStorage.isEncryptionAvailable(),'系统凭据加密必须可用');
  const syntheticCredential=JSON.stringify({fixture:'synthetic-slot-credential'});
  fs.writeFileSync(path.join(legacy,'credentials.enc'),safeStorage.encryptString(syntheticCredential));
  const png=nativeImage.createFromBitmap(Buffer.alloc(4*3*4,255),{width:4,height:3}).toPNG();
  let downloads=0,paid=0,saveAttempts=0,remote='idle',reads=0;
  const runCLI=async(args)=>{
   if(args.includes('--run')){paid++;throw Error('隔离环境不允许生成');}
   if(args[0]==='account')return {user:{uuid:'test-libtv',nickname:'测试账号'},activeAccount:{accountId:1},teamId:0};
   if(args[0]==='node'){
    reads++;
    const url=!automatic||remote==='done'?['https://cdn.example.test/original.png']:[];
    const status=({queued:0,running:1,done:2})[remote];
    return {nodeKey:'node',nodeType:'image',data:{url,params:{},...(automatic&&status!==undefined?{taskInfo:{
     status,taskId:'already-submitted',loading:status!==2,progressPercent:status===1?46:status===0?1:100}}:{})}};
   }
   assert.equal(args[0],'download');
   assert.ok(args.includes('--watermark'));
   const output=args[args.indexOf('-o')+1];
   for(const name of ['02.png','01.png'])fs.writeFileSync(path.join(output,name),png);
   downloads++;
   return {};
  };
  connector=createLibTVService({root:path.join(root,'connector'),safeStorage,ensureBinary:async()=>'/mock/libtv',runCLI});
  const info=await connector.status(account.id);
  assert.ok(info.identity);
  const receipt={id:'synthetic-recovery',provider:'libtv',status:automatic?'uncertain':'downloading',...(automatic?{referenceAccountId:account.id,remoteStatus:'awaiting-confirmation',libtvKnownUnsent:true}:{}),kind:'image',libtvOwnerKey:ownerKey,libtvIdentity:info.identity,libtvNodeId:'node',libtvProjectId:'original',libtvCanvasUrl:'https://www.liblib.tv/canvas?projectId=original',projectId:store.id,assetId:asset.id};
  fs.writeFileSync(path.join(root,'generation-jobs.json'),JSON.stringify([receipt]));
  const jobs=createGenerationJobs(root,{libtvService:connector,onLibTVUpdate:row=>{if(automatic&&win)win.webContents.send('fixture-libtv-result',row);}});
  ipcMain.handle('fixture-state',()=>receipt);
  ipcMain.handle('fixture-call',async(_,method,p)=>{
   if(['listProjects','getProject','listAssets','listMedia'].includes(method))return local[method](p);
   if(method==='generationList')return jobs.list();
   if(method==='refresh'){
    const job=jobs.list()[0];
    await verifyReceipt({manager:jobs,service:connector,job,owner:account.id,payload:p,checkProject:async(id,a)=>assert.ok((await local.listAssets({projectId:id})).some(row=>row.id===a))});
    if(p.inspectOnly)return {provider:'libtv',id:job.id,libtvCanvasUrl:job.libtvCanvasUrl,warning:'原图等待下载'};
    return jobs.refresh({id:receipt.id,accountId:account.id,manual:true});
   }
   assert.equal(method,'attach');saveAttempts++;
   if(!automatic&&saveAttempts===1)throw Error('模拟断线，保存失败');
   return local.attachGeneratedAssetImage(p);
  });
  const preload=path.join(root,'preload.cjs');
  fs.writeFileSync(preload,"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('receiptFixture',{state:()=>ipcRenderer.invoke('fixture-state'),call:(m,p)=>ipcRenderer.invoke('fixture-call',m,p),onResult:fn=>{const listener=(_,data)=>fn(data);ipcRenderer.on('fixture-libtv-result',listener);return()=>ipcRenderer.removeListener('fixture-libtv-result',listener);}});");
  win=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{preload,backgroundThrottling:false}});
  const external=[];
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},({url},cb)=>{if(!url.startsWith(base))external.push(url);cb({cancel:!url.startsWith(base)});});
  protocol.handle('xzmedia',async({url})=>{
   const file=decodeURIComponent(new URL(url).pathname.slice(1));
   assert.ok(fs.realpathSync(file).startsWith(fs.realpathSync(root)+path.sep));
   return new Response(await fs.promises.readFile(file),{headers:{'content-type':'image/png'}});
  });
  const run=js=>win.webContents.executeJavaScript(js,true);
  const wait=async js=>{for(let i=0;i<150;i++){const ok=await run(js);if(ok)return ok;await pause(60);}throw Error('等待超时 '+js+' '+(await run('document.body.innerText')).slice(-700));};
  const click=(label,sel='button')=>wait('(()=>{const b=[...document.querySelectorAll('+JSON.stringify(sel)+')].find(b=>!b.disabled&&b.getClientRects().length&&b.textContent.trim()==='+JSON.stringify(label)+');if(!b)return false;b.click();return true})()');
  await win.loadURL(base+'scripts/fixtures/wave-three-ui.html?libtv-recovery'+(automatic?'&automatic':''));
  await click('项目协作','#app-sidebar button');
  await wait("!!document.querySelector('.collab-rail,.collab-hub')");
  if(!await run("!!document.querySelector('.collab-rail')"))await click('进入项目','.collab-hub button');
  await click('资产','.collab-rail button');
  if(automatic){
   let clock=Date.now();
   const monitor=require('../electron/generation-monitor.cjs').createGenerationMonitor({jobs:()=>jobs,
    authorize:async()=>account,getProfiles:async()=>[],now:()=>clock});
   for(const [stage,label] of [['queued','官网排队中'],['running','官网生成中'],['done','']]){
    remote=stage;clock+=10000;
    const before=reads;
    await monitor.pump();
    assert.ok(reads>before,'巡检必须实际查询官网模拟节点');
    if(label)await wait("document.querySelector('.image-recovery-panel')?.innerText.includes("+JSON.stringify(label)+")");
   }
  }else{
  await click('查询原任务');
  await wait("document.querySelector('.image-recovery-panel')?.innerText.includes('原图等待保存')");
  assert.equal(downloads,1);
  await click('继续保存图片');
  }
  await wait("!![...document.querySelectorAll('.collab-asset-image-button img')].find(img=>img.complete&&img.naturalWidth===4&&img.naturalHeight===3)");
  for(const width of [1280,1600,1920]){
   win.setContentSize(width,900);await wait('innerWidth==='+width);
   assert.equal(await run('!!document.querySelector("[aria-label=图片结果恢复]")'),false);
   assert.ok(await run('document.documentElement.scrollWidth<=innerWidth'));
  }
  const row=(await local.listAssets({projectId:store.id}))[0];
  assert.equal(row.images.length,1);
  const job=jobs.list()[0];
  await Promise.all([1,2].map(()=>local.attachGeneratedAssetImage({projectId:store.id,assetId:asset.id,filePath:job.filePath,accountId:account.id})));
  assert.equal((await local.listAssets({projectId:store.id}))[0].images.length,1);
  assert.deepEqual([downloads,saveAttempts,paid],[1,automatic?1:2,0]);assert.deepEqual(external,[]);
  assert.equal(job.referenceAccountId,account.id);
  assert.equal(fs.existsSync(path.join(legacy,'credentials.json')),false);
  const sealed=fs.readFileSync(path.join(legacy,'credentials.enc'));
  assert.equal(sealed.includes('synthetic-slot-credential'),false);
  assert.equal(safeStorage.decryptString(sealed),syntheticCredential);
  console.log(JSON.stringify({widths:[1280,1600,1920],downloads,saveAttempts,paid,images:1,pixels:[4,3],legacyClaim:!automatic,automatic,systemEncryption:true}));
 }catch(e){exitCode=1;console.error(e);}
 finally{win?.destroy();await connector?.close();await server?.close();app.exit(exitCode);}
});
