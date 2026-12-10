const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:wait}=require('node:timers/promises');
const root=path.join(__dirname,'..');
const temp=fs.realpathSync(os.tmpdir());

if(!process.versions.electron){
 const profile=fs.mkdtempSync(path.join(temp,'xz-voice242-ui-'));
 try{
  const report=require('node:child_process').spawnSync(require('electron'),[__filename,profile],{stdio:'inherit',windowsHide:true,timeout:120000});
  if(report.error)throw report.error;
  process.exitCode=report.status??1;
 }finally{
  assert.equal(path.dirname(profile),temp);
  assert.match(path.basename(profile),/^xz-voice242-ui-/);
  fs.rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150});
 }
 return;
}

const {app,BrowserWindow,protocol}=require('electron');
const profile=fs.realpathSync(process.argv[2]);
assert.equal(path.dirname(profile),temp);
assert.match(path.basename(profile),/^xz-voice242-ui-/);
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{scheme:'xzmedia',privileges:{standard:true,secure:true,stream:true}}]);

const wav=Buffer.alloc(44+1600);
wav.write('RIFF',0);
wav.writeUInt32LE(wav.length-8,4);
wav.write('WAVEfmt ',8);
wav.writeUInt32LE(16,16);
wav.writeUInt16LE(1,20);
wav.writeUInt16LE(1,22);
wav.writeUInt32LE(8000,24);
wav.writeUInt32LE(16000,28);
wav.writeUInt16LE(2,32);
wav.writeUInt16LE(16,34);
wav.write('data',36);
wav.writeUInt32LE(wav.length-44,40);
const widths=[1280,1600,1920];

app.whenReady().then(async()=>{
 let server,win,exit=0;
 try{
  const {createServer}=await import('vite');
  const fixture='scripts/fixtures/project-voice-242.html';
  server=await createServer({root,configFile:false,cacheDir:path.join(profile,'vite'),logLevel:'error',
   optimizeDeps:{entries:[fixture]},server:{host:'127.0.0.1',port:0,watch:null}});
  await server.listen();
  const local=server.resolvedUrls.local[0],external=[];
  protocol.handle('xzmedia',()=>new Response(wav,{headers:{'Content-Type':'audio/wav','Content-Length':String(wav.length)}}));
  win=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{backgroundThrottling:false}});
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},({url},done)=>{
   const cancel=!url.startsWith(local);
   if(cancel)external.push(url);
   done({cancel});
  });
  const run=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
  const until=async(fn,...args)=>{
   for(let attempt=0;attempt<100;attempt++){
    const value=await run(fn,...args);
    if(value)return value;
    await wait(50);
   }
   throw Error('Timed out '+fn.toString()+' '+JSON.stringify(args));
  };
  const click=label=>until(label=>{
   const button=[...document.querySelectorAll('button')].find(button=>!button.disabled&&
    (button.textContent.trim()===label||button.getAttribute('aria-label')===label));
   button?.click();
   return !!button;
  },label);
  const audioMatches=key=>until(key=>document.querySelector('[aria-label="甲固定音色"]')?.src.endsWith(voiceFixture[key].mediaId),key);

  for(const width of widths){
   win.setContentSize(width,900);
   await win.loadURL(local+fixture+'?width='+width);
   await audioMatches('first');
   await until(()=>[...document.querySelectorAll('.voice-status-badge')].some(node=>node.textContent==='历史可用，待确认'));
   assert.equal(await run(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth),0);
   assert.match(await run(()=>document.querySelector('.project-voices').textContent),/待认领历史样音（1）/);
   await run(()=>{document.querySelector('[aria-label="甲固定音色"]').load();});
   await until(()=>document.querySelector('[aria-label="甲固定音色"]').duration>0);
   await run(()=>{document.getElementById('voice-card-manual:actor').querySelector('.project-voice-results').open=true;});
   await click('删除甲样音1');
   const detail=await until(()=>document.querySelector('[role=dialog]')?.textContent);
   assert.match(detail,/影响协作项目的全部成员/);
   assert.match(detail,/自动改采样音 2/);
   await click('取消');
   assert.equal(await run(()=>voiceFixture.updates.length),0);

   await run(()=>{voiceFixture.failures.push('404 fixture rejected');});
   await click('删除甲样音1');
   await click('确认删除');
   await until(()=>document.querySelector('[role=dialog] [role=alert]')?.textContent.includes('404 fixture rejected'));
   assert.equal(await run(()=>voiceFixture.updates.length),1);
   await audioMatches('first');

   await run(()=>{voiceFixture.failures.push('fixture response lost','fixture response lost');});
   await click('确认删除');
   await until(()=>document.querySelector('[role=dialog] [role=alert]')?.textContent.includes('fixture response lost'));
   assert.equal(await run(()=>new Set(voiceFixture.updates.slice(1).map(request=>request.operationId)).size),1);
   await audioMatches('first');

   await click('确认删除');
   await audioMatches('second');
   await until(()=>[...document.querySelectorAll('[role=status]')].some(node=>node.textContent==='项目记录已删除，文件清理中'));
   assert.equal(await run(()=>document.querySelector('[role=dialog]')),null);
   assert.deepEqual(await run(()=>voiceFixture.picker()),[
    ['voice-slot:manual:actor','bc1dff0d-5e56-4ddd-bf2a-51837bd28466',true],
    ['voice-slot:manual:previous','29078bc9-37d5-4636-a4ee-0a17131bb252',false],
    ['independent-same-name',null,false],
   ]);
   await run(()=>{document.getElementById('voice-card-manual:actor').querySelector('.project-voice-results').open=true;});
   await click('删除甲样音1');
   assert.match(await until(()=>document.querySelector('[role=dialog]')?.textContent),/角色音色将留空/);
   await click('确认删除');
   await until(()=>!document.querySelector('[aria-label="甲固定音色"]'));
   assert.deepEqual(await run(()=>voiceFixture.picker().map(row=>row[0])),['voice-slot:manual:previous','independent-same-name']);
   await run(()=>{voiceFixture.denied=true;voiceFixture.refresh();});
   await until(()=>[...document.querySelectorAll('[role=alert]')].some(node=>node.textContent.includes('403 fixture permission revoked')));
   assert.equal(await run(()=>document.querySelectorAll('.project-voices audio').length),0);
   assert.equal(await run(()=>voiceFixture.paid),0);
  }
  assert.deepEqual(external,[]);
  console.log(JSON.stringify({widths,deletionPreview:true,cancel:true,failedDeleteRetainsSample:true,immutableRetry:true,
   fallbackPlayback:true,emptySlot:true,historicalAudition:true,independentSameName:true,revocationClearsAudition:true,paidCalls:0}));
 }catch(error){
  console.error(error,await win?.webContents.executeJavaScript('document.body.textContent').catch(()=>''));exit=1;
 }finally{win?.destroy();await server?.close();app.exit(exit);}
});
