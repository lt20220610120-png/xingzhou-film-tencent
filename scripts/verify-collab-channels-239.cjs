const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');
const {patchShot}=require('../cloud-backend/src/storyboard-merge.cjs');

const temp=fs.realpathSync(os.tmpdir());
const scratchPrefix='xz-collab-channels-239-';
if(!process.versions.electron){
 const scratch=fs.mkdtempSync(path.join(temp,scratchPrefix));
 try{
  const {spawnSync}=require('node:child_process');
  const child=spawnSync(require('electron'),[__filename,scratch,...process.argv.slice(2)],{stdio:'inherit',windowsHide:true,timeout:180000});
  if(child.error)throw child.error;
  process.exitCode=child.status??1;
 }finally{
  fs.rmSync(scratch,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 }
 return;
}

const {app,BrowserWindow,ipcMain}=require('electron');
const root=path.resolve(__dirname,'..');
const storyboardPage='scripts/fixtures/collab-channels-239.html';
const assetsPage='scripts/fixtures/wave-three-ui.html';
const scratch=fs.realpathSync(process.argv[2]);
assert.equal(path.dirname(scratch),temp);
assert.match(path.basename(scratch),/^xz-collab-channels-239-[A-Za-z0-9]+$/);
app.setPath('userData',scratch);
app.setPath('sessionData',scratch);
app.disableHardwareAcceleration();
app.on('window-all-closed',()=>{});
const widths=[1280,1600,1920];

function ui(win){
 const run=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
 const until=async (fn,...args)=>{
  for(let i=0;i<150;i++){
   const value=await run(fn,...args);
   if(value)return value;
   await pause(40);
  }
  throw Error('界面等待超时 '+fn+' '+JSON.stringify(args));
 };
 const click=(selector,label,partial=false)=>until((selector,label,partial)=>{
  const node=[...document.querySelectorAll(selector)].find(node=>!node.disabled&&node.getClientRects().length&&
   (label===null||node.getAttribute('aria-label')===label||(partial?node.textContent.includes(label):node.textContent.trim()===label)));
  if(!node)return false;
  node.click();return true;
 },selector,label,partial);
 const select=(selector,value)=>until((selector,value)=>{
  const node=document.querySelector(selector);
  if(!node||node.disabled||![...node.options].some(option=>option.value===value&&!option.disabled))return false;
  node.value=value;
  node.dispatchEvent(new Event('change',{bubbles:true}));
  return true;
 },selector,value);
 const selection=(selector,value)=>until((selector,value)=>document.querySelector(selector)?.value===value,selector,value);
 const mention=(selector,phrase)=>until((selector,phrase)=>[...document.querySelectorAll(selector)].some(n=>n.textContent.includes(phrase)),selector,phrase);
 const layouts=async(selectors)=>{
  for(const width of widths){
   win.setContentSize(width,920);
   await until(width=>innerWidth===width,width);
   const boxes=await run(selectors=>selectors.map(selector=>{
    const node=document.querySelector(selector);
    const rect=node?.getBoundingClientRect();
    return rect&&{left:rect.left,right:rect.right,width:rect.width};
   }),selectors);
   boxes.forEach((box,index)=>assert.ok(box&&box.width>40&&box.left>=-1&&box.right<=width+1,
    '布局 '+width+'px '+selectors[index]+' '+JSON.stringify(box)));
   assert.ok(await run(()=>document.documentElement.scrollWidth<=innerWidth));
  }
 };
 return {run,until,click,select,selection,mention,layouts};
}

const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==';
const model={
 id:'fixture-video',name:'隔离视频模型',kind:'video',ratios:['16:9'],durations:[5,10,15],resolutions:['720p'],
 maxImages:8,maxAudios:2,maxVideos:2,schema:{
  properties:{modeType:{items:{text2video:[0,0],mixed2video:[1,12]}},
   ratio:{enum:['16:9'],default:'16:9'},duration:{min:5,max:15,default:5},
   resolution:{enum:['720p'],default:'720p'}},
  config:{settings:['ratio','duration','resolution']},
 },
};
const state={activeVideoApiId:'fixture-libtv',mediaProfiles:[
 {id:'fixture-libtv',name:'隔离 LibTV 接口',provider:'libtv',kind:'video',endpoint:'https://fixture.invalid',model:model.id,modelCatalog:[model],libtvOwnerKey:'fixture-owner'},
 {id:'fixture-other',name:'隔离其他接口',kind:'video',endpoint:'https://fixture.invalid/v1',model:'other-model',apiKey:'isolated',capabilities:{ratios:['16:9'],durations:[5,10],resolutions:['720p']}},
]};
const slots=['a','b','c','d','no-model'].map(id=>({
 libtvOwnerKey:'fixture-owner',libtvSlotId:'slot-'+id,libtvIdentity:'space-'+id,libtvSpaceName:'隔离账号 '+id,
}));
const estimate={version:'2.0.0',status:'estimated',maxDurationSeconds:15,naturalSeconds:5,recommendedSeconds:5,capacityStatus:'正常',needsResegment:false,
 breakdown:{speechSeconds:0,nonparallelActionSeconds:4,pauseBufferSeconds:1},reason:'确定当前分镜能够在 5 秒完成。'};
const shot=(id,label)=>({id,label,content:'固定内容 '+label,durationSourceScript:'室内短镜头。',durationEstimate:estimate,
 generationConfig:{profileId:'fixture-libtv',model:model.id,duration:5,durationMode:'uniform',ratio:'16:9',resolution:'720p',
  references:id==='s1'?[{id:'isolated-reference',name:'隔离参考图',kind:'image',url:image}]:[],
 },
});
const makeProject=(id,edition)=>({id,storyboardVersionId:edition||undefined,storageMode:'cloud',myRole:'producer',
 episodes:[
  {id:'ep1',title:'第 1 集',episodeNumber:1,content:'1-1 客厅 日 内\n甲：测试。\n1-2 门口 日 外\n乙：测试。',storyboardPrompts:[shot('s0','1-1-1'),shot('s1','1-1-2'),shot('s2','1-2-1'),shot('legacy-scene','1-1')]},
  {id:'ep2',title:'第 2 集',episodeNumber:2,content:'2-1 客厅 日 内\n甲：测试续集。',storyboardPrompts:[shot('s3','2-1-1')]},
 ],
});

async function verifyStoryboard(win,local){
 const projects=new Map();
 let projectKey,patches=[],submissions=[],batchSubmissions=[],failNext=false,disconnected,holdNext;
 const current=()=>projects.get(projectKey);
 const privateAccountFields=/(?:libtv(?:OwnerKey|SlotId|Identity|SpaceName|Scope)|(?:slot|space)-(?:[abcd]|no-model))/;
 ipcMain.handle('channels-bootstrap',(_,params)=>{
  disconnected=params.disconnected;
  projectKey=JSON.stringify([params.project||'fixture-project',params.edition||'']);
  if(!projects.has(projectKey))projects.set(projectKey,makeProject(...JSON.parse(projectKey)));
  return {project:current(),state};
 });
 ipcMain.handle('channels-project',()=>current());
 ipcMain.handle('channels-patch',async(_,payload)=>{
  assert.equal(payload.projectId,current().id);
  assert.doesNotMatch(JSON.stringify(payload),privateAccountFields,'共享保存正文不能送出本机账号');
  patches.push(payload);
  if(failNext){failNext=false;throw Error('隔离模拟：共享保存冲突');}
  const holding=holdNext;
  holdNext=null;
  if(holding)await holding;
  const next={...current(),episodes:patchShot(current().episodes,payload)};
  assert.doesNotMatch(JSON.stringify(next),privateAccountFields,'共享分镜文档不能持久化本机账号');
  projects.set(projectKey,next);
  return next;
 });
 ipcMain.handle('channels-submit',(_,payload)=>{
  assert.equal(payload.projectId,current().id);
  submissions.push(payload);
  return {id:'mock-video',status:'submitted'};
 });
 ipcMain.handle('channels-batch',(_,payload)=>{
  batchSubmissions.push(payload);
  return {id:'mock-batch',counts:{},items:[],running:false,percent:0};
 });
 ipcMain.handle('channels-pin',(_,scope)=>scope);
 ipcMain.handle('channels-status',()=>({ownerKey:'fixture-owner',defaultSlotId:'slot-a',slots:slots.filter(slot=>slot.libtvSlotId!==disconnected)}));
 ipcMain.handle('channels-models',(_,scope)=>({videoModels:scope.libtvSlotId==='slot-no-model'?[]:[model],imageModels:[]}));
 ipcMain.handle('channels-schema',()=>model);
 ipcMain.handle('channels-canvas',(_,scope)=>{
  const id='canvas-'+scope.libtvSlotId;
  return {projects:[{id,name:'隔离项目 '+scope.libtvSlotId}],selectedId:id};
 });
 const {run,until,click,select,selection,mention,layouts}=ui(win);
 const card=id=>'.collab-shot-card[data-shot-id="'+id+'"]';
 const top='.storyboard-defaults';
 const account=root=>root+' select[aria-label="LibTV 扣费账号"]';
 const canvas=root=>root+' select[aria-label="LibTV 项目"]';
 const provider=cardRoot=>cardRoot+' select[aria-label="生成接口"]';
 const setTop=slot=>select(account(top),slot);
 const cardAccount=(id,slot)=>selection(account(card(id)),slot);
 const goEpisode=id=>select('select[aria-label="选择集数"]',id);
 const goScene=id=>select('select[aria-label="选择场景"]',id);
 const open=async(params={})=>{
  await win.loadURL(local+storyboardPage+'?'+new URLSearchParams(params));
  await until(()=>document.querySelector('.collab-episode-card,.collab-shot-card')!==null);
  if(await run(()=>Boolean(document.querySelector('.collab-episode-card'))))await click('.collab-episode-card',null);
  if(await run(()=>document.querySelector('.storyboard-tools-toggle')?.getAttribute('aria-expanded')==='false'))await click('.storyboard-tools-toggle',null);
 };
 const apply=async(label,scope)=>{
  const count=patches.length;
  await click('.storyboard-parameter-apply button,.storyboard-batch-controls button',label);
  for(let i=0;i<100&&patches.length===count;i++)await pause(40);
  assert.equal(patches.length,count+1,'应用入口必须在服务侧执行');
  assert.equal(patches.at(-1).scope,scope);
  return patches.at(-1);
 };

 await open();
 await selection(account(card('s0')),'');
 await layouts([account(top),account(card('s0'))]);
 await selection(account(top),'');
 await cardAccount('s0','');
 await setTop('slot-b');
 await apply('应用到全场景','scene');
 await cardAccount('s0','slot-b');
 await cardAccount('s1','slot-b');
 await selection(canvas(card('s0')),'canvas-slot-b');
 await select(account(card('s1')),'slot-c');
 await click('.storyboard-batch-controls button','一键生成');
 await click('.storyboard-batch-confirm button','确认并开始');
 for(let i=0;i<100&&!batchSubmissions.length;i++)await pause(40);
 assert.equal(batchSubmissions.at(-1)?.libtvScope?.libtvSlotId,'slot-b','批量仍以顶部账号锁定');
 assert.equal(batchSubmissions.at(-1)?.libtvScope?.libtvIdentity,'space-b');
 await click(card('s0')+' button','生成视频');
 for(let i=0;i<100&&!submissions.length;i++)await pause(40);
 assert.equal(submissions.at(-1)?.libtvSlotId,'slot-b');
 assert.equal(submissions.at(-1)?.libtvIdentity,'space-b');
 await goScene('1-2');
 await cardAccount('s2','');
 await selection(account(top),'slot-b');
 await goScene('1-1');
 await select(account(card('s1')),'slot-c');
 await cardAccount('s0','slot-b');
 await open();
 await selection(account(top),'slot-b');
 await cardAccount('s1','slot-c');
 await setTop('slot-d');
 await apply('应用到本集','episode');
 await cardAccount('s0','slot-d');
 await cardAccount('s1','slot-d');
 await goScene('1-2');
 await cardAccount('s2','slot-d');
 await goEpisode('ep2');
 await cardAccount('s3','');
 await setTop('slot-b');
 await apply('应用到全剧','project');
 await cardAccount('s3','slot-b');
 await click('.collab-create-storyboard','创建分镜');
 const created=await until(()=>[...document.querySelectorAll('.collab-shot-card')].find(node=>node.dataset.shotId!=='s3')?.dataset.shotId);
 await cardAccount(created,'slot-b');
 await goEpisode('ep1');
 await goScene('1-1');
 await cardAccount('s1','slot-b');
 await select(account(card('s1')),'slot-c');
 await setTop('');
 await apply('应用到全剧','project');
 await cardAccount('s0','');
 await cardAccount('s1','');
 await selection(canvas(card('s0')),'canvas-slot-a');

 await setTop('slot-b');
 failNext=true;
 await apply('应用到全场景','scene');
 await mention('.collab-error','共享保存冲突');
 await cardAccount('s0','');

 await select(account(card('s1')),'slot-c');
 await click(card('s1')+' button','移除隔离参考图');
 const prompt=card('s1')+' textarea[aria-label="提示词"]';
 const draft='隔离验收未保存正文。';
 await until((selector,draft)=>{
  const node=document.querySelector(selector);
  if(!node)return false;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(node,draft);
  node.dispatchEvent(new Event('input',{bubbles:true}));return true;
 },prompt,draft);
 await select(card('s1')+' select[aria-label="时长"]','10');
 await select(account(card('legacy-scene')),'slot-d');
 await select(card('legacy-scene')+' select[aria-label="时长"]','10');
 await select('select[aria-label="批量生成范围"]','scene');
 const recommended=await apply('按建议时长设置','scene');
 assert.ok(recommended.excludedShotIds.includes('s1'));
 assert.ok(!recommended.excludedShotIds.includes('legacy-scene'),'场景级历史编号不属于云端跳过范围');
 await mention('.storyboard-timing-notice','已跳过未保存分镜');
 await cardAccount('s0','slot-b');
 await cardAccount('s1','slot-c');
 await cardAccount('legacy-scene','slot-d');
 assert.equal(await run(selector=>document.querySelector(selector).value,prompt),draft);
 assert.equal(await run(selector=>document.querySelector(selector+' button[aria-label="移除隔离参考图"]')===null,card('s1')),true);
 assert.equal(current().episodes[0].storyboardPrompts.find(shot=>shot.id==='s1').generationConfig.references.length,1);

 await select(account(card('s0')),'slot-no-model');
 await mention(card('s0'),'此账号无当前型号');
 assert.equal(await run(selector=>[...document.querySelectorAll(selector+' button')].find(n=>n.textContent.trim()==='生成视频')?.disabled,card('s0')),true);
 await select(account(card('s0')),'slot-b');
 await open({disconnected:'slot-b'});
 await cardAccount('s0','slot-b');
 await mention(card('s0'),'原账号已断开');
 assert.equal(await run(selector=>[...document.querySelectorAll(selector+' button')].find(n=>n.textContent.trim()==='生成视频')?.disabled,card('s0')),true);
 const count=submissions.length;

 await open({account:'fixture-other-account'});
 await selection(account(top),'');
 await cardAccount('s0','');
 await open({project:'fixture-other-project'});
 await selection(account(top),'');
 await cardAccount('s0','');
 await open({edition:'edition:alternate'});
 await selection(account(top),'');
 await cardAccount('s0','');
 await open();
 await selection(account(top),'slot-b');
 await cardAccount('s0','slot-b');
 await cardAccount('s1','slot-c');
 await setTop('slot-d');
 let releaseApply;
 holdNext=new Promise(resolve=>{releaseApply=resolve;});
 await apply('应用到全场景','scene');
 const oldCard=await run(()=>document.querySelector('.collab-shot-card').dataset.shotId);
 await run(()=>window.remountChannelWorkbench());
 await until(()=>[...document.querySelectorAll('.storyboard-parameter-apply button')].some(node=>node.textContent.trim()==='应用到全场景'&&!node.disabled));
 await cardAccount(oldCard,'slot-b');
 releaseApply();
 await cardAccount('s0','slot-d');
 await cardAccount('s1','slot-d');
 await select('select[aria-label="默认生成接口"]','fixture-other');
 await apply('应用到全场景','scene');
 await selection(provider(card('s0')),'fixture-other');
 assert.equal(await run(selector=>document.querySelector(selector)===null,account(card('s0'))),true);
 await click(card('s0')+' button','生成视频');
 for(let i=0;i<100&&submissions.length===count;i++)await pause(40);
 assert.equal(submissions.length,count+1);
 assert.equal(submissions.at(-1).profileId,'fixture-other');
 assert.doesNotMatch(JSON.stringify(submissions.at(-1)),privateAccountFields);
 console.log('分镜通过 · 四个应用入口、作用范围、覆盖/继承、本机隔离、冲突、草稿、无模型校验及模拟提交');
}

async function verifyImages(win,local){
 const {run,until,click,select,selection,mention,layouts}=ui(win);
 const input=label=>'select[aria-label="'+label+'"]';
 const account=root=>root+' '+input('LibTV 扣费账号');
 const top=input('资产批量生图模型');
 const topSlot=account('.asset-batch-params');
 const artTop=input('批量生图模型');
 const artTopSlot=account('.collab-art-head-right');
 const modal='.art-image-batch-modal';
 const row=name=>'.art-workbench-row[aria-label="'+name+'"]';
 const modelFor=name=>input(name+' 生图接口');
 const referenceFor=name=>input(name+' 参考图片');
 const formatFor=name=>row(name)+' '+input('图片画幅');
 const modelKey=(profile,model=profile)=>JSON.stringify([profile,model]);
 const imageDefault=modelKey('qa-image'),changedDefault=modelKey('qa-other'),libtv=modelKey('qa-libtv','libtv-image');
 const day='【李岚-便服】',night='【李岚-工装】',person='【林安-常服】',scene='【影棚-内】',truck='冷链重卡';
 const nav=label=>click('#app-sidebar button',label);
 const section=label=>click('.collab-rail button',label);
 const category=label=>click('.collab-cat-tabs button',label);
 const enterProject=async name=>until(name=>{
  const article=[...document.querySelectorAll('.collab-project-card')].find(node=>node.querySelector('h3')?.title===name);
  const button=article?.querySelector('.primary');
  if(!button||button.disabled)return false;
  button.click();return true;
 },name);
 const open=async(params={})=>{
  await win.loadURL(local+assetsPage+'?asset-image-batch&channel-memory-239&mode=cloud&'+new URLSearchParams(params));
  await nav('项目协作');
  await until(()=>Boolean(document.querySelector('.collab-hub,.collab-rail')));
  if(await run(()=>Boolean(document.querySelector('.collab-rail')))){
   await until(()=>document.querySelector('.collab-rail h2')?.textContent);
   if(await run(()=>document.querySelector('.collab-rail h2').textContent!=='隔离协作项目')){
    await click('.collab-rail .collab-back','所有协作项目');
    await enterProject('隔离协作项目');
   }
  }else await enterProject('隔离协作项目');
  await section('资产');
  await category('角色');
 };
 const switchOutfit=label=>click('.character-outfit-picker[aria-label="李岚 服装选择"] button',label,true);
 const assertCard=(name,value)=>selection(modelFor(name),value);
 const assertSlot=(name,value)=>selection(account(row(name)),value);
 const request=async (name,id,expected)=>{
  const before=await run(()=>window.waveThree.imageRequests.length);
  await click(row(name)+' button','生成图片');
  await until(before=>window.waveThree.imageRequests.length===before+1,before);
  const sent=await run(()=>window.waveThree.imageRequests.at(-1));
  assert.equal(sent.assetId,id);
  for(const [key,value] of Object.entries(expected))assert.deepEqual(sent[key],value,'图片提交 '+key);
  assert.equal(await run(id=>window.waveThree.releaseImage(id),id),true);
  await until(id=>window.waveThree.savedImages.includes(id),id);
 };
 const activeStored=()=>run(()=>window.waveThree.routeStorage());
 const routeOfCurrent=()=>run(()=>JSON.parse(window.waveThree.routeStorage().route||'null'));

 await open();
 await selection(top,imageDefault);
 await assertCard(day,imageDefault);
 await assertCard(person,imageDefault);
 await layouts([top,modelFor(day)]);
 await switchOutfit('工装');
 await assertCard(night,imageDefault);
 await category('场景');
 await assertCard(scene,imageDefault);
 await category('道具');
 await select(input('道具关联数量条件'),'all');
 await assertCard(truck,imageDefault);
 assert.deepEqual(await activeStored(),{route:null,top:null,card:null},'仅浏览不得记住当时默认模型');

 await nav('API 接口');
 await click('.api-library-tabs button','图片生成 API',true);
 await until(()=>{
  const row=[...document.querySelectorAll('.api-connection')].find(n=>n.querySelector('h3')?.textContent==='隔离新默认接口');
  const button=[...row?.querySelectorAll('button')||[]].find(n=>n.textContent.trim()==='设为默认');
  if(!button)return false;
  button.click();return true;
 });
 await mention('.api-connection.is-default','隔离新默认接口');
 await nav('项目协作');
 await section('资产');
 await category('角色');
 await switchOutfit('便服');
 await selection(top,changedDefault);
 await assertCard(day,changedDefault);
 assert.deepEqual(await activeStored(),{route:null,top:null,card:null});

 await select(referenceFor(day),'');
 await select(top,libtv);
 await assertCard(day,libtv);
 await assertCard(person,libtv);
 await assertSlot(day,'');
 const format=await until(selector=>{
  const node=document.querySelector(selector);
  return node&&[...node.options].find(option=>option.value!==node.value)?.value;
 },formatFor(day));
 await select(formatFor(day),format);
 await select(topSlot,'slot-b');
 await assertSlot(day,'slot-b');
 await assertSlot(person,'slot-b');
 await selection(referenceFor(day),'');
 await selection(formatFor(day),format);
 await layouts([top,topSlot,modelFor(day),account(row(day))]);
 await request(day,'day',{profileId:'qa-libtv',model:'libtv-image',libtvSlotId:'slot-b',libtvIdentity:'space-b',size:format,references:[]});

 await switchOutfit('工装');
 await assertCard(night,libtv);
 await assertSlot(night,'slot-b');
 await select(modelFor(night),changedDefault);
 await assertCard(night,changedDefault);
 await assertCard(person,libtv);
 await category('场景');
 await assertSlot(scene,'slot-b');
 await category('道具');
 await select(input('道具关联数量条件'),'all');
 await assertSlot(truck,'slot-b');
 await section('美术');
 if(!await run(selector=>Boolean(document.querySelector(selector)),artTop))await click('.collab-episode-card','第 1 集',true);
 await selection(artTop,libtv);
 await selection(artTopSlot,'slot-b');
 await assertCard(night,changedDefault);
 await assertSlot(day,'slot-b');
 await click('.art-whole-generation button,.project-composition-control button','一键生成全剧图片');
 await selection(input('全剧生图模型'),libtv);
 await selection(account(modal),'slot-b');
 await select(account(modal),'slot-c');
 await selection(artTopSlot,'slot-c');
 await assertSlot(day,'slot-c');
 await assertSlot(night,'slot-c');
 await click(modal+' button','关闭');

 await section('资产');
 await category('角色');
 await switchOutfit('便服');
 await selection(topSlot,'slot-c');
 await select(account(row(day)),'slot-b');
 await assertSlot(day,'slot-b');
 await assertSlot(person,'slot-c');
 await open();
 await switchOutfit('便服');
 await selection(topSlot,'slot-c');
 await assertSlot(day,'slot-b');
 await assertSlot(person,'slot-c');
 await select(topSlot,'');
 await assertSlot(day,'');
 await assertSlot(person,'');
 await request(person,'person',{profileId:'qa-libtv',model:'libtv-image',libtvSlotId:'slot-a',libtvIdentity:'space-a'});

 await select(account(row(day)),'slot-no-model');
 await mention(row(day),'此账号无当前型号');
 const before=await run(()=>window.waveThree.imageRequests.length);
 const canClick=await run(selector=>[...document.querySelectorAll(selector+' button')].some(node=>!node.disabled&&node.textContent.trim()==='生成图片'),row(day));
 if(canClick)await click(row(day)+' button','生成图片');
 await pause(120);
 assert.equal(await run(()=>window.waveThree.imageRequests.length),before,'无模型的目标账号不得提交');
 assert.deepEqual(await run(()=>window.waveThree.attemptedPaid),[]);

 await select(account(row(day)),'slot-b');
 await open({disconnected:'slot-b'});
 await switchOutfit('便服');
 await assertSlot(day,'slot-b');
 await mention(row(day),'原账号已断开');
 await click(row(day)+' button','生成图片');
 await mention(row(day),'请核对 LibTV 账号并重新选择可用型号');
 assert.equal(await run(()=>window.waveThree.imageRequests.length),0);

 await click('.collab-rail .collab-back','所有协作项目');
 await enterProject('第二个隔离项目');
 await section('资产');
 await category('角色');
 await selection(top,imageDefault);
 await assertCard(day,imageDefault);
 await open({account:'isolated-other-account'});
 await selection(top,imageDefault);
 await assertCard(day,imageDefault);

 await open();
 await run(()=>window.waveThree.seedLegacyImageRoute({top:['qa-libtv','libtv-image'],card:['qa-first','qa-first'],slot:'slot-b'}));
 await open();
 await selection(top,libtv);
 await assertCard(day,libtv);
 await assertSlot(day,'slot-b');
 const beforeLegacy=await routeOfCurrent();
 assert.ok(!beforeLegacy?.cards?.day,'旧版浏览缓存不应迁移成显式单卡覆盖');
 await run(()=>window.waveThree.seedLegacyImageRoute({top:['qa-removed','qa-removed'],card:['qa-first','qa-first']}));
 await open();
 await selection(top,imageDefault);
 await assertCard(day,imageDefault);
 assert.deepEqual(await run(()=>window.waveThree.attemptedPaid),[]);
 console.log('资产与美术通过 · API 默认、各分类/妆造与全剧弹窗同步、账号和画幅/参考图、单卡覆盖、旧缓存、模拟提交与账号/项目隔离');
}

app.whenReady().then(async()=>{
 let server,win,failed=false;
 try{
  const {createServer}=await import('vite');
  server=await createServer({root,configFile:false,cacheDir:path.join(scratch,'vite-cache'),
   optimizeDeps:{entries:[storyboardPage,assetsPage]},server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
  await server.listen();
  const local=server.resolvedUrls.local[0];
  const preload=path.join(scratch,'preload.cjs');
  fs.writeFileSync(preload,`const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('channelFixture',Object.fromEntries(['bootstrap','project','patch','submit','batch','pin','status','models','schema','canvas'].map(name=>[name,p=>ipcRenderer.invoke('channels-'+name,p)])));`);
  win=new BrowserWindow({width:1280,height:920,show:false,webPreferences:{preload,backgroundThrottling:false}});
  const external=[];
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,done)=>{
   const cancel=!details.url.startsWith(local);
   if(cancel)external.push(details.url);
   done({cancel});
  });
  if(!process.argv.includes('--assets'))await verifyStoryboard(win,local);
  if(!process.argv.includes('--storyboard'))await verifyImages(win,local);
  assert.deepEqual(external,[],'隔离 Electron 发生外部请求');
  console.log('隔离 Electron 1280 / 1600 / 1920 px · 上游 HTTP(S) 请求 0 · 真实付费生成 0');
 }catch(error){
  failed=true;
  console.error(error);
  if(win&&!win.isDestroyed()){
   const {run}=ui(win);
   console.error(await run(()=>[...document.querySelectorAll('select')].slice(0,30).map(n=>[n.getAttribute('aria-label'),n.value,[...n.options].map(o=>o.value)])));
   console.error(await run(()=>[...document.querySelectorAll('[role=alert]')].map(n=>n.textContent)));
   console.error(await run(()=>Object.keys(localStorage).filter(key=>/collab-image-route|batch-image|asset-image:/.test(key)).map(key=>[key,localStorage.getItem(key)])));
  }
 }finally{
  win?.destroy();
  await server?.close();
  app.exit(failed?1:0);
 }
});
