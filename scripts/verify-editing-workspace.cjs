const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
if(!process.versions.electron){
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 const output=spawnSync(require('electron'),[__filename],{windowsHide:true,env,stdio:'inherit',timeout:210000});
 if(output.error)throw output.error;
 assert.equal(output.status,0);
 return;
}
const {app,BrowserWindow,WebContentsView,session,ipcMain,protocol,webContents}=require('electron');
const {createProjectEditing}=require('../electron/project-editing.cjs');
const {storyboardWorkspaceProject}=require('../cloud-backend/shared/storyboard-workspaces.cjs');
const {createJianyingMediaProbe}=require('../electron/jianying-media-probe.cjs');
const {LOCAL_MEDIA_PRIVILEGES,createLocalMediaHandler}=require('../electron/local-media.cjs');
const {writeJsonAtomic}=require('../electron/atomic-json.cjs');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'xz217-isolated-'));
const dataDir=path.join(root,'data'),mediaDir=path.join(dataDir,'画布素材'),profile=path.join(root,'profile');
fs.mkdirSync(mediaDir,{recursive:true});fs.mkdirSync(profile);
app.setPath('userData',profile);app.setPath('sessionData',profile);
app.commandLine.appendSwitch('disable-background-networking');
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{scheme:'xzmedia',privileges:LOCAL_MEDIA_PRIVILEGES}]);
app.on('window-all-closed',()=>{});
const clip=path.join(mediaDir,'sample.mp4');
fs.copyFileSync(path.join(__dirname,'../electron/fixtures/preview-seek.mp4'),clip);
let mode='local',role='producer',win,server,controller;
let selectedInstall=null;
const paid=[],history=[],shared=[];
let currentRequest;
let lastRect;
const baseEpisode={episodeNumber:1,title:'第1集',script:'隔离对白。',storyboardPrompts:[{id:'original-0',label:'1-1-1'}],
 storyboardEditions:{'edition:test-short':{storyboardPrompts:[{id:'sbv:alternate-0',label:'1-1-1'},{id:'sbv:alternate-1',label:'1-1-2'}]}}};
const project=()=>({id:'qa-project',myRole:role,name:'剪辑隔离项目',storageMode:mode,script:'第一集\n隔离对白。',episodes:[baseEpisode]});
const row=(id,shotId,storyboardVersionId)=>({id,shotId,projectId:'qa-project',referenceAccountId:'qa-account',storyboardVersionId,
 shotLabel:shotId.endsWith('alternate-1')?'1-1-2':'1-1-1',episode:1,kind:'video',status:'success',resultDomain:'storyboard',filePath:clip});
const isStudio=contents=>contents.getURL().includes('/projects/')&&!contents.getURL().includes('wave-three-ui');

