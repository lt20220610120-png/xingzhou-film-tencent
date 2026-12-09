const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');
const root=path.resolve(__dirname,'..'),fixture='scripts/fixtures/libtv-multi-account.html';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-multi-'));
app.setPath('userData',dir);app.setPath('sessionData',dir);app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 let win,server,code=0;
 try{
  server=await (await import('vite')).createServer({root,configFile:false,cacheDir:path.join(dir,'vite'),logLevel:'error',optimizeDeps:{entries:[fixture]},server:{host:'127.0.0.1',port:0,watch:null}});
  await server.listen();
  win=new BrowserWindow({show:false,width:1280,height:800,webPreferences:{backgroundThrottling:false}});
  const local=server.resolvedUrls.local[0];
  win.webContents.session.webRequest.onBeforeRequest({urls:['https://*/*','http://*/*']},({url},done)=>done({cancel:!url.startsWith(local)}));
  await win.loadURL(local+fixture);
  const run=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
  const wait=async(fn,...args)=>{for(let i=0;i<180;i++){const found=await run(fn,...args);if(found)return found;await pause(50);}throw Error('等待超时 '+fn.toString());};
  const click=label=>wait(label=>{const btn=[...document.querySelectorAll('button')].find(el=>!el.disabled&&el.textContent.trim()===label);btn?.click();return !!btn;},label);
  const choose=(selector,id)=>run((selector,id)=>{const el=document.querySelector(selector);el.value=id;el.dispatchEvent(new Event('change',{bubbles:true}));},selector,id);
  await wait(()=>window.libtvQA?.schema.length&&document.querySelector('#asset select')?.options.length===2);
  assert.equal(await run(()=>document.querySelectorAll('select[aria-label="LibTV 扣费账号"]').length),0);
  await run(()=>libtvQA.resize(5));
  await wait(()=>document.querySelectorAll('select[aria-label="LibTV 扣费账号"]').length===2);
  const selector='#asset select[aria-label="LibTV 扣费账号"]';
  for(const width of [1280,1600,1920]){
   win.setContentSize(width,900);await pause(60);
   assert(await run(()=>[...document.querySelectorAll('select[aria-label="LibTV 扣费账号"]')].every(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth;})));
  }
  await choose(selector,'slot-2');await wait(()=>document.querySelector('#asset')?.textContent.includes('此账号无当前型号'));
  assert(await run(()=>document.querySelector('#asset button').disabled));
  const modelChoice=await run(()=>[...document.querySelector('#asset select').options].find(o=>o.text==='image-slot-2').value);
  await choose('#asset select',modelChoice);await click('提交资产');
  const first=await run(()=>libtvQA.submitted[0]);assert.equal(first.libtvIdentity,'identity-2');assert.equal(first.model,'image-slot-2');
  await run(()=>libtvQA.disconnect('slot-2'));
  await wait(()=>document.querySelector('#asset')?.textContent.includes('请在连接设置核对 LibTV 账号与空间'));
  assert(await run(()=>[...document.querySelectorAll('#asset button')].find(button=>button.textContent==='提交资产')?.disabled));
  await click('生成视频');await wait(()=>libtvQA.submitted.length===2);
  const second=await run(()=>libtvQA.submitted[1]);assert.equal(second.libtvSlotId,'slot-1');assert.equal(second.model,'video-slot-1');
  await click('管理账号');await wait(()=>document.querySelector('[aria-label="管理 LibTV 账号"]')?.options.length===5);
  await click('新增账号');await wait(()=>document.querySelector('[aria-label="一次性官方授权链接"]')?.value);
  await click('复制授权链接');assert.equal(await run(()=>libtvQA.copied),'https://www.liblib.tv/fixture?batch=1');
  await click('在默认浏览器打开');assert.equal(await run(()=>libtvQA.opened),1);
  await click('取消等待');await wait(()=>!document.querySelector('[aria-label="一次性官方授权链接"]'));
  await choose('[aria-label="管理 LibTV 账号"]','slot-3');await click('设为默认');await wait(()=>libtvQA.defaultSlotId==='slot-3');await click('完成');
  await wait(()=>document.querySelector('.generation-composer')?.textContent.includes('此账号无当前型号'));
  assert.equal(await run(()=>libtvQA.submitted.length),2);
  await click('下载');await wait(()=>document.querySelector('.generation-cleanup-notice')?.textContent.includes('已按 LibTV 规则下载带水印结果'));
  assert.equal(await run(()=>libtvQA.exported.libtvJobId),'libtv-job');
  console.log(JSON.stringify({widths:[1280,1600,1920],singleMinimal:true,slots:5,parallelSelections:true,unavailableModelBlocked:true,cachedDisconnectedAccountBlocked:true,copied:true,explicitBrowser:true,noPaidCalls:true}));
 }catch(e){console.error(e);code=1;}
 finally{win?.destroy();await server?.close();await fs.promises.rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:200}).catch(()=>{});app.exit(code);}
});
