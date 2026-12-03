const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {setTimeout:pause}=require('node:timers/promises');
if(!process.versions.electron){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz-pool-continuation-electron-'));
 try{
  for(const phase of ['first','restart']){
   const child=spawnSync(require('electron'),[__filename],{windowsHide:true,stdio:'inherit',timeout:60000,
    env:{...process.env,XZ_POOL_CONTINUATION_ROOT:root,XZ_POOL_CONTINUATION_PHASE:phase}});
   if(child.error)throw child.error;
   assert.equal(child.status,0);
  }
 }finally{fs.rmSync(root,{force:true,recursive:true,maxRetries:6,retryDelay:150});}
 return;
}
const {app,BrowserWindow,ipcMain,protocol}=require('electron');
const runtime=process.env.XZ_POOL_CONTINUATION_ASAR||path.join(__dirname,'..');
const {LOCAL_MEDIA_PRIVILEGES}=require(path.join(runtime,'electron/local-media.cjs'));
const {createVideoDownloadStore,runProjectVideoDownload}=require(path.join(runtime,'electron/project-video-download-store.cjs'));
const {exportProjectVideos,completeVideoContainer}=require(path.join(runtime,'electron/project-video-export.cjs'));
const {createJianyingMediaProbe}=require(path.join(runtime,'electron/jianying-media-probe.cjs'));
const root=fs.realpathSync(process.env.XZ_POOL_CONTINUATION_ROOT);
assert.ok(path.basename(root).startsWith('xz-pool-continuation-electron-'));
const phase=process.env.XZ_POOL_CONTINUATION_PHASE;
const profile=path.join(root,'profile'),mediaRoot=path.join(root,'media'),folder=path.join(root,'out');
for(const directory of [profile,mediaRoot,folder])fs.mkdirSync(directory,{recursive:true});
const clip=path.join(mediaRoot,'sample.mp4');
fs.copyFileSync(path.join(__dirname,'../electron/fixtures/preview-seek.mp4'),clip);
const scope=[mediaRoot,'wave-three-isolated','qa-project','legacy'];
const project={id:scope[2],name:'隔离协作项目'};
const jobs=[1,3,5,14].flatMap(episode=>[1,2].flatMap(scene=>Array.from({length:episode===1?2:1},(_,i)=>({
 id:'pool-'+episode+'-'+scene+'-'+(i+1),kind:'video',status:'success',projectId:project.id,
 provider:'libtv',shotId:'pool-'+episode+'-'+scene,shotLabel:episode+'-'+scene+'-1',
}))));
const failures=['pool-5-1-1','pool-14-1-1'];
const requests=[],picks=[],checked=[];
let blocked=new Set(phase==='first'?failures:[]);
const store=createVideoDownloadStore(path.join(profile,'state'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{scheme:'xzmedia',privileges:LOCAL_MEDIA_PRIVILEGES}]);
app.on('window-all-closed',()=>{});

