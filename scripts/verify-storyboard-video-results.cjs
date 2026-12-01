const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {setTimeout:pause}=require('node:timers/promises');

const temp=fs.realpathSync(os.tmpdir());
if(!process.versions.electron){
 const root=fs.mkdtempSync(path.join(temp,'xz-shot-video-results-'));
 try{
  const env={...process.env,XZ_SHOT_VIDEO_RESULTS_ROOT:root};
  delete env.ELECTRON_RUN_AS_NODE;
  const child=spawnSync(require('electron'),[__filename],{env,windowsHide:true,stdio:'inherit',timeout:150000});
  if(child.error)throw child.error;
  assert.equal(child.status,0);
 }finally{
  if(path.dirname(fs.realpathSync(root))===temp)fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:200});
 }
 return;
}

const {app,BrowserWindow,protocol}=require('electron');
const {LOCAL_MEDIA_PRIVILEGES,createLocalMediaHandler}=require('../electron/local-media.cjs');
const {createJianyingMediaProbe}=require('../electron/jianying-media-probe.cjs');
const {exportJianyingDraft}=require('../electron/jianying-draft.cjs');
const {exportProjectVideos}=require('../electron/project-video-export.cjs');
const {createGenerationJobs}=require('../electron/generation-jobs.cjs');
const {importStoryboardVideos}=require('../electron/storyboard-video-import.cjs');

const root=fs.realpathSync(process.env.XZ_SHOT_VIDEO_RESULTS_ROOT);
assert.equal(path.dirname(root),temp);
assert(path.basename(root).startsWith('xz-shot-video-results-'));
const profile=path.join(root,'profile'),dataDir=path.join(root,'data'),mediaRoot=path.join(dataDir,'画布素材');
fs.mkdirSync(profile);fs.mkdirSync(mediaRoot,{recursive:true});
app.setPath('userData',profile);app.setPath('sessionData',profile);
app.commandLine.appendSwitch('disable-background-networking');
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{scheme:'xzmedia',privileges:LOCAL_MEDIA_PRIVILEGES}]);
app.on('window-all-closed',()=>{});

async function verifyFiles(){
 const source=path.join(root,'external.mp4'),spare=path.join(root,'another-original.mp4');
 const testVideo=path.join(__dirname,'../electron/fixtures/preview-seek.mp4');
 fs.copyFileSync(testVideo,source);fs.copyFileSync(testVideo,spare);
 const data=fs.readFileSync(source),jobs=createGenerationJobs(mediaRoot);
 const shot={id:'sbv:fixture',label:'1-1-1',storyboardPublicationId:'test'};
 const project={id:'qa',myRole:'producer',name:'隔离验证',storyboardVersionId:'edition:short',episodes:[{storyboardPrompts:[shot]}]};
 const probe=await createJianyingMediaProbe({BrowserWindow,dataDir});
 try{
  const imported=await importStoryboardVideos({dataDir,mediaRoot,project,shot,owner:'fixture',pick:async()=>[source,spare],
   probe:file=>probe.read(file,'video'),guard:async()=>{},record:rows=>jobs.recordImportedVideos(rows)});
  assert.equal(imported.imported.length,2);
  assert.deepEqual(imported.errors,[]);
  const [clip,keep]=imported.imported;
  fs.unlinkSync(source);
  assert.deepEqual(await probe.read(clip.filePath,'video'),{duration:3000000,width:320,height:180});
  assert.deepEqual(fs.readFileSync(clip.filePath),data);
  const share=require('../electron/video-sharing.cjs').createVideoSharing({
   getJob:id=>jobs.list().find(row=>row.id===id),getProject:async()=>project,listMedia:async()=>[],
   download:()=>assert.fail('托管视频无需再下载'),guard:async()=>{},
   upload:async payload=>{
    assert.deepEqual(fs.readFileSync(payload.filePath),data);
    assert.match(payload.note,/[prompt-version:edition:short]/);
    return {id:'shared-fixture'};
   },saveLocal:()=>{},markRecorded:(id,mediaId)=>jobs.markRecorded({id,mediaId}),
  });
  assert.equal((await share({projectId:project.id,jobId:clip.id,owner:'fixture',storyboardVersionId:'edition:short'})).id,'shared-fixture');
  for(const layout of ['episodes','flat']){
   const folder=path.join(root,layout);fs.mkdirSync(folder);
   assert.deepEqual(await exportProjectVideos({project,mediaRoot,layout,folder,ids:[{jobId:clip.id}],jobs:jobs.list(),media:[]}),{completed:1,errors:[]});
   const dest=path.join(folder,project.name,...(layout==='episodes'?['第1集']:[]),`1-1-1-${clip.id}.mp4`);
   assert.deepEqual(fs.readFileSync(dest),data);
   if(layout==='flat')assert(!fs.existsSync(path.join(folder,project.name,'第1集')));
  }
  const drafts=path.join(root,'drafts');fs.mkdirSync(drafts);
  const draft=await exportJianyingDraft({project,jobs:jobs.list(),media:[],selection:{ids:[{jobId:clip.id}]},folder:drafts,dataDir,probe:probe.read,guard:async()=>{}});
  assert.equal(draft.shots,1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(draft.folder,'draft_content.json'),'utf8')).duration,3000000);
  jobs.hideProjectVideos({projectId:project.id,ids:[keep.id]});
  assert.deepEqual(fs.readFileSync(spare),data);
  assert.equal(jobs.list().length,1);
  console.log('PASS real MP4 metadata, source independence, manual cloud-share simulation, both download layouts and Jianying draft');
  return clip.filePath;
 }finally{probe.close();}
}

