const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');

const root=path.join(__dirname,'..');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'xz-density-incidents-ui-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.disableHardwareAcceleration();

app.whenReady().then(async()=>{
 let server,win,exit=0;
 try{
  const {createServer}=await import('vite');
  server=await createServer({root,configFile:false,cacheDir:path.join(profile,'vite-cache'),
   optimizeDeps:{entries:['scripts/fixtures/wave-three-ui.html']},server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
  await server.listen();
  const url=server.resolvedUrls.local[0];
  win=new BrowserWindow({width:1280,height:920,show:false,webPreferences:{backgroundThrottling:false}});
  const external=[];
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,callback)=>{
   const blocked=!details.url.startsWith(url);
   if(blocked)external.push(details.url);
   callback({cancel:blocked});
  });
  const run=script=>win.webContents.executeJavaScript(script,true);
  const wait=async script=>{
   for(let i=0;i<100;i++){const result=await run(script);if(result)return result;await pause(60);}
   throw Error('界面等待超时 '+script);
  };
  const click=async (selector,label,partial=false)=>{
   await wait(`(()=>{const button=[...document.querySelectorAll(${JSON.stringify(selector)})].find(n=>!n.disabled&&n.getClientRects().length&&
    (n.getAttribute('aria-label')===${JSON.stringify(label)}||(${partial}?n.textContent.includes(${JSON.stringify(label)}):n.textContent.trim()===${JSON.stringify(label)})));
    if(!button)return false;button.click();return true;})()`);
  };
  const select=async (label,value)=>{
   await wait(`(()=>{const element=document.querySelector('select[aria-label="${label}"]');if(!element)return false;
     element.value=${JSON.stringify(value)};element.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  };
  const nav=label=>click('#app-sidebar button',label);
  const section=label=>click('.collab-rail button',label);
  const category=label=>click('.collab-cat-tabs button',label);
  const openProject=async name=>{
   await click('.collab-rail .collab-back','所有协作项目');
   await wait(`(()=>{const heading=document.querySelector('.collab-project-card h3[title="${name}"]');const button=heading?.closest('article').querySelector('.primary');if(!button||button.disabled)return false;button.click();return true;})()`);
   await wait(`document.querySelector('.collab-rail h2')?.textContent==='${name}'`);
  };
  const generate=()=>click('.asset-batch-primary','一键生成',true);
  const innerViewportLimit=800;
  const old=process.argv.includes('--baseline'), widths=[1280,1600,1920], result=[];
  const startProject=async mode=>{
   await win.loadURL(url+'scripts/fixtures/wave-three-ui.html?asset-image-batch&mode='+mode);
   await nav('项目协作');
   await wait("!!document.querySelector('.collab-hub, .collab-rail')");
   if(!await run("!!document.querySelector('.collab-rail')"))await click('.collab-hub button, .collab-hub [role=button]','进入项目');
   await section('资产');
   await category('角色');
   await click('.asset-batch-actions button','只生成默认参考妆造',true);
   await wait("waveThree.pendingImages().includes('day')");
   await category('场景');
   await generate();
   await wait("waveThree.pendingImages().includes('studio-night')");
   await category('道具');
   await select('道具关联数量条件','all');
   await generate();
   await wait('document.querySelectorAll(".asset-image-batch-progress-row").length===3');
  };
  const measure=async (mode,page)=>{
   for(const width of widths){
    win.setContentSize(width,900);
    await wait(`innerWidth===${width}`);
    await pause(60);
    const layout=await run(`(()=>{
      const head=document.querySelector('.collab-art-head'),card=document.querySelector('.art-workbench-row');
      const progress=document.querySelector('.asset-image-batch-progress');
      const parts=[...document.querySelectorAll('.asset-image-batch-progress-row')].map(n=>Math.round(n.getBoundingClientRect().top));
      const inputs=[...document.querySelectorAll('.asset-aux-toolbar button,.asset-aux-toolbar select,.asset-image-batch-progress button')].filter(n=>!n.closest('.asset-locator-items'));
      return {controls:Math.round(card.getBoundingClientRect().top-head.getBoundingClientRect().top),cardTop:Math.round(card.getBoundingClientRect().top),
       progress:Math.round(progress.getBoundingClientRect().height),progressRows:new Set(parts).size,
       overflow:document.documentElement.scrollWidth>innerWidth||inputs.some(n=>n.getBoundingClientRect().right>innerWidth),
       issue:inputs.filter(n=>n.getBoundingClientRect().right>innerWidth).map(n=>n.textContent),
       documentWidth:document.documentElement.scrollWidth,
       combined:!!document.querySelector('.asset-aux-toolbar .asset-reference-preference-actions')};
    })()`);
    if(layout.overflow)console.error(layout);
    assert.equal(layout.overflow,false,`${mode} ${page} ${width}px`);
    if(!old){assert.equal(layout.combined,true);assert.ok(layout.progressRows<3);assert.ok(layout.cardTop<innerViewportLimit);}
    result.push({mode,page,width,...layout});
   }
  };
  for(const mode of ['cloud','local']){
   await startProject(mode);
   await measure(mode,'资产');
   await section('美术');
   if(!await run("!!document.querySelector('.art-episode-picker')"))await click('.collab-episode-card','第 1 集',true);
   await category('道具');
   await measure(mode,'美术');
   if(!old){
    await click('.asset-image-batch-progress-row button','停止后续生成');
    await run("waveThree.releaseImage('day')");
    await wait("!!document.querySelector('.asset-image-batch-dismiss')");
    await click('.asset-image-batch-clear','清理已结束');
    assert.equal(await run("document.querySelectorAll('.asset-image-batch-dismiss').length"),0);
    assert.ok(await run("document.querySelectorAll('.asset-image-batch-progress-row').length>=1"));
   }
   assert.deepEqual(await run('waveThree.attemptedPaid'),[]);
  }
  if(!old){
   await win.loadURL(url+'scripts/fixtures/wave-three-ui.html?runtime-incidents');
   await nav('管理后台');
   await click('[role=tab]','运行故障看板');
   await wait("document.querySelector('.runtime-incidents-panel tbody')?.textContent.includes('libtv-submit')");
   await run("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{waveThree.copiedSummary=text;}}})");
   await click('.runtime-incidents-toolbar button','复制本页摘要');
   await wait("document.querySelector('.runtime-incidents-toolbar [role=status]')?.textContent==='已复制脱敏摘要'");
   assert.match(await run('waveThree.copiedSummary'),/LibTV 提交.*2\.8\.213.*503/);
   await run("waveThree.monitorUnavailable=true");
   await click('.runtime-incidents-toolbar button','刷新');
   await wait("document.querySelector('.runtime-incidents-panel [role=alert]')?.textContent.includes('稍后')||document.querySelector('.runtime-incidents-panel [role=alert]')?.textContent.includes('刷新重试')");
   await run("waveThree.monitorUnavailable=false");
   await click('.runtime-incidents-toolbar button','刷新');
   await wait("document.querySelector('.runtime-incidents-panel tbody')?.textContent.includes('libtv-submit')");
   await run(`(()=>{const n=document.querySelectorAll('.runtime-incidents-toolbar select')[1];n.value='save-conflict';n.dispatchEvent(new Event('change',{bubbles:true}));})()`);
   await wait("document.querySelector('.runtime-incidents-panel .admin-empty')?.textContent.includes('暂无')");
   await win.loadURL(url+'scripts/fixtures/wave-three-ui.html?runtime-incidents&non-admin');
   await wait("!!document.querySelector('#app-sidebar button')");
   assert.ok(await run("![...document.querySelectorAll('#app-sidebar button')].some(n=>n.textContent.includes('管理后台'))"));
   assert.deepEqual(await run('waveThree.attemptedPaid'),[]);
  }
  assert.deepEqual(external,[]);
  console.log(JSON.stringify({baseline:old,layouts:result,adminDashboard:!old,paidCalls:0}));
 }catch(error){
  console.error(error);
  if(win&&!win.isDestroyed())console.error(await win.webContents.executeJavaScript('document.body.innerText.slice(0,2300)').catch(()=>null));
  exit=1;
 }finally{
  win?.destroy();
  await server?.close();
  try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100});}catch{}
  app.exit(exit);
 }
});
