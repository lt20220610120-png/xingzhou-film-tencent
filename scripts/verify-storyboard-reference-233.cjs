const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');

const root=path.resolve(__dirname,'..');
const fixture='scripts/fixtures/storyboard-reference-233.html';
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'xz-ref-233-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.disableHardwareAcceleration();
app.on('window-all-closed',()=>{});

const bytes=Buffer.alloc(44+16000);
bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);
bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
bytes.writeUInt32LE(8000,24);bytes.writeUInt32LE(16000,28);bytes.writeUInt16LE(2,32);
bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(bytes.length-44,40);
for(let i=44;i<bytes.length;i+=2)bytes.writeInt16LE(Math.round(Math.sin((i-44)*Math.PI*440/8000)*400),i);

app.whenReady().then(async()=>{
 let server,win,code=0,readAudio=0;
 try{
  const {createServer}=await import('vite');
  server=await createServer({root,configFile:false,cacheDir:path.join(profile,'vite'),logLevel:'error',
   optimizeDeps:{entries:[fixture]},server:{host:'127.0.0.1',port:0,watch:null},
   plugins:[{name:'fixture-audio',configureServer(instance){instance.middlewares.use('/fixture-audio.wav',(_req,res)=>{
    readAudio++;res.setHeader('Content-Type','audio/wav');res.setHeader('Content-Length',bytes.length);res.end(bytes);
   });}}]});
  await server.listen();
  const address=server.resolvedUrls.local[0];
  for(const width of [1280,1600,1920]){
   win=new BrowserWindow({show:false,width,height:900,useContentSize:true,webPreferences:{backgroundThrottling:false,autoplayPolicy:'no-user-gesture-required'}});
   win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},({url},done)=>done({cancel:!url.startsWith(address)}));
   const run=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
   const wait=async(fn,...args)=>{
    for(let i=0;i<100;i++){const result=await run(fn,...args);if(result)return result;await pause(45);}
    throw Error('等待隔离界面超时 '+fn+' '+JSON.stringify(args));
   };
   const click=label=>wait(label=>{
    const button=[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===label&&!el.disabled);
    button?.click();
    return !!button;
   },label);
   const text=()=>run(()=>document.querySelector('textarea[aria-label="提示词"]').value);
   const audioCount=()=>run(()=>[...document.querySelectorAll('.reference-alias')].map(el=>el.textContent.trim()).filter(text=>text.startsWith('@audio')).length);
   await win.loadURL(address+fixture);
   await wait(()=>document.querySelector('textarea[aria-label="提示词"]')?.value.includes('手改花纹'));
   await pause(420);
   assert.match(await text(),/红盖头一方（参考@image1），手改花纹。/);
   assert.match(await text(),/白日，外，石仙村贺家院门口（参考@image7），手改木门。/);
   assert.doesNotMatch(await text(),/梁彩萍|花纹。（参考/);
   assert.equal(await audioCount(),3);
   assert.equal(await run(()=>referenceFixture.writes.length),0);

   await run(()=>referenceFixture.open('main',false));
   await wait(()=>document.querySelector('textarea[aria-label="提示词"]')?.value.includes('手搭在桌沿上'));
   assert.match(await text(),/梁彩萍（参考@image1），手搭在桌沿上。；/);
   assert.match(await text(),/红盖头一方（参考@image2），绣并蒂莲。/);
   assert.match(await text(),/白日，外，石仙村贺家院门口（参考@image8），木门半开。/);
   assert.equal(await run(()=>{referenceFixture.flush();return JSON.parse(localStorage.getItem(referenceFixture.draftKey)).value.prompt.includes('手改花纹。（参考@image1）');}),true);
   assert.equal(await run(()=>referenceFixture.writes.length),0);

   await run(()=>referenceFixture.open('archive',false));
   await wait(()=>document.querySelector('textarea[aria-label="提示词"]')?.value.includes('绣旧花纹'));
   assert.match(await text(),/白日，外，石仙村贺家院门口（参考@image8），木门半开。/);
   assert.equal(await run(()=>referenceFixture.writes.length),0);

   await run(()=>referenceFixture.open('fresh'));
   await wait(()=>document.querySelector('textarea[aria-label="提示词"]')?.value.includes('湿石板反光'));
   assert.equal(await text(),'【基础设定】\n场景：拂晓，室外，白日镇（参考@image1），湿石板反光。');
   assert.equal(await run(()=>referenceFixture.writes.length),0);

   await run(()=>referenceFixture.open('main'));
   await wait(()=>document.querySelector('textarea[aria-label="提示词"]')?.value.includes('手改花纹'));
   await click('参考音频');
   await wait(()=>document.querySelectorAll('.resource-picker-select').length===2);
   const all=await run(()=>[...document.querySelectorAll('.resource-picker-select')].map(el=>[el.getAttribute('aria-label'),el.getAttribute('aria-pressed')]));
   assert.deepEqual(all,[['选择韩小芹音色','true'],['选择环境风声.wav','true']]);
   const before=readAudio;
   assert.equal(await run(async()=>{
    const audio=document.querySelector('.resource-picker-audio audio');
    await audio.play();audio.pause();return Math.round(audio.duration);
   }),1);
   assert.ok(readAudio>before,'真实 Chromium 从模拟云端读取音频');
   const bounds=await run(()=>{
    const panel=document.querySelector('.project-resource-picker').getBoundingClientRect();
    return [panel.left,panel.right,innerWidth];
   });
   assert.ok(bounds[0]>=0&&bounds[1]<=bounds[2]);
   await click('确认引用');
   assert.equal(await audioCount(),3,'不自动删除旧分镜的双槽位');
   await click('参考音频');
   await wait(()=>document.querySelectorAll('.resource-picker-select').length===2);
   await run(()=>document.querySelector('[aria-label="选择韩小芹音色"]').click());
   await wait(()=>document.querySelector('[aria-label="选择韩小芹音色"]')?.getAttribute('aria-pressed')==='false');
   await run(()=>document.querySelector('[aria-label="选择韩小芹音色"]').click());
   await wait(()=>document.querySelector('[aria-label="选择韩小芹音色"]')?.getAttribute('aria-pressed')==='true');
   await click('确认引用');
   assert.equal(await audioCount(),2,'重新勾选只新增一个音色引用');
   await click('保存分镜');
   assert.equal(await run(()=>referenceFixture.writes.length),1);
   assert.match(await run(()=>referenceFixture.writes[0].updates.content),/白日，外，石仙村贺家院门口（参考@image7），手改木门。/);
   await run(()=>referenceFixture.open('main'));
   await wait(()=>document.querySelector('textarea[aria-label="提示词"]')?.value.includes('手改花纹'));
   assert.doesNotMatch(await text(),/花纹。（参考/);
   await click('重新载入本条关联素材');
   await wait(()=>[...document.querySelectorAll('.reference-alias')].filter(el=>el.textContent.trim().startsWith('@image')).length===8);
   assert.match(await text(),/手改花纹。/);
   assert.doesNotMatch(await text(),/花纹。（参考/);
   assert.equal(await run(()=>referenceFixture.writes.length),1,'重新载入只更新草稿');
   assert.equal(await run(()=>referenceFixture.generations),0);
   console.log(width+' px: 场景引用落位、手改草稿、只读旧版、音频单行及实际播放通过');
   win.destroy();win=null;
  }
 }catch(error){code=1;console.error(error);}
 finally{
  win?.destroy();await server?.close();
  try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100});}catch(error){if(error.code!=='EPERM')console.error(error);}
  app.exit(code);
 }
});
