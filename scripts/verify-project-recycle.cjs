const assert=require('node:assert/strict');
if(!process.versions.electron){
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
 const result=require('node:child_process').spawnSync(require('electron'),[__filename],{env,windowsHide:true,stdio:'inherit',timeout:120000});
 if(result.error)throw result.error;
 assert.equal(result.status,0);
 return;
}
const {app,BrowserWindow}=require('electron'),os=require('node:os'),path=require('node:path'),fs=require('node:fs');
const {setTimeout:pause}=require('node:timers/promises');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'xz-recycle-ui-'));
app.setPath('userData',profile);app.setPath('sessionData',profile);app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 let win,server,code=0;
 try{
  const {createServer}=await import('vite');
  server=await createServer({root:path.join(__dirname,'..'),configFile:false,cacheDir:path.join(profile,'vite-cache'),
   optimizeDeps:{entries:['scripts/fixtures/wave-three-ui.html']},server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
  await server.listen();const url=server.resolvedUrls.local[0];
  win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
  const blocked=[];win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,reply)=>{
   const cancel=!details.url.startsWith(url);if(cancel)blocked.push(details.url);reply({cancel});
  });
  const run=js=>win.webContents.executeJavaScript(js,true);
  const wait=async js=>{for(let i=0;i<120;i++){if(await run(js))return;await pause(50);}throw Error('等待超时 '+js);};
  const click=(selector,text)=>wait(`(()=>{const item=[...document.querySelectorAll(${JSON.stringify(selector)})].find(row=>row.textContent.trim()===${JSON.stringify(text)}&&!row.disabled&&row.getClientRects().length);if(!item)return false;item.click();return true;})()`);
  const filter=kind=>run(`(()=>{const select=document.querySelector('select[aria-label="回收站项目类型"]');select.value=${JSON.stringify(kind)};select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  for(const width of [1280,1600,1920]){
   win.setContentSize(width,900);
   await win.loadURL(url+'scripts/fixtures/wave-three-ui.html?recycle-unified');
   await click('#app-sidebar button','项目协作');
   await wait("!!document.querySelector('.collab-hub,.collab-rail')");
   assert.equal(await run("document.body.innerText.includes('最近删除（3天内可恢复）')"),false);
   await click('#app-sidebar button','回收站');
   await wait("document.querySelectorAll('.recycle-item').length===4");
   assert.equal(await run("document.querySelector('input[aria-label=回收站保留天数]').value"),'3');
   assert.equal(await run("/Invalid Date|1970\\/1\\/1/.test(document.querySelector('.project-recycle-page').innerText)"),false);
   assert.equal(await run("document.querySelector('.project-recycle-page').scrollWidth<=document.querySelector('.project-recycle-page').clientWidth+1"),true);
   await filter('director');await wait("document.querySelectorAll('.recycle-item').length===1");
   await filter('collab');await wait("document.querySelectorAll('.recycle-item').length===2");
   await click('.recycle-item button','永久删除');await click('[role=dialog] button','取消');
   assert.deepEqual(await run('waveThree.operations'),[]);
   await click('.recycle-item button','恢复项目');
   await wait("waveThree.operations[0]?.projectId==='local-trash' && document.querySelectorAll('.recycle-item').length===1");
   await filter('all');
   await click('.recycle-header button','清空回收站');
   await click('[role=dialog] button','确认永久清理');
   await wait("waveThree.operations[1]?.projectId==='cloud-trash' && !document.querySelector('.recycle-item')");
   assert.deepEqual(await run('waveThree.attemptedPaid'),[]);
   console.log('PASS unified recycle '+width);
  }
  assert.deepEqual(blocked,[]);
 }catch(error){console.error(error);if(win&&!win.isDestroyed())console.error(await win.webContents.executeJavaScript('document.body.innerText.slice(0,1800)').catch(()=>null));code=1;}
 finally{win?.destroy();await server?.close();try{fs.rmSync(profile,{recursive:true,force:true});}catch{}app.exit(code);}
});