app.whenReady().then(async()=>{
 let server,win,code=0;
 try{
  const realClip=await verifyFiles();
  const fixture='scripts/fixtures/wave-three-ui.html',repo=path.join(__dirname,'..');
  const {createServer}=await import('vite');
  server=await createServer({root:repo,configFile:false,cacheDir:path.join(profile,'vite'),optimizeDeps:{entries:[fixture]},server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
  await server.listen();
  const url=server.resolvedUrls.local[0];
  win=new BrowserWindow({width:1280,height:950,show:false,webPreferences:{backgroundThrottling:false}});
  win.webContents.session.protocol.handle('xzmedia',createLocalMediaHandler(()=>dataDir));
  const outbound=[];
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},({url:target},callback)=>{
   const cancel=!target.startsWith(url);
   if(cancel)outbound.push(target);
   callback({cancel});
  });
  const run=code=>win.webContents.executeJavaScript(code);
  const wait=async code=>{
   for(let attempt=0;attempt<120;attempt++){const value=await run(code);if(value)return value;await pause(50);}
   throw Error('界面等待超时 '+code);
  };
  const click=(selector,label,partial=false)=>wait(`(()=>{const button=[...document.querySelectorAll(${JSON.stringify(selector)})].find(node=>!node.disabled&&node.getClientRects().length&&(node.getAttribute('aria-label')===${JSON.stringify(label)}||(${partial}?node.textContent.includes(${JSON.stringify(label)}):node.textContent.trim()===${JSON.stringify(label)})));if(!button)return false;button.click();return true;})()`);
  const section=label=>click('.collab-rail button',label);
  const nav=label=>click('#app-sidebar button',label);
  const choose=(label,id)=>wait(`(()=>{const node=document.querySelector('select[aria-label="${label}"]');if(!node||![...node.options].some(option=>option.value===${JSON.stringify(id)}))return false;node.value=${JSON.stringify(id)};node.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  const selector='[data-shot-id="original-1"]',plus=selector+' .storyboard-video-add';
  const grid=selector+' .generation-result-grid';
  const rows=`${grid} article[data-result-id^="imported-"]`;
  const last=operation=>`waveThree.versionRequests.filter(row=>row.operation===${JSON.stringify(operation)}).at(-1)`;
  async function enter(mode,locked=false,withLayout=false){
   await win.loadURL(url+fixture+'?prompt-workspaces&video-results&mode='+mode+(locked?'&locked':'')+(withLayout?'&results-layout':''));
   await run(`waveThree.realClip=${JSON.stringify(realClip)};localStorage.removeItem('xz-video-download-layout:wave-three-isolated')`);
   await nav('项目协作');
   await wait("!!document.querySelector('.collab-hub, .collab-rail')");
   if(!await run("!!document.querySelector('.collab-rail')"))await click('.collab-hub button','进入项目');
  }
  async function enterBoard(){
   await section('分镜');
   await wait("!!document.querySelector('.collab-shot-card, .collab-episode-card')");
   if(await run("!!document.querySelector('.collab-episode-card')"))await run("document.querySelector('.collab-episode-card').click()");
   await wait("!!document.querySelector('.collab-shot-card')");
  }
  const count=selector=>`document.querySelectorAll(${JSON.stringify(selector)}).length`;
  const stableCount=async(selector,n)=>wait(count(selector)+'==='+n);
  const confirm=label=>click('.delete-confirm-veil:not([hidden]) button',label);
  for(const mode of ['local','cloud'])for(const width of [1280,1600,1920]){
   win.setContentSize(width,900);
   await enter(mode);
   await enterBoard();
   await choose('项目提示词版本','edition:original:qa-director');
   await wait(`!!document.querySelector(${JSON.stringify(plus)})`);
   assert.equal(await run(`document.querySelector(${JSON.stringify(plus)}).textContent.trim()`),'');
   assert.equal(await run(`document.querySelector(${JSON.stringify(grid)}).getBoundingClientRect().height`),244);
   assert.equal(await run(`(()=>{
    const add=document.querySelector(${JSON.stringify(plus)}),section=add.closest('.generation-results');
    const title=section.querySelector('h3').getBoundingClientRect(),actions=section.querySelector('.generation-result-actions').getBoundingClientRect();
    const track=add.parentElement.getBoundingClientRect(),outer=section.getBoundingClientRect(),style=getComputedStyle(add);
    return style.borderTopStyle==='dashed'&&style.backgroundColor==='rgb(248, 249, 252)'&&
     Math.abs(title.left-track.left)<=1&&track.top>title.top&&Math.abs(actions.right-outer.right)<=1&&Math.abs(actions.top-title.top)<12;
   })()`),true);

   await run('waveThree.importCount=9');
   await click(plus,'导入本地视频');
   await stableCount(rows,9);
   const sizes=await run(`(()=>{const tile=document.querySelector(${JSON.stringify(plus)}).getBoundingClientRect(),card=document.querySelector(${JSON.stringify(rows)}).getBoundingClientRect(),all=[...document.querySelectorAll(${JSON.stringify(rows)})];return [tile.width===card.width,tile.height===card.height,all.some(node=>node.getBoundingClientRect().top>tile.top),all.every(node=>node.getBoundingClientRect().right<=innerWidth)];})()`);
   assert.deepEqual(sizes,[true,true,true,true]);
   await click(rows+' button','预览生成结果');
   try{await wait("document.querySelector('.generation-preview-dialog video')?.duration===3");}
   catch(error){console.error(await run(`(()=>{const v=document.querySelector('.generation-preview-dialog video');return {v:!!v,src:v?.currentSrc,ready:v?.readyState,error:v?.error?.message,clip:waveThree.realClip,alerts:[...document.querySelectorAll('[role=alert]')].map(node=>node.textContent)};})()`));throw error;}
   await click('.generation-preview-dialog button','下载');
   await wait(last('single-download'));
   await click('.generation-preview-dialog button','关闭预览');
   if(mode==='cloud'){
    assert.equal(await run(`Boolean(${last('share')})`),false);
    await click(rows+' button','上传到云端');
    await wait(last('share'));
   }
   await click(rows+' button','清除结果 1-1-2');
   await confirm('取消');
   await stableCount(rows,9);
   await run(`[...document.querySelectorAll(${JSON.stringify(rows+' input[type=checkbox]')})].slice(0,2).forEach(node=>node.click())`);
   await click(selector+' .generation-results button','删除所选（2）');
   await confirm('确认删除');
   await stableCount(rows,7);
   await section('视频池');
   assert.equal(await run(count('.video-pool-grid .video-pool-import')),0);
   await click('.video-pool-grid button','查看 1-1-2 的生成结果');
   await stableCount('.video-pool-results-dialog [data-result-id^="imported-"]',7);
   await click('.video-pool-dialog-actions button','一键全选');
   await click('.video-pool-results-dialog .generation-results button','删除所选（7）');
   await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
   await stableCount('.video-pool-results-dialog [data-result-id^="imported-"]',7);
   await click('.video-pool-results-dialog .generation-results button','删除所选（7）');
   await confirm('确认删除');
   await stableCount('.video-pool-results-dialog [data-result-id^="imported-"]',0);
   await run('waveThree.importCount=2');
   await click('.video-pool-dialog-actions button','导入本地视频');
   await stableCount('.video-pool-results-dialog [data-result-id^="imported-"]',2);
   await click('.video-pool-dialog-actions button','前往分镜');
   await stableCount(rows,2);
   await section('视频池');
   await click('.video-pool-header-actions button','下载全剧（2）');
   await wait(last('download'));
   assert.equal(await run(last('download')+'.layout'),'episodes');
   await choose('视频下载方式','flat');
   await click('.video-pool-header-actions button','下载全剧（2）');
   await wait(last('download')+"?.layout==='flat'");
   await choose('项目提示词版本','edition:test-short');
   await stableCount('.video-pool-grid .video-pool-row',4);
   await click('.video-pool-grid button','查看 1-1-2 的生成结果');
   await stableCount('.video-pool-results-dialog [data-result-id^="imported-"]',0);
   await click('.video-pool-results-dialog button','关闭对话框');
   assert.equal(await run("document.querySelector('select[aria-label=\"视频下载方式\"]').value"),'flat');
   await nav('图视生成');
   await stableCount('.generation-workspace [data-result-id]',3);
   assert.equal(await run(count('.generation-workspace .storyboard-video-add, .generation-workspace .video-pool-import')),0);
   const visual='.generation-workspace .generation-results';
   await click(visual+' button','清除结果 visual-manual');
   await confirm('取消');
   await stableCount('.generation-workspace [data-result-id]',3);
   await click(visual+' button','清理结果',true);
   await click(visual+' [role=menuitem]','清除失败',true);
   await confirm('取消');
   await stableCount('.generation-workspace [data-result-id]',3);
   await run(`[...document.querySelectorAll(${JSON.stringify(visual+' input[type=checkbox]')})].slice(0,2).forEach(node=>node.click())`);
   await click(visual+' button','删除所选（2）');
   await confirm('确认删除');
   await stableCount('.generation-workspace [data-result-id]',1);
   await click(visual+' button','删除全部');
   await confirm('确认删除');
   await stableCount('.generation-workspace [data-result-id]',0);
   await nav('项目协作');
   await enterBoard();
   await choose('项目提示词版本','edition:original:qa-director');
   await stableCount(rows,2);
   assert.deepEqual(await run('waveThree.attemptedPaid'),[]);
   console.log('PASS '+mode+' '+width+' compact results, import, isolation, selection and deletion');
  }
  async function assertToolbar(header,buttonsExpected){
   const state=await run(`(()=>{
    const h=document.querySelector(${JSON.stringify(header)}),outer=h.getBoundingClientRect();
    const nodes=[...h.querySelectorAll('button:not([role=menuitem])')],buttons=nodes.map(x=>x.getBoundingClientRect());
    const menu=h.querySelector('[role=menu]')?.getBoundingClientRect();
    return {length:buttons.length,aligned:buttons.every(x=>Math.abs(x.top+x.height/2-buttons[0].top-buttons[0].height/2)<=1&&x.left>=outer.left-1&&x.right<=Math.min(outer.right+1,innerWidth)),
     unwrapped:nodes.every(x=>getComputedStyle(x).whiteSpace==='nowrap'&&x.scrollWidth<=x.clientWidth+1),
     menu:!menu||menu.left>=0&&menu.right<=innerWidth};
   })()`);
   assert.deepEqual(state,{length:buttonsExpected,aligned:true,unwrapped:true,menu:true},header);
  }
  async function select100(results,header){
   for(let pages=0;pages<10&&await run(count(results+' .generation-result-more'));pages++){
    await click(results+' button','显示更多结果');
    await pause(100);
   }
   await stableCount(results+' .generation-result-select input',100);
   await run(`[...document.querySelectorAll(${JSON.stringify(results+' .generation-result-select input:not(:checked)')})].forEach(x=>x.click())`);
   await wait(`document.querySelector(${JSON.stringify(header)}).textContent.includes('删除所选（100）')`);
  }
  for(const width of [1280,1600,1920]){
   win.setContentSize(width,900);
   await enter('local',false,true);
   await enterBoard();
   await choose('项目提示词版本','edition:original:qa-director');
   const board=selector+' .generation-results',boardHeader=board+'>header';
   await wait(`!!document.querySelector(${JSON.stringify(boardHeader)})`);
   await assertToolbar(boardHeader,2);
   const cards=await run(`(()=>{
    const s=document.querySelector(${JSON.stringify(board)}),add=s.querySelector('.storyboard-video-add').getBoundingClientRect();
    const cards=[...s.querySelectorAll('article')].slice(0,12).map(article=>{
     article.scrollIntoView({block:'nearest'});const tile=article.getBoundingClientRect(),preview=article.querySelector('.generation-result-preview,.generation-result-placeholder');
     return {width:tile.width,height:tile.height,ratio:getComputedStyle(preview).aspectRatio,state:article.querySelector('[class^=status-]').className};
    });
    return {size:[add.width,add.height],text:s.querySelector('.storyboard-video-add').textContent.trim(),cards};
   })()`);
   assert.ok(cards.size[0]>=210&&cards.size[0]<=240&&cards.size[1]===244,JSON.stringify(cards));
   assert.equal(cards.text,'');
   assert.equal(new Set(cards.cards.map(card=>card.state)).size,4);
   assert.ok(cards.cards.every(card=>card.width===cards.size[0]&&card.height===244&&card.ratio==='16 / 9'),JSON.stringify(cards));
   await run(`document.querySelector(${JSON.stringify(board+' input[type=checkbox]')}).click()`);
   await wait(`document.querySelector(${JSON.stringify(boardHeader)}).textContent.includes('删除所选（1）')`);
   await assertToolbar(boardHeader,3);
   await select100(board,boardHeader);
   await assertToolbar(boardHeader,3);

   await section('视频池');
   await click('.video-pool-grid button','查看 1-1-2 的生成结果');
   const pool='.video-pool-results-dialog .generation-results',poolHeader=pool+'>header';
   await wait(`!!document.querySelector(${JSON.stringify(poolHeader)})`);
   await assertToolbar(poolHeader,3);
   await run(`document.querySelector(${JSON.stringify(pool+' input:checked')})?.click()`);
   await wait(`!document.querySelector(${JSON.stringify(poolHeader)}).textContent.includes('删除所选')`);
   await assertToolbar(poolHeader,2);
   await click('.video-pool-dialog-actions button','采用最新');
   await assertToolbar(poolHeader,3);
   await click('.video-pool-dialog-actions button','一键全选');
   await wait(`document.querySelector(${JSON.stringify(poolHeader)}).textContent.includes('删除所选（100）')`);
   await assertToolbar(poolHeader,3);
   await click('.video-pool-results-dialog button','关闭对话框');

   await nav('图视生成');
   const results='.generation-workspace .generation-results',header=results+'>header';
   await wait(`!!document.querySelector(${JSON.stringify(header)})`);
   await assertToolbar(header,3);
   await click(header+' button','清理结果',true);
   await assertToolbar(header,3);
   await click(header+' button','清理结果',true);
   await run("document.querySelector('.generation-workspace .generation-result-select input').click()");
   await wait("document.querySelector('.generation-workspace .generation-result-actions').textContent.includes('删除所选（1）')");
   await assertToolbar(header,4);
   await select100(results,header);
   await click(header+' button','清理结果',true);
   await assertToolbar(header,4);
   console.log('PASS 图视、分镜与视频池选择 0/1/100 条按钮对齐，分镜四态原版卡片尺寸',width);
  }
  await enter('cloud',true);
  await enterBoard();
  await choose('项目提示词版本','edition:original:qa-director');
  await stableCount('.storyboard-video-add',0);
  await stableCount('.generation-results-storyboard .card-delete',0);
  await section('视频池');
  await click('.video-pool-grid button','查看 1-1-2 的生成结果');
  await stableCount('.video-pool-results-dialog .video-pool-import',0);
  assert.deepEqual(outbound,[]);
 }catch(error){code=1;console.error(error);}
 finally{win?.destroy();await server?.close();app.exit(code);}
});