app.whenReady().then(async()=>{
 let server,win,code=0;
 const probes=new Map();
 try{
  ipcMain.handle('xz-pool-continuation',async(event,method,request)=>{
   assert.equal(request.projectId,project.id);
   assert.equal(request.storyboardVersionId,'legacy');
   if(method==='pending')return store.pending(scope);
   if(method==='clear')return store.clear(scope,request.retryToken);
   assert.equal(method,'download');
   return runProjectVideoDownload({store,scope,retryToken:request.retryToken,
    options:async()=>{picks.push(request.ids);return {...request,folder,projectFolder:project.name};},
    exportVideos:options=>exportProjectVideos({...options,jobs,media:[],project,mediaRoot,
     async validateVideo(file){
      checked.push(file);
      if(!await completeVideoContainer(file))return false;
      const directory=file.startsWith(mediaRoot+path.sep)?mediaRoot:folder;
      if(!probes.has(directory))probes.set(directory,await createJianyingMediaProbe({BrowserWindow,dataDir:directory}));
      const video=await probes.get(directory).read(file,'video',{decodeFrame:true,verifyEnd:true});
      return !!video?.duration;
     },
     async localizeLibTV(job){
      requests.push(job.id);
      if(blocked.has(job.id))throw Object.assign(Error('simulated disconnected provider'),{code:'LIBTV_ORIGINAL_ACCOUNT'});
      return {filePath:clip};
     },
     onProgress:value=>event.sender.send('xz-pool-continuation-progress',{...value,requestId:request.requestId}),
    }),
   });
  });
  const preload=path.join(root,'continuation-preload.cjs');
  fs.writeFileSync(preload,"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('poolContinuation',{invoke:(...args)=>ipcRenderer.invoke('xz-pool-continuation',...args),onProgress:callback=>{const handler=(_,value)=>callback(value);ipcRenderer.on('xz-pool-continuation-progress',handler);return()=>ipcRenderer.removeListener('xz-pool-continuation-progress',handler)}})");
  const {createServer}=await import('vite'),fixture='scripts/fixtures/wave-three-ui.html';
  server=await createServer({root:path.join(__dirname,'..'),configFile:false,cacheDir:path.join(root,'vite'),
   optimizeDeps:{entries:[fixture]},server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
  await server.listen();
  const local=server.resolvedUrls.local[0],external=[];
  win=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{preload,sandbox:true,contextIsolation:true,backgroundThrottling:false}});
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},({url},callback)=>{
   const cancel=!url.startsWith(local);if(cancel)external.push(url);callback({cancel});
  });
  const run=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
  const wait=async(fn,...args)=>{
   for(let i=0;i<200;i++){const result=await run(fn,...args);if(result)return result;await pause(40);}
   throw Error('等待超时 '+fn+' '+JSON.stringify(args));
  };
  const click=(selector,label)=>wait((selector,label)=>{
   const item=[...document.querySelectorAll(selector)].find(node=>node.getClientRects().length&&!node.disabled&&node.textContent.trim()===label);
   if(!item)return false;item.click();return true;
  },selector,label);
  const status=text=>wait(text=>document.querySelector('.video-pool-download-summary')?.textContent.includes(text),text);
  const rail=label=>click('.collab-rail button',label);
  const destination=job=>path.join(folder,project.name,'第'+job.shotLabel.split('-')[0]+'集',job.shotLabel+'-'+job.id+'.mp4');
  await win.loadURL(local+fixture+'?pool-continuation');
  await click('#app-sidebar button','项目协作');
  await wait(()=>!!document.querySelector('.collab-hub,.collab-rail'));
  if(!await run(()=>!!document.querySelector('.collab-rail')))await click('.collab-hub button','进入项目');
  await rail('视频池');
  const full=()=>click('.video-pool-header-actions button','下载全剧（10）');
  const retry=()=>click('.video-pool-download-summary button','仅重试未完成');
  if(phase==='first'){
   await full();
   await status('已下载 8 条，2 条未完成');
   assert.equal(requests.length,10);
   for(const width of [1280,1600,1920]){
    win.setContentSize(width,900);
    await rail('资产');await rail('视频池');
    await status('已下载 8 条，2 条未完成');
    await click('.video-pool-download-report summary','查看未完成镜头');
    assert(await run(()=>document.querySelector('.video-pool-download-report details[open]').textContent.includes('5-1-1')));
    assert(await run(()=>document.documentElement.scrollWidth<=innerWidth));
   }
   assert.equal(picks.length,1);
   console.log('PASS three widths and video-pool remount; pending 2 survives');
  }else{
   await status('已下载 8 条，2 条未完成');
   const before=fs.statSync(destination(jobs[0]),{bigint:true}).mtimeNs;
   await retry();await status('下载齐全 · 已下载 10 条');
   assert.deepEqual(requests,failures);
   assert.equal(picks.length,0);
   assert.equal((await store.pending(scope)).retryToken,undefined);
   assert.equal(fs.statSync(destination(jobs[0]),{bigint:true}).mtimeNs,before);
   requests.length=0;checked.length=0;
   blocked=new Set([jobs[0].id,jobs[1].id]);
   fs.unlinkSync(destination(jobs[2]));
   fs.truncateSync(destination(jobs[3]),0);
   fs.writeFileSync(destination(jobs[4]),'隔离无关文件');
   await full();await status('已下载 2 条，已存在跳过 7 条，1 条未完成');
   assert.deepEqual([...requests].sort(),[jobs[2].id,jobs[3].id].sort());
   assert.equal(fs.readFileSync(destination(jobs[4]),'utf8'),'隔离无关文件');
   assert.equal(checked.length,2);
   await click('.video-pool-download-summary button','忽略未完成');
   await wait(()=>!document.querySelector('.video-pool-download-summary'));
   assert.equal((await store.pending(scope)).retryToken,undefined);
   console.log('PASS process restart, original output, 7 offline skips, 2 repairs, 1 preserved collision, clear');
  }
  assert.deepEqual(external,[]);
  assert.equal(await run(()=>waveThree.attemptedPaid.length),0);
 }catch(error){console.error(error);code=1;}
 finally{
  for(const probe of probes.values())probe.close();
  win?.destroy();server?.httpServer?.closeAllConnections();
  if(server)await Promise.race([server.close(),pause(1000)]);
  app.exit(code);
 }
}).catch(error=>{console.error(error);app.exit(1);});
