const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {setTimeout:pause}=require('node:timers/promises');

const profile=fs.mkdtempSync(path.join(os.tmpdir(),'xz-video-pool-download-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.disableHardwareAcceleration();
app.on('window-all-closed',()=>{});

app.whenReady().then(async()=>{
 let server,win,code=0;
 try{
  const {createServer}=await import('vite');
  const fixture='scripts/fixtures/wave-three-ui.html';
  server=await createServer({root:path.join(__dirname,'..'),configFile:false,cacheDir:path.join(profile,'vite'),
   optimizeDeps:{entries:[fixture]},server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
  await server.listen();
  const local=server.resolvedUrls.local[0];
  win=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{backgroundThrottling:false}});
  const external=[];
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},({url},callback)=>{
   const cancel=!url.startsWith(local);
   if(cancel)external.push(url);
   callback({cancel});
  });
  const run=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
  const wait=async(fn,...args)=>{
   for(let i=0;i<140;i++){const result=await run(fn,...args);if(result)return result;await pause(40);}
   throw Error('等待超时 '+fn+' '+JSON.stringify(args));
  };
  const click=(selector,label)=>wait((selector,label)=>{
   const element=[...document.querySelectorAll(selector)].find(node=>node.getClientRects().length&&!node.disabled&&
    (node.getAttribute('aria-label')===label||node.textContent.trim()===label));
   if(!element)return false;element.click();return true;
  },selector,label);
  const pool='.project-video-pool',head=pool+' .video-pool-header-actions button';
  const picker='[aria-label="视频池集数"]',card='[aria-label="选择分镜 1-1-1"]';
  for(const width of [1280,1600,1920]){
   win.setContentSize(width,900);
   await win.loadURL(local+fixture+'?pool-download');
   await click('#app-sidebar button','项目协作');
   await wait(()=>!!document.querySelector('.collab-hub,.collab-rail'));
   if(!await run(()=>!!document.querySelector('.collab-rail')))await click('.collab-hub button','进入项目');
   await click('.collab-rail button','视频池');
   const full=()=>wait(()=>document.querySelector('.video-pool-header-actions button.primary')?.textContent.includes('下载全剧（10）'));
   await full();
   await click(picker,'视频池集数');
   await wait(width=>innerWidth===width&&[...document.querySelectorAll('.video-pool-header-actions button,.video-pool-episode-options')].every(node=>{
    const bounds=node.getBoundingClientRect();return bounds.width>0&&bounds.left>=0&&bounds.right<=innerWidth;
   }),width);
   await click('.video-pool-episode-options button','清空');
   for(const ep of [1,5,14])await click('.video-pool-episode-options label','第 '+ep+' 集');
   await click(picker,'视频池集数');
   assert.equal(await run(()=>document.querySelector('[aria-label="视频池场景"]').disabled),true);
   await click(card,'选择分镜 1-1-1');
   await click(head,'下载所选（6）');
   await wait(()=>document.querySelector('.video-pool-download-progress')?.textContent.includes('0/6')&&!document.querySelector('.video-pool-download-summary'));
   await wait(()=>document.querySelector('.video-pool-download-summary')?.textContent.includes('已下载 5 条，1 条未完成'));
   await click('.video-pool-download-report summary','查看未完成镜头');
   await wait(()=>document.querySelector('.video-pool-download-report details[open] li')?.textContent.includes('5-1-1'));
   assert.equal(await run(()=>waveThree.poolRequests[0].wrapProject),false);
   assert.equal(await run(()=>waveThree.poolRequests[0].ids.some(id=>id.jobId.startsWith('pool-3-')||id.jobId.startsWith('pool-1-1-'))),false);
   await run(()=>{waveThree.failedConnected=true;});
   await click('.video-pool-download-summary button','仅重试未完成');
   await wait(()=>document.querySelector('.video-pool-download-progress')?.textContent.includes('0/1')&&!document.querySelector('.video-pool-download-summary'));
   await wait(()=>document.querySelector('.video-pool-download-summary')?.textContent.includes('已下载 6 条'));
   assert.deepEqual(await run(()=>[waveThree.poolRequests[1].retryToken,waveThree.poolRequests[1].ids??null]),['qa-original-folder',null]);
   await click(picker,'视频池集数');
   await click('.video-pool-episode-options button','清空');
   await click('.video-pool-episode-options label','第 1 集');
   assert.equal(await run(()=>document.querySelector('[aria-label="视频池场景"]').disabled),false);
   await click(picker,'视频池集数');
   await click('.video-pool-grid button','查看 1-2-1 的生成结果');
   await click('.video-pool-dialog-actions button','仅选最新');
   await click('.video-pool-dialog-actions button','下载所选（1）');
   await wait(()=>document.querySelector('.video-pool-download-summary')?.textContent.includes('已下载 1 条'));
   const single=await run(()=>waveThree.poolRequests.at(-1));
   assert.deepEqual(single.ids,[{jobId:'pool-1-2-2'}]);
   assert.equal(single.wrapProject,false);
   await click('.video-pool-dialog-actions button','全部成功视频');
   await click('.video-pool-dialog-actions button','上传到云端（2）');
   await click('[role=dialog] button','取消');
   assert.equal(await run(()=>waveThree.poolRequests.some(request=>request.jobIds)),false);
   await click('.video-pool-dialog-actions button','上传到云端（2）');
   await click('[role=dialog] button','确认上传');
   await wait(()=>waveThree.poolRequests.some(request=>request.jobIds?.length===2));
   await click('.video-pool-results-dialog button','关闭对话框');
   await click(head,'删除所选（2）');
   await wait(()=>document.querySelector('.delete-confirm')?.textContent.includes('1-2-1'));
   await click('.delete-confirm button','取消');
   await click(picker,'视频池集数');
   await click('.video-pool-episode-options button','全剧');
   await click(picker,'视频池集数');
   await click(head,'全选分镜');
   await full();
   await click(head,'下载全剧（10）');
   assert.equal(await run(()=>waveThree.poolRequests.at(-1).wrapProject),true);
   assert.equal(await run(()=>waveThree.attemptedPaid.length),0);
   console.log('PASS 视频池多选、进度、仅重试失败、上传及删除确认',width);
  }
  assert.deepEqual(external,[]);
 }catch(error){console.error(error);code=1;}
 finally{win?.destroy();await server?.close();app.exit(code);}
}).catch(error=>{console.error(error);app.exit(1);});
