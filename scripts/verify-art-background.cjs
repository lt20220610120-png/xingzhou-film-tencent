const assert=require('node:assert/strict');
if(!process.versions.electron){
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 const result=require('node:child_process').spawnSync(require('electron'),[__filename],{env,windowsHide:true,stdio:'inherit',timeout:180000});
 if(result.error)throw result.error;
 assert.equal(result.status,0);
 return;
}
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');

const root=path.join(__dirname,'..');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'xz-art-background-ui-'));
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
  const open=async (mode,extra='')=>{
   await win.loadURL(url+'scripts/fixtures/wave-three-ui.html?art-background&mode='+mode+extra);
   await click('#app-sidebar button','项目协作');
   await wait("!!document.querySelector('.collab-hub, .collab-rail')");
   if(!await run("!!document.querySelector('.collab-rail')"))await click('.collab-hub button, .collab-hub [role=button]','进入项目');
   await click('.collab-rail button','信息读取');
   assert.equal(await run("!!document.querySelector('.art-background-recovery summary')"),true);
   assert.equal(await run("document.body.innerText.includes('待处理项自动记为无需补充')"),false);
  };
  const start=()=>click('.collab-analyze-btn','分析 / 继续未完成');
  for(const width of [1280,1600,1920]){
   win.setContentSize(width,920);
   await open('cloud',width===1280?'&explicit-context':'');
   await start();
   await wait("document.querySelector('.art-config-execution [role=alert]')?.textContent.includes('ECONNREFUSED')");
   assert.equal(await run('waveThree.backgroundCalls.length'),1);
   assert.equal(await run('waveThree.episodeCalls.length'),0);
   assert.match(await run("document.querySelector('.art-config-execution [role=alert]').textContent"),/模拟 WorkBuddy 未启动/);
   await run("waveThree.backgroundMode='success';waveThree.backgroundRetries=1;waveThree.inventoryMode='unauthorized'");
   await start();
   await wait("document.querySelector('.art-config-status [role=status]')?.textContent.includes('自动重试 1/4 · HTTP 503')");
   await wait("document.querySelector('.art-config-execution [role=alert]')?.textContent.includes('模拟模型密钥不可用')");
   assert.deepEqual(await run('waveThree.episodeCalls.map(row=>row.n)'),[1,2]);
   const context=await run('waveThree.backgroundCheckpoint().scriptContext');
   assert.equal(context.complete,true);
   assert.match(context.genre,/上海港/);
   if(width===1280)assert.match(context.genre,/大兴安岭/);
   await wait("document.body.innerText.includes('本机已保存 1 集候选清单')");
   await run("waveThree.inventoryMode='success';waveThree.transientInventory=1");
   await start();
   await wait("document.querySelector('.art-config-status [role=status]')?.textContent.includes('自动重试 1/4 · HTTP 502')");
   if(width===1280){
    await click('.collab-analysis-actions button','停止分析');
    await wait("document.body.innerText.includes('分析已停止，已完成清单已保存')");
    await pause(2500);
    assert.deepEqual(await run('waveThree.episodeCalls.map(row=>row.n)'),[1,2,2]);
    await run("waveThree.transientInventory=1");
    await start();
   }
   await wait("document.body.innerText.includes('本机已保存 3 集候选清单')");
   assert.deepEqual(await run('waveThree.episodeCalls.map(row=>row.n)'),width===1280?[1,2,2,2,2,3]:[1,2,2,2,3]);
   await click('.art-background-recovery summary','查看／补充全剧背景');
   assert.equal(await run("document.querySelector('.art-background-recovery textarea').value.includes('上海港')"),true);
   assert.equal(await run("document.querySelector('.art-analysis-info').scrollWidth<=document.querySelector('.art-analysis-info').clientWidth+1"),true);
   assert.deepEqual(await run('waveThree.attemptedPaid'),[]);
  }
  await open('local');
  await click('.art-background-recovery summary','查看／补充全剧背景');
  await run(`(()=>{const textarea=document.querySelector('.art-background-recovery textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(textarea,'人工补充：1982 年深秋');textarea.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click('.art-background-recovery button','保存背景');
  await wait('waveThree.backgroundCheckpoint().scriptContext?.manual===true');
  assert.deepEqual(await run('[waveThree.backgroundCalls.length,waveThree.episodeCalls.length]'),[0,0]);
  await run("waveThree.inventoryMode='invalid'");
  await start();
  await wait("document.querySelector('.art-config-execution [role=alert]')?.textContent.includes('未提取出有效美术清单')");
  assert.deepEqual(await run('waveThree.episodeCalls.map(row=>[row.n,row.usesManual])'),[[1,true],[1,true]]);
  assert.match(await run('document.body.innerText'),/本机已保存 0 集候选清单/);
  assert.deepEqual(await run('waveThree.attemptedPaid'),[]);

  await open('cloud','&persist-art-run');
  await run("waveThree.backgroundMode='success';waveThree.voiceMode='invalid'");
  await start();
  const localNotice="document.body.innerText.includes('本轮分析已跑完 · 尚有局部待核对／待补项')";
  const localError="document.querySelector('.art-config-execution [role=alert]')?.textContent.includes('第 2 集对白待核对')";
  await wait(localNotice+' && '+localError);
  assert.deepEqual(await run('waveThree.voiceCalls'),[2,2]);
  assert.equal(await run("document.body.innerText.includes('分析暂停')"),false);
  await open('cloud','&persist-art-run');
  await wait(localNotice+' && '+localError);
  assert.equal(await run("document.body.innerText.includes('分析暂停')"),false);
  await run('waveThree.voiceDelay=500');
  await start();
  await wait("document.body.innerText.includes('读取第 2 集正常对白')");
  await wait("waveThree.backgroundCheckpoint().analysisRun?.status==='complete'");
  assert.deepEqual(await run('waveThree.voiceCalls'),[2]);
  assert.deepEqual(await run('waveThree.episodeCalls'),[]);

  await open('local','&persist-art-run');
  await run("waveThree.backgroundMode='success';waveThree.backgroundRetries=1");
  await start();
  await wait("document.querySelector('.art-config-status [role=status]')?.textContent.includes('自动重试')");
  await click('.collab-analysis-actions button','停止分析');
  await wait("waveThree.backgroundCheckpoint().analysisRun?.status==='stopped'");
  await open('local','&persist-art-run');
  await wait("document.body.innerText.includes('分析已停止，已完成清单已保存')");
  assert.equal(await run("document.body.innerText.includes('分析暂停')"),false);
  assert.deepEqual(await run('waveThree.backgroundCalls'),[]);

  await run(`(()=>{const select=document.querySelector('select[aria-label="美术分析方式"]');select.value='guided';select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await wait("waveThree.backgroundCheckpoint().workflow==='guided'");
  await run("waveThree.backgroundMode='success'");
  await click('.collab-analyze-btn','生成第 1 集');
  await wait("waveThree.backgroundCheckpoint().analysisRun?.status==='awaiting-review'");
  assert.deepEqual(await run('waveThree.episodeCalls.map(row=>row.n)'),[1]);
  await open('local','&persist-art-run');
  await wait("document.querySelector('.collab-analyze-btn')?.textContent.includes('等待核实第 1 集')");
  assert.equal(await run("document.body.innerText.includes('分析暂停')"),false);

  for(const width of [1280,1600,1920]){
   win.setContentSize(width,920);
   await win.loadURL(url+'scripts/fixtures/wave-three-ui.html?admin-role-list');
   await click('#app-sidebar button','管理后台');
   await wait("document.querySelectorAll('#admin-users-panel button[title*=制片]').length===47");
   const tabs=['软件授权卡密','用户与邀请','WorkBuddy 号池','运行故障看板'];
   for(const tab of tabs){
    await click('.admin-workspace-tabs button',tab);
    await wait('document.querySelector(".admin-workspace-tabs [aria-selected=true]").textContent.trim()==='+JSON.stringify(tab));
    assert.equal(await run("document.body.innerText.includes('工作区加载失败')"),false);
   }
   await click('.admin-workspace-tabs button','用户与邀请');
   await run("document.querySelector('#admin-users-panel button[title^=设为制片]').click()");
   await wait("waveThree.operations.length===1");
   assert.deepEqual(await run('waveThree.operations[0]'),{userId:'registered',isProducer:true});
   await run("[...document.querySelectorAll('#admin-users-panel .admin-row')].find(r=>r.textContent.includes('隔离注册用户')).querySelector('button[title=取消制片身份]').click()");
   await wait("waveThree.operations.length===2");
   assert.deepEqual(await run('waveThree.operations[1]'),{userId:'registered',isProducer:false});
  }
  await win.loadURL(url+'scripts/fixtures/wave-three-ui.html?admin-role-list&non-admin');
  await wait("!!document.querySelector('#app-sidebar')");
  assert.equal(await run("document.querySelector('#app-sidebar').textContent.includes('管理后台')"),false);
  assert.equal(await run("Boolean(document.querySelector('.admin-panel'))"),false);
  assert.deepEqual(external,[]);
  console.log(JSON.stringify({widths:[1280,1600,1920],adminTabs:4,mixedRoles:48,backgroundErrors:true,manualBackground:true,invalidInventoryStop:true,successfulResume:true,automaticRetry:true,stopDuringRetry:true,localPendingAfterReopen:true,stoppedAfterReopen:true,guidedAfterReopen:true,paidCalls:0}));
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
