const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');

const root=path.resolve(__dirname,'..'),fixture='scripts/fixtures/ustori-connection.html';
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'xz-ustori-connection-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 let server,win,exit=0;
 try{
  const {createServer}=await import('vite');
  server=await createServer({root,configFile:false,cacheDir:path.join(profile,'cache'),logLevel:'error',
   optimizeDeps:{entries:[fixture]},server:{host:'127.0.0.1',port:0,watch:null}});
  await server.listen();
  const local=server.resolvedUrls.local[0];
  win=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{backgroundThrottling:false}});
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},({url},done)=>done({cancel:!url.startsWith(local)}));
  const run=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
  const wait=async(fn,...args)=>{
   for(let i=0;i<100;i++){const value=await run(fn,...args);if(value)return value;await pause(40);}
   throw Error('Timed out: '+fn);
  };
  const button=label=>wait(label=>{
   const match=[...document.querySelectorAll('button')].find(node=>!node.disabled&&node.textContent.trim()===label);
   match?.click();return Boolean(match);
  },label);
  const type=value=>run(value=>{
   const input=document.querySelector('input[placeholder*="www.ustori.com"]');
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
   input.dispatchEvent(new Event('input',{bubbles:true}));
  },value);
  for(const width of [1280,1600,1920]){
   win.setContentSize(width,900);
   await win.loadURL(local+fixture);
   await wait(()=>document.body.innerText.includes('Seedance 2.5 flash')&&document.body.innerText.includes('重新加载浏览器扩展'));
   assert.equal(await run(()=>document.querySelector('.like-connection').scrollWidth<=document.querySelector('.like-connection').clientWidth+1),true);
   await type('https://www.ustori.com/all-projects?kind=drama');
   await wait(()=>document.body.innerText.includes('当前在 UStori 项目列表页'));
   assert.equal(await run(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='保存画布绑定').disabled),true);
   await button('前往 UStori 重新绑定');
   assert.deepEqual(await run(()=>window.ustoriFixture.opened),['https://www.ustori.com/projects/'+'b'.repeat(24)]);
   const project=await run(()=>window.ustoriFixture.project);
   await type(project+'?returnTo=/all-projects?kind=drama#target');
   await button('保存画布绑定');
   await wait(()=>document.body.innerText.includes('已保存画布与网页可用型号'));
   assert.deepEqual(await run(()=>window.ustoriFixture.binds),[{projectUrl:project,canvasId:'test-canvas',pageId:'7:first-document'}]);
   await button('完成');
   const selection=await wait(()=>{
    const model=document.querySelector('select[aria-label="默认模型"]');
    const duration=document.querySelector('select[aria-label="默认视频时长"]');
    return model&&duration&&{id:JSON.parse(model.value)[1],names:[...model.options].map(o=>o.textContent),seconds:[...duration.options].map(o=>Number(o.value))};
   });
   assert.equal(selection.id,'flash');
   assert.ok(selection.names.some(name=>name.endsWith('Seedance 2.5')));
   assert.ok(selection.names.some(name=>name.endsWith('Seedance 2.5 flash')));
   assert.deepEqual(selection.seconds,Array.from({length:27},(_,i)=>i+4));
   assert.equal(await run(()=>window.ustoriFixture.paidCalls),0);
   console.log('PASS UStori connection layout, extension upgrade, binding, and model catalog',width);
  }
 }catch(error){exit=1;console.error(error);}
 finally{
  win?.destroy();await server?.close();app.exit(exit);
 }
});