app.whenReady().then(async()=>{
 let code=0;
 try{
  await writeJsonAtomic(path.join(dataDir,'editing-studio-location.json'),{path:path.join(root,'absent')});
  const {createServer}=await import('vite');
  const urlFixture='scripts/fixtures/wave-three-ui.html';
  server=await createServer({root:path.join(__dirname,'..'),configFile:false,cacheDir:path.join(root,'vite'),optimizeDeps:{entries:[urlFixture]},
   server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
  await server.listen();
  const url=server.resolvedUrls.local[0];
  win=new BrowserWindow({width:1280,height:950,show:true,webPreferences:{preload:path.join(__dirname,'fixtures/editing-test-preload.cjs'),sandbox:true}});
  win.webContents.session.protocol.handle('xzmedia',createLocalMediaHandler(()=>dataDir));
  const blocked=[];
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},({url:address},callback)=>{
   if(address.startsWith(url))callback({cancel:false});else{blocked.push(address);callback({cancel:true});}
  });
  controller=createProjectEditing({
   account:()=> 'qa-account',directory:()=>dataDir,mediaDir:()=>mediaDir,storageLocked:()=>false,
   getProject:async()=>project(),projectVersion:storyboardWorkspaceProject,
   listAssets:async()=>[],listMedia:async()=>shared,ledger:()=>({}),jobs:()=>[
    row('one','original-0','legacy'),row('two','sbv:alternate-0','edition:test-short'),row('three','sbv:alternate-1','edition:test-short'),
   ],isLocal:()=>mode==='local',viewOptions:()=>({BrowserWindow,WebContentsView,session,window:win}),
   notify:value=>win.webContents.send('qa-editing-progress',value),
   chooseInstallation:async()=>selectedInstall,probe:directory=>createJianyingMediaProbe({BrowserWindow,dataDir:directory}),
   readSkill:async()=> '隔离剪辑规则',
   text:async({text})=>{history.push(text);return '隔离模型回复';},
   download:()=>assert.fail('隔离媒体不需要外网下载'),
   upload:async payload=>{const record={id:'shared-'+shared.length,filename:'film.mp4',note:payload.note,kind:'video'};shared.push(record);return record;},
  });
  ipcMain.handle('qa-project-editing',(_event,request)=>{history.push(request.action);if(request.action==='open')currentRequest=request;if(request.action==='bounds')lastRect=request.rect;return controller.handle(request).catch(error=>{if(error.message==='剪辑工作区已离开')return null;throw error;});});
  const run=code=>win.webContents.executeJavaScript(code);
  const wait=async (expression,ms=12000)=>{
   const expires=Date.now()+ms;
   let last;
   while(Date.now()<expires){const value=await run(expression);if(value)return value;last=value;await delay(45);}
   const errors=await run("document.querySelector('.editing-error')?.textContent||''");
   throw Error('界面等待超时 '+expression+' '+errors+' '+last+' '+JSON.stringify(history.slice(-10))+' '+await run("document.querySelector('.project-editing')?.innerText.slice(0,1000)||''"));
  };
  const click=(selector,label)=>wait(`(()=>{const button=[...document.querySelectorAll(${JSON.stringify(selector)})].find(item=>!item.disabled&&item.getClientRects().length&&(item.getAttribute('aria-label')===${JSON.stringify(label)}||item.textContent.trim()===${JSON.stringify(label)}));if(!button)return false;button.click();return true})()`);
  const has=text=>wait(`document.body.textContent.includes(${JSON.stringify(text)})`);
  for(const width of [1280,1600,1920]){
   win.setSize(width,950);
   for(mode of ['local','cloud']){
    await controller.revoke();
    await win.loadURL(url+urlFixture+'?prompt-workspaces&editing-workspace&mode='+mode);
    await click('#app-sidebar button','项目协作');
    if(!await run("!!document.querySelector('.collab-rail')"))await click('.collab-hub button','进入项目');
    await click('.collab-rail button','剪辑');
    await has('连接 OpenFilm');
    assert.equal(await run("document.querySelector('.collab-rail button.active').previousElementSibling.textContent.trim()"),'视频池');
    assert.equal(await run("!![...document.querySelectorAll('.editing-subtools button')].find(x=>x.textContent.includes('上传到云端'))"),mode==='cloud');
    await click('.editing-tools button','全剧素材');
    await has('1-1-1');
    await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    assert.equal(await run("document.querySelector('.project-editing').scrollWidth<=document.querySelector('.project-editing').clientWidth+1"),true);
    console.log('PASS Editing',width,mode,'read-only preview, navigation and layout');
   }
  }
  selectedInstall=process.env.XINGZHOU_OPENFILM_FIXTURE||'D:/Openfilm';
  await click('.project-editing button','选择安装位置');
  await wait("!!document.querySelector('.editing-studio-frame')",30000);
  const contents=webContents.getAllWebContents().find(isStudio);
  assert.ok(contents,'real OpenFilm WebContentsView');
  const native=win.contentView.children.find(child=>child.webContents===contents);
  assert.ok(native);
  for(const width of [1280,1600,1920]){
   win.setSize(width,950);
   win.show();
   await delay(180);
   const bounds=native.getBounds();
   assert.ok(bounds.width>150&&bounds.height>150&&bounds.x+bounds.width<=win.getContentSize()[0],JSON.stringify(bounds));
   await click('.editing-tools button','全剧素材');
   await delay(100);
   assert.equal(native.getVisible(),false);
   await click('[aria-modal=true] button','关闭对话框');
   await wait("!document.querySelector('[aria-modal=true]')");
   if(!win.isVisible())win.show();
   for(let settle=0;settle<40&&!native.getVisible();settle++)await delay(45);
   assert.equal(native.getVisible(),true,JSON.stringify({lastRect,contents:win.getContentSize(),zoom:win.webContents.getZoomFactor(),nativeBounds:native.getBounds(),window:[win.isVisible(),win.isMinimized()],page:await run("({hidden:document.hidden,inner:[innerWidth,innerHeight],box:document.querySelector('.editing-studio-frame')?.getBoundingClientRect().toJSON()})")}));

   console.log('PASS embedded OpenFilm bounds and modal avoidance',width);
  }
  const ruler="[data-timeline] [data-zoom-layer=content][role=slider]";
  let head;
  for(let i=0;i<120&&!head;i++){
   head=await contents.executeJavaScript(`(()=>{const node=document.querySelector(${JSON.stringify(ruler)});return node&&[node.getAttribute('aria-valuenow'),node.getAttribute('aria-valuemax')];})()`);
   if(!head)await delay(45);
  }
  assert.ok(head&&Number(head[0])>=0&&Number(head[1])>0,'Native timeline exposes playhead in milliseconds');
  const pid=contents.getOSProcessId();
  await click('.editing-tools button','独立窗口');
  assert.ok(BrowserWindow.getAllWindows().some(other=>other!==win&&other.getTitle().includes('剪辑')));
  for(const other of BrowserWindow.getAllWindows())if(other!==win&&other.getTitle().includes('剪辑'))other.close();
  await click('.editing-tools button','剪辑助手');
  await run("(()=>{const input=document.querySelector('.editing-assistant textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'请推荐剪辑');input.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await click('.editing-assistant button','发送');
  await has('隔离模型回复');
  assert.ok(history.some(text=>typeof text==='string'&&/"playheadMs":\d+/.test(text)), 'Host assistant received the native playhead position');
  assert.ok(currentRequest?.entryId);
  const exported=await controller.handle({...currentRequest,action:'export',formats:['mp4'],skill:'company'});
  assert.deepEqual(exported.errors,[]);
  assert.equal(exported.completed,1);
  assert.equal(shared.length,0);
  const uploaded=await controller.handle({...currentRequest,action:'share'});
  assert.equal(uploaded.kind,'video');
  await controller.handle({...currentRequest,action:'share'});
  assert.equal(shared.length,1);
  console.log('PASS mock manual share and duplicate suppression after real local render');
  await click('.editing-tabs button','添加剪辑版本');
  await click('[role=dialog] button','添加');
  await has('30 秒分集');
  await wait("document.querySelector('.editing-tabs button[aria-pressed=true]')?.textContent==='30 秒分集'");
  const version=await run("document.querySelector('.editing-tabs button[aria-pressed=true]')?.textContent");
  assert.equal(version,'30 秒分集');
  for(let i=0;i<60&&!contents.isDestroyed();i++)await delay(50);
  assert.equal(contents.isDestroyed(),true);
  const platform=await controller.handle({...currentRequest,action:'derive',versionId:'platform:30',skill:'company'});
  assert.deepEqual(platform.reused,[1]);
  assert.equal(platform.count,1);
  assert.equal(await controller.handle({...currentRequest,action:'add-version',kind:'platform',seconds:45}),'platform:45');
  const alternate=await controller.handle({...currentRequest,action:'derive',versionId:'platform:45',skill:'company'});
  assert.deepEqual(alternate.reused,[1]);
  assert.equal(alternate.count,1);
  const highlight=await controller.handle({...currentRequest,action:'add-entry',versionId:'highlights',title:'隔离高光'});
  assert.match(highlight,/^entry:/);
  const custom=await controller.handle({...currentRequest,action:'add-version',kind:'custom',title:'精剪'});
  assert.match(custom,/^custom:/);
  await wait("!!document.querySelector('select[aria-label=\"项目提示词版本\"]')");
  await run("(()=>{const el=document.querySelector('select[aria-label=\"项目提示词版本\"]');const o=[...el.options].find(x=>x.value!==el.value);el.value=o.value;el.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await wait("![...document.querySelectorAll('.editing-tabs button')].some(x=>x.textContent.includes('30 秒分集'))");
  await click('.collab-rail button','视频池');
  assert.equal(await run("!!document.querySelector('.project-editing')"),false);
  role='artist';
  await assert.rejects(()=>controller.handle({action:'load',projectId:'qa-project',clientId:'artist',storyboardVersionId:'legacy'}),/没有此项目/);
  assert.equal(paid.length,0);
  assert.deepEqual(await run('waveThree.attemptedPaid'),[]);
  assert.equal(shared.length,1);
  console.log('PASS real OpenFilm Studio, pop-out, simulated text router, prompt version isolation, role rejection, no automatic upload and teardown',pid);
 }catch(error){console.error(error);code=1;}
 finally{
  await controller?.revoke(true);win?.destroy();await server?.close();
  try{fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:150});}catch(error){if(error.code!=='EPERM')console.error(error);}
  app.exit(code);
 }
});
