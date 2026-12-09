const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const page='scripts/fixtures/collab-navigation-240.html';
const widths=[1280,1600,1920];

if(!process.versions.electron){
 async function orchestrate(){
  const temp=fs.realpathSync(os.tmpdir());
  const scratch=fs.mkdtempSync(path.join(temp,'xz-nav240-'));
  let server;
  try{
   const {createServer}=await import('vite');
   server=await createServer({root,configFile:false,cacheDir:path.join(scratch,'vite'),optimizeDeps:{entries:[page]},
    server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
   await server.listen();
   const local=server.resolvedUrls.local[0];
   const phases=process.argv.includes('--baseline')?['baseline','baseline-delayed']:process.argv.includes('--quota')?['quota','quota-restart','memory']:
    process.argv.includes('--navigation')?['navigation','cold-restart','wall-restart','async']:['navigation','cold-restart','wall-restart','async','quota','quota-restart','memory'];
   for(const phase of phases){
    const args=[__filename,scratch,phase];
    await new Promise((resolve,reject)=>{
     const child=spawn(require('electron'),args,{stdio:'inherit',windowsHide:true,timeout:100000,env:{...process.env,XZ_NAV240_ORIGIN:local}});
     child.once('error',reject);
     child.once('exit',(code,signal)=>code===0?resolve():reject(Error(phase+' failed '+(code??signal))));
    });
   }
   console.log(JSON.stringify({phases,widths,paid:0,outbound:0}));
  }finally{
   await server?.close();
   if(path.dirname(fs.realpathSync(scratch))===temp)fs.rmSync(scratch,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
 }
 orchestrate().catch(error=>{console.error(error);process.exitCode=1;});
 return;
}

const {app,BrowserWindow,ipcMain}=require('electron');
const {patchShot}=require('../cloud-backend/src/storyboard-merge.cjs');
const scratch=fs.realpathSync(process.argv[2]);
const local=process.env.XZ_NAV240_ORIGIN,phase=process.argv[3];
assert.match(local,/^http:\/\/127\.0\.0\.1:\d+\/$/);
assert.equal(path.dirname(scratch),fs.realpathSync(os.tmpdir()));
assert.match(path.basename(scratch),/^xz-nav240-[A-Za-z0-9]+$/);
app.setPath('userData',scratch);
app.setPath('sessionData',scratch);
app.commandLine.appendSwitch('disable-http-cache');
app.disableHardwareAcceleration();
const preload=path.join(scratch,'nav240-preload.cjs');
fs.writeFileSync(preload,"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('nav240Bridge',{patch:(episodes,payload)=>ipcRenderer.invoke('nav240-patch',episodes,payload)});");
ipcMain.handle('nav240-patch',(_,episodes,payload)=>patchShot(episodes,payload));

function ui(win){
 const run=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
 const until=async (fn,...args)=>{
  for(let i=0;i<120;i++){
   const value=await run(fn,...args);
   if(value)return value;
   await pause(45);
  }
  throw Error(phase+' 界面等待超时 '+fn+' '+JSON.stringify(args));
 };
 const click=(selector,label,partial=false)=>until((selector,label,partial)=>{
  const node=[...document.querySelectorAll(selector)].find(node=>!node.disabled&&node.getClientRects().length
   &&(label===null||node.getAttribute('aria-label')===label||(partial?node.textContent.includes(label):node.textContent.trim()===label)));
  if(!node)return false;
  node.click();return true;
 },selector,label,partial);
 const select=(selector,value)=>until((selector,value)=>{
  const node=document.querySelector(selector);
  if(!node||node.disabled||![...node.options].some(option=>option.value===value&&!option.disabled))return false;
  node.value=value;node.dispatchEvent(new Event('change',{bubbles:true}));return true;
 },selector,String(value));
 const value=(selector,expected)=>until((selector,expected)=>document.querySelector(selector)?.value===expected,selector,String(expected));
 const seen=(selector,text)=>until((selector,text)=>[...document.querySelectorAll(selector)].some(node=>node.getClientRects().length&&node.textContent.includes(text)),selector,text);
 return {run,until,click,select,value,seen};
}

async function verify(win){
 const {run,until,click,select,value,seen}=ui(win);
 const selectors={
  ep:'select[aria-label="选择集数"]',scene:'select[aria-label="选择场景"]',
  edition:'select[aria-label="项目提示词版本"]',back:'.collab-sb-back',
  toggle:'.storyboard-tools-toggle',review:'select[aria-label="核实分集"]',
  topAccount:'.storyboard-defaults select[aria-label="LibTV 扣费账号"]',
  cardAccount:'.collab-shot-card select[aria-label="LibTV 扣费账号"]',
  image:'select[aria-label="资产批量生图模型"]',
  imageAccount:'.asset-batch-params select[aria-label="LibTV 扣费账号"]',
 };
 const libtvImage=JSON.stringify(['nav240-libtv-image','nav240-image']);
 const nav=label=>click('#app-sidebar button',label);
 const section=label=>click('.collab-rail button',label);
 const position=async(number,scene=number+'-1',prefix='episode-')=>{
  await value(selectors.ep,prefix+number);
  await value(selectors.scene,scene);
  await until(()=>!!document.querySelector('.collab-shot-card'));
 };
 const wall=(count=25)=>until(count=>document.querySelectorAll('.collab-episode-card').length===count&&!!document.querySelector('.collab-episode-grid'),count);
 const episode=num=>until(num=>{
  const node=[...document.querySelectorAll('.collab-episode-card')].find(button=>button.querySelector('b')?.textContent.replace(/\s/g,'')==='第'+num+'集');
  if(!node)return false;
  node.click();return true;
 },num);
 const goto=async(number,scene=number+'-1')=>{
  if(await run(selector=>!document.querySelector(selector),selectors.ep))await episode(number);
  else await select(selectors.ep,'episode-'+number);
  await select(selectors.scene,scene);
  await position(number,scene);
 };
 const reset=()=>click(selectors.back,'返回分集');
 const collapse=async(open)=>{
  if(await run(selector=>document.querySelector(selector)?.getAttribute('aria-expanded'),selectors.toggle)!==String(open))
   await click(selectors.toggle,'生成设置',true);
  await until((selector,open)=>document.querySelector(selector)?.getAttribute('aria-expanded')===String(open),selectors.toggle,open);
 };
 let visited=false;
 const open=async(params={})=>{
  if(visited)assert.deepEqual(await run(()=>window.nav240.paid),[]);
  await win.loadURL(local+page+'?'+new URLSearchParams(params));
  visited=true;
  await nav('项目协作');
  await until(()=>!!document.querySelector('.collab-hub,.collab-rail'));
 };
 const openWorkbench=async(params={})=>{
  if(visited)assert.deepEqual(await run(()=>window.nav240.paid),[]);
  await win.loadURL(local+page+'?'+new URLSearchParams({...params,'workbench-only':'1'}));
  visited=true;
 };
 const openProject=async(name='25集隔离本机项目')=>{
  await until(name=>{
   const item=[...document.querySelectorAll('.collab-project-card')].find(node=>node.querySelector('h3')?.title===name);
   const btn=item?.querySelector('.primary');
   if(!btn||btn.disabled)return false;
   btn.click();return true;
  },name);
  await seen('.collab-rail h2',name);
 };
 const launch=async(params)=>{
  await open(params);
  if(await run(()=>!document.querySelector('.collab-rail')))await openProject();
 };
 const edition=id=>select(selectors.edition,id);
 const reviewScene=scene=>until(scene=>[...document.querySelectorAll('.art-review-scene-navigation-list button')].some(node=>node.getAttribute('aria-current')==='step'&&node.querySelector('.art-review-nav-id')?.textContent===scene),scene);
 const layouts=async()=>{
  for(const width of widths){
   win.setContentSize(width,930);
   await until(width=>innerWidth===width,width);
   const boxes=await run(selectors=>selectors.map(selector=>{
    const node=document.querySelector(selector);
    const rect=node?.getBoundingClientRect();
    return rect&&{left:rect.left,right:rect.right,width:rect.width};
   }),[selectors.ep,selectors.scene,selectors.toggle,'.collab-shot-card']);
   for(const box of boxes)assert.ok(box&&box.width>0&&box.left>=-1&&box.right<=width+1,JSON.stringify({width,box}));
   assert.ok(await run(()=>document.documentElement.scrollWidth<=innerWidth),'viewport overflow '+width);
  }
 };
 const stored=()=>run(()=>window.nav240.storageState());
 const seedLegacy=()=>run(()=>localStorage.setItem('xz-collab-navigation:nav240-isolated:nav240-project:storyboard',JSON.stringify({episodeNumber:12,sceneId:'12-2'})));
 const staleKey='xz-collab-navigation:nav240-isolated:nav240-project:storyboard';
 const prefAssertions=async sample=>{
  const records=await stored();
  for(const [key,value] of Object.entries(sample.preserved))assert.equal(records[key],value,'must retain '+key);
  assert.equal(records[sample.first],undefined,'oldest reconstructible snapshot must be discarded first');
 };
 switch(phase){
 case 'baseline':{
  await launch();
  await section('分镜');
  await wall();
  await goto(1);
  await section('资产');await section('分镜');await position(1);
  await reset();await wall();await section('资产');await section('分镜');await position(1);
  await reset();await wall();
  await run(key=>localStorage.removeItem(key),staleKey);
  await run(()=>window.nav240.populateQuota());
  await goto(12,'12-2');
  await section('资产');
  await section('分镜');
  await wall();
  assert.equal((await stored())[staleKey],undefined);
  console.log(JSON.stringify({reproduced:['quota-to-wall','explicit-back-ignored'],healthyRemountWorked:true}));
  await run(()=>window.nav240.releaseQuota());
  await seedLegacy();
  break;
 }
 case 'baseline-delayed':{
  await openWorkbench();
  await seen('.generation-empty','当前项目尚无分集');
  await run(()=>window.nav240.releaseWorkbench());
  await wall();
  console.log(JSON.stringify({reproduced:'delayed-empty-mount',readyCards:25}));
  break;
 }
 case 'navigation':{
  await launch();
  await section('分镜');
  await wall();
  await goto(1);
  for(const label of ['资产','美术','视频池','信息读取','清单核实','音色','剪辑','项目群']){
   await section(label);await section('分镜');await position(1);
  }
  await goto(12,'12-2');
  await layouts();
  for(const label of ['导演工作台','画布']){
   await nav(label);await nav('项目协作');await position(12,'12-2');
  }
  await reset();
  await wall();
  const acted=await run(()=>{
   const card=[...document.querySelectorAll('.collab-episode-card')].find(b=>b.querySelector('b')?.textContent==='第5集');
   const asset=[...document.querySelectorAll('.collab-rail button')].find(b=>b.textContent.trim()==='资产');
   card.click();
   const written=Object.entries(window.nav240.storageState()).some(([key,value])=>key.includes(':storyboard')&&JSON.parse(value)?.episodeNumber===5);
   asset.click();
   return written;
  });
  assert.equal(acted,true,'同一个事件循环中切走前已持久记录');
  await section('分镜');await position(5);
  const menu=await until(selector=>{const items=[...document.querySelectorAll(selector+' option')].map(option=>option.value);return items.length>=2&&items;},selectors.edition);
  await edition(menu[0]);await goto(12,'12-2');
  await edition(menu[1]);await goto(5,'5-2');
  await edition(menu[0]);await position(12,'12-2');
  await edition(menu[1]);await position(5,'5-2');

  await section('视频池');
  await click('[aria-label="视频池集数"]',null);
  await click('.video-pool-episode-options button','清空');
  await until(()=>{
   const node=[...document.querySelectorAll('.video-pool-episode-options label')].find(item=>item.textContent.trim()==='第 6 集')?.querySelector('input');
   if(!node)return false;
   node.click();return true;
  });
  await run(()=>{document.querySelector('.video-pool-episode-picker').open=false;});
  await click('.video-pool-grid button','查看 6-2-4 的生成结果');
  await click('.video-pool-results-dialog button','前往分镜');
  await position(6,'6-2');
  await until(()=>{
   const stage=document.querySelector('.collab-stage--storyboard'),shot=document.querySelector('.collab-shot-card[data-shot-id$="6-2-4"]');
   if(!stage||!shot||stage.scrollTop<=0)return false;
   const distance=shot.getBoundingClientRect().top-stage.getBoundingClientRect().top;
   return distance>=-3&&distance<80;
  });
  await section('资产');await section('分镜');await position(6,'6-2');
  await goto(12,'12-2');
  await run(()=>window.nav240.removeSnapshots());
  break;
 }
 case 'cold-restart':{
  await open();
  await position(12,'12-2');
  await reset();
  await wall();
  await section('资产');await section('分镜');await wall();
  break;
 }
 case 'wall-restart':{
  await open();
  await wall();
  await goto(5);
  await section('资产');await section('分镜');await position(5);
  await goto(12,'12-2');
  break;
 }
 case 'async':{
  await open({'empty-cache':'1','hold':'1'});
  await seen('.generation-empty','当前项目尚无分集');
  await run(()=>window.nav240.releaseProject());
  await position(12,'12-2');
  await open({'empty-cache':'1','partial-cache':'1','hold':'1'});
  await until(()=>!!document.querySelector('.collab-episode-card,select[aria-label="选择集数"]'));
  await goto(5);
  await run(()=>window.nav240.releaseProject());
  await position(5);
  await goto(12,'12-2');
  await open({'changed-episode-id':'1'});
  await position(12,'12-2','replacement-episode-');
  await open({'deleted-scene':'1'});
  await position(12,'12-1');
  await open({deleted:'1'});
  if(await run(selector=>!!document.querySelector(selector),selectors.ep))await until(selector=>!document.querySelector(selector),selectors.ep);
  await wall(24);
  await openWorkbench();
  await seedLegacy();
  await openWorkbench();
  await seen('.generation-empty','当前项目尚无分集');
  await run(()=>window.nav240.releaseWorkbench());
  await position(12,'12-2');
  await openWorkbench({'partial-cache':'1'});
  await goto(5);
  await reset();await wall(1);
  await run(()=>window.nav240.releaseWorkbench());
  await wall();
  break;
 }
 case 'quota':{
  await launch();
  await section('分镜');
  await goto(1);
  const sample=await run(()=>window.nav240.populateQuota());
  await goto(12,'12-2');
  await prefAssertions(sample);
  const snapshots=await stored();
  assert.ok(snapshots[sample.second]&&snapshots[sample.fresh],'only the oldest entry is needed for the navigation write');
  await edition('edition:original:nav240-director');
  await goto(12,'12-2');
  await collapse(true);
  await select(selectors.topAccount,'slot-b');
  await click('.storyboard-parameter-apply button','应用到全场景');
  await value(selectors.cardAccount,'slot-b');
  assert.equal(await run(()=>window.nav240.sharedWrites.length),1);
  await collapse(false);
  await section('美术');await episode(12);await seen('.collab-episode-analysisbar','第 12 集');
  await section('清单核实');await select(selectors.review,12);
  await click('.art-review-scene-navigation-list button','12-2',true);await reviewScene('12-2');
  await section('资产');await select(selectors.image,libtvImage);await select(selectors.imageAccount,'slot-c');
  await section('分镜');await position(12,'12-2');await value(selectors.cardAccount,'slot-b');await collapse(false);
  await prefAssertions(sample);
  assert.ok((await run(()=>window.nav240.storageWrites())).some(([type,key])=>type==='blocked'&&key.includes(':storyboard')));
  break;
 }
 case 'quota-restart':{
  await open();
  await position(12,'12-2');
  await value(selectors.edition,'edition:original:nav240-director');
  assert.equal(await run(selector=>document.querySelector(selector).getAttribute('aria-expanded'),selectors.toggle),'false');
  await collapse(true);await value(selectors.topAccount,'slot-b');await value(selectors.cardAccount,'slot-b');
  await section('美术');await seen('.collab-episode-analysisbar','第 12 集');
  await section('清单核实');await value(selectors.review,12);await reviewScene('12-2');
  await section('资产');await value(selectors.image,libtvImage);await value(selectors.imageAccount,'slot-c');
  break;
 }
 case 'memory':{
  await launch();
  await section('分镜');await goto(1);
  const sample=await run(()=>window.nav240.populateQuota(true));
  await goto(12,'12-2');
  await section('资产');await section('分镜');await position(12,'12-2');
  await collapse(true);await select(selectors.topAccount,'slot-c');
  await click('.storyboard-parameter-apply button','应用到全场景');
  await value(selectors.cardAccount,'slot-c');
  await collapse(false);await section('资产');await section('分镜');
  assert.equal(await run(selector=>document.querySelector(selector).getAttribute('aria-expanded'),selectors.toggle),'false');
  await collapse(true);await value(selectors.cardAccount,'slot-c');await value(selectors.topAccount,'slot-c');
  await prefAssertions(sample);
  assert.equal(await run(()=>window.nav240.tryCritical('xz-shot-draft:quota-test')),'QuotaExceededError');
  assert.equal(await run(()=>window.nav240.tryCritical('xz-art-analysis:quota-test')),'QuotaExceededError');
  await click('.collab-rail .collab-back','所有协作项目');
  await openProject('第二个隔离项目');
  await section('分镜');await wall();
  await open({account:'nav240-other-account'});
  await openProject();
  await section('分镜');await wall();
  break;
 }
 default:throw Error('Unknown phase '+phase);
 }
 assert.deepEqual(await run(()=>window.nav240.paid),[]);
 console.log('PASS '+phase);
}

app.whenReady().then(async()=>{
 const win=new BrowserWindow({width:1280,height:930,show:false,webPreferences:{preload,backgroundThrottling:false}});
 const outbound=[];
 const session=win.webContents.session;
 session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},({url},done)=>{
  const cancel=!url.startsWith(local);
  if(cancel)outbound.push(url);
  done({cancel});
 });
 let exit=0;
 try{
  await verify(win);
  assert.deepEqual(outbound,[]);
  session.flushStorageData();
 }catch(error){
  exit=1;console.error(error);
  if(!win.isDestroyed())console.error(await win.webContents.executeJavaScript("document.body.innerText.slice(0,480)"));
 }finally{
  win.destroy();
  app.exit(exit);
 }
});
