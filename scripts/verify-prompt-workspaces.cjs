const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');

const root=path.join(__dirname,'..'),fixture='scripts/fixtures/wave-three-ui.html';
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'xz-prompt-workspaces-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.disableHardwareAcceleration();

app.whenReady().then(async()=>{
 let server,win,exit=0;
 try{
  const {createServer}=await import('vite');
  server=await createServer({root,configFile:false,cacheDir:path.join(profile,'vite'),optimizeDeps:{entries:[fixture]},server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
  await server.listen();
  const url=server.resolvedUrls.local[0];
  win=new BrowserWindow({show:false,width:1280,height:920,webPreferences:{backgroundThrottling:false}});
  const outbound=[];
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},({url:target},callback)=>{
   const cancel=!target.startsWith(url);
   if(cancel)outbound.push(target);
   callback({cancel});
  });
  const run=code=>win.webContents.executeJavaScript(code);
  const wait=async code=>{
   for(let i=0;i<100;i++){const result=await run(code);if(result)return result;await pause(50);}
   throw Error('界面等待超时 '+code);
  };
  const click=(selector,label)=>wait(`(()=>{const node=[...document.querySelectorAll(${JSON.stringify(selector)})].find(n=>!n.disabled&&n.getClientRects().length&&(n.textContent.trim()===${JSON.stringify(label)}||n.getAttribute('aria-label')===${JSON.stringify(label)}));if(!node)return false;node.click();return true;})()`);
  const select=`document.querySelector('select[aria-label="项目提示词版本"]')`;
  const choose=id=>wait(`(()=>{const node=${select};if(!node||!Array.from(node.options).some(option=>option.value===${JSON.stringify(id)}))return false;node.value=${JSON.stringify(id)};node.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  const section=label=>click('.collab-rail button',label);
  const openShots=async count=>{
   await wait(`document.querySelectorAll('.collab-shot-card').length===${count}||!!document.querySelector('.collab-episode-card')`);
   if(await run("!!document.querySelector('.collab-episode-card')"))await run("document.querySelector('.collab-episode-card').click()");
   await wait(`document.querySelectorAll('.collab-shot-card').length===${count}`);
  };
  const enter=async(mode,legacy=false)=>{
   await win.loadURL(url+fixture+'?prompt-workspaces&mode='+mode+(legacy?'&legacy':''));
   await click('#app-sidebar button','项目协作');
   if(!await run("!!document.querySelector('.collab-rail')"))await click('.collab-hub button','进入项目');
   await wait("!!document.querySelector('.collab-rail')");
  };
  for(const mode of ['local','cloud']){
   await enter(mode);
   for(const width of [1280,1600,1920]){
    win.setContentSize(width,900);
    await wait(`innerWidth===${width}`);
    await section('清单核实');
    await choose('edition:test-short');
    await section('分镜');
    await openShots(4);
    assert.equal(await run(select+'.value'),'edition:test-short');
    assert.equal(await run("document.querySelector('.collab-shot-card').dataset.shotId"),'sbv:alternate-0');
    await section('视频池');
    await wait("document.querySelectorAll('.video-pool-row').length===4");
    await click('.project-video-pool button','下载全剧（2）');
    await wait("waveThree.versionRequests.at(-1)?.operation==='download'");
    assert.deepEqual(await run('waveThree.versionRequests.at(-1).ids'),[{jobId:'new-video'},{jobId:'new-video-2'}]);
    await click('.project-video-pool button','导出剪映草稿');
    await wait("waveThree.versionRequests.at(-1)?.operation==='draft'");
    assert.equal(await run('waveThree.versionRequests.at(-1).storyboardVersionId'),'edition:test-short');
    await choose('edition:original:qa-director');
    await wait("document.querySelectorAll('.video-pool-row').length===2");
    await click('.project-video-pool button','下载全剧（1）');
    await wait("waveThree.versionRequests.at(-1)?.ids.some(row=>row.jobId==='old-video')");
    assert.equal(await run('waveThree.versionRequests.at(-1).storyboardVersionId'),'legacy');
    await section('分镜');
    await openShots(2);
    assert.equal(await run("document.querySelector('.collab-shot-card').dataset.shotId"),'original-0');
    await section('清单核实');
    assert.equal(await run(select+'.value'),'edition:original:qa-director');
    assert(await run(select+'.getBoundingClientRect().right<=innerWidth'));
    await click('#app-sidebar button','管理后台');
    await wait("document.querySelectorAll('.admin-workspace-tabs [role=tab]').length===4");
    assert.deepEqual(await run("[...document.querySelectorAll('.admin-workspace-tabs [role=tab]')].map(el=>el.textContent.trim())"),['软件授权卡密','用户与邀请','WorkBuddy 号池','运行故障看板']);
    assert.equal(await run("document.querySelector('.admin-workspace-tabs [aria-selected=true]').textContent.trim()"),'用户与邀请');
    console.log('PASS '+mode+' '+width);
    await click('#app-sidebar button','项目协作');
   }
  }
  await enter('local',true);
  await section('分镜');
  await openShots(2);
  assert.equal(await run('!!'+select),false);
  await section('视频池');
  await wait("document.querySelectorAll('.video-pool-row').length===2");
  assert.deepEqual(await run('waveThree.attemptedPaid'),[]);
  assert.deepEqual(outbound,[]);
 }catch(error){exit=1;console.error(error);}
 finally{win?.destroy();await server?.close();app.exit(exit);}
});
