const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');

const root=path.resolve(__dirname,'..');
const fixture='scripts/fixtures/storyboard-reference-236.html';
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'xz-ref-236-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.disableHardwareAcceleration();
app.on('window-all-closed',()=>{});

function assertLabels(prompt){
 assert.match(prompt,/梁素棠（参考@image\d+）,站在院中廊下梁守义跟前，面向梁彩萍，/);
 assert.match(prompt,/；梁彩萍（参考@image\d+）,站在朝南正屋窗边/);
 assert.match(prompt,/；梁守义（参考@image\d+）,坐在院中廊下/);
 assert.match(prompt,/日，内，荷湾镇河埠巷陶家院（参考@image\d+），院门/);
 assert.match(prompt,/钥匙串一串（参考@image\d+），起始由陶婶右手拿着；窗扣一副/);
 assert.match(prompt,/梁素棠（参考@audio1），语气客气、收尾干脆；马凤芝（参考@audio2），语气急、带质问；贺松年（参考@audio3），语气平静、不接茬。/);
}

app.whenReady().then(async()=>{
 let server,win,code=0;
 try{
  const {createServer}=await import('vite');
  server=await createServer({root,configFile:false,cacheDir:path.join(profile,'vite'),logLevel:'error',optimizeDeps:{entries:[fixture]},
   server:{host:'127.0.0.1',port:0,watch:null}});
  await server.listen();
  const address=server.resolvedUrls.local[0];
  for(const width of [1280,1600,1920]){
   win=new BrowserWindow({show:false,width,height:900,useContentSize:true,webPreferences:{backgroundThrottling:false,partition:'reference-236-'+width}});
   win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},({url},done)=>done({cancel:!url.startsWith(address)}));
   const run=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
   const wait=async(fn,...args)=>{
    for(let i=0;i<170;i++){const result=await run(fn,...args);if(result)return result;await pause(45);}
    throw Error('等待隔离界面超时 '+fn+' '+JSON.stringify(args));
   };
   const click=label=>wait(label=>{
    const button=[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===label&&!el.disabled);
    button?.click();return !!button;
   },label);
   const state=()=>run(()=>({prompt:document.querySelector('textarea[aria-label="提示词"]').value,
    refs:[...document.querySelectorAll('.reference-alias')].map(el=>el.getAttribute('aria-label'))}));
   const open=(view,editable=true)=>run((view,editable)=>referenceFixture.open(view,editable),view,editable);
   const assertWidth=()=>run(()=>{
    const header=document.querySelector('.collab-shot-card>header');
    const rect=header.getBoundingClientRect();
    const buttons=[...header.querySelectorAll('.storyboard-reference-actions>button,.storyboard-reference-actions summary,.storyboard-save-actions button')];
    const visible=buttons.filter(el=>el.getClientRects().length).map(el=>({label:el.textContent.trim(),rect:el.getBoundingClientRect()}));
    return {labels:visible.map(el=>el.label),outside:visible.filter(el=>el.rect.left<rect.left-1||el.rect.right>rect.right+1||el.rect.right>innerWidth||el.rect.bottom>rect.bottom+1).map(el=>el.label)};
   });
   await win.loadURL(address+fixture);
   await wait(()=>document.querySelector('textarea[aria-label="提示词"]')?.value.includes('梁素棠'));
   await pause(420);
   const original=await state();
   assert.equal(original.prompt,await run(()=>referenceFixture.fullPrompt));
   assert.deepEqual(original.refs,['@image1 · 手动图','@image2 · 梁彩萍']);
   await click('按基础设定补齐关联');
   const linked=await state();
   assertLabels(linked.prompt);
   assert.match(linked.prompt,/窗扣一副（参考@image\d+），关闭。/);
   assert.equal(linked.refs.length,14);
   assert.deepEqual(linked.refs.slice(0,2),original.refs);
   assert.ok(!linked.refs.some(ref=>ref.includes('长凳')));
   await click('按基础设定补齐关联');
   assert.deepEqual(await state(),linked);
   await click('导入本场景素材');
   const imported=await state();
   assert.deepEqual(imported,{prompt:linked.prompt,refs:[...linked.refs,'@image12 · 长凳']});
   await click('导入本场景素材');
   assert.deepEqual(await state(),imported);
   await run(()=>document.querySelector('button[aria-label="移除梁守义"]').click());
   const removed=await state();
   assert.ok(!removed.refs.some(ref=>ref.includes('梁守义')));
   await click('按基础设定补齐关联');
   await click('导入本场景素材');
   assert.deepEqual(await state(),removed);
   const layout=await assertWidth();
   assert.ok(layout.labels.some(label=>label.startsWith('恢复素材')));
   assert.deepEqual(layout.outside,[]);
   await run(()=>document.querySelector('.storyboard-reference-actions summary').click());
   await click('梁守义');
   const restored=await state();
   assert.deepEqual(restored.refs,[...removed.refs,'@image12 · 梁守义']);
   assert.match(restored.prompt,/梁守义（参考@image12）,坐在院中廊下/);
   assert.equal(await run(()=>referenceFixture.writes.length),0);

   await open('partial',false);
   await wait(()=>Boolean(document.querySelector('[data-shot-id="source"]')));
   const partial=await state();
   assertLabels(partial.prompt);
   assert.doesNotMatch(partial.prompt,/窗扣一副（参考/);
   assert.equal(partial.refs.length,12,'7 人物、1 场景、1 道具、3 音色');
   await run(()=>{
    const trigger=document.querySelector('.storyboard-material-trigger');
    trigger.scrollIntoView({block:'center'});
    trigger.focus();
    trigger.click();
   });
   const hint=await wait(()=>document.querySelector('.storyboard-material-popover:popover-open p')?.textContent);
   assert.match(hint,/窗扣/);
   assert.doesNotMatch(hint,/梁素棠|钥匙串/);
   assert.equal(await run(()=>[...document.querySelectorAll('.storyboard-reference-actions>button')].every(el=>el.disabled)),true);
   assert.equal(await run(()=>referenceFixture.writes.length),0);

   await open('published');
   await wait(()=>Boolean(document.querySelector('[data-shot-id="published-shot"]')));
   const previous=await state();
   assert.equal(previous.prompt,await run(()=>referenceFixture.compiledPrompt));
   await run(()=>{
    const textarea=document.querySelector('textarea[aria-label="提示词"]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(textarea,referenceFixture.fullPrompt);
    textarea.dispatchEvent(new Event('input',{bubbles:true}));
   });
   await pause(420);
   assert.equal((await state()).prompt,await run(()=>referenceFixture.fullPrompt));
   await click('保存分镜');
   await wait(()=>referenceFixture.writes.length===1);
   assert.equal(await run(()=>referenceFixture.writes[0].updates.content),await run(()=>referenceFixture.fullPrompt));
   await run(()=>referenceFixture.flush());
   await open('published');
   await wait(()=>Boolean(document.querySelector('[data-shot-id="published-shot"]')));
   assert.equal((await state()).prompt,await run(()=>referenceFixture.fullPrompt));
   assert.deepEqual((await state()).refs,previous.refs);
   await click('按基础设定补齐关联');
   assert.equal((await state()).prompt,previous.prompt);
   assert.equal(await run(()=>referenceFixture.writes.length),1);
   assert.equal(await run(()=>referenceFixture.generations),0);
   console.log(width+' px: 双入口、顺序与幂等、删除恢复、只读缺项、手动擦标保存及顶栏布局通过');
   win.destroy();win=null;
  }
 }catch(error){code=1;console.error(error);}
 finally{
  win?.destroy();await server?.close();
  try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100});}catch(error){if(error.code!=='EPERM')console.error(error);}
  app.exit(code);
 }
});
