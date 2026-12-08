const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:wait}=require('node:timers/promises');
const temp=fs.realpathSync(os.tmpdir()),profile=fs.mkdtempSync(path.join(temp,'xz-director-duration-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.disableHardwareAcceleration();

app.whenReady().then(async()=>{
 let server,window,exit=0;
 try{
  const {createServer}=await import('vite');
  server=await createServer({root:path.join(__dirname,'..'),configFile:false,cacheDir:path.join(profile,'vite-cache'),
   optimizeDeps:{entries:['scripts/fixtures/director-duration.html']},server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
  await server.listen();
  window=new BrowserWindow({width:1280,height:940,show:false,webPreferences:{backgroundThrottling:false}});
  const target=server.resolvedUrls.local[0],blocked=[];
  window.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},({url},callback)=>{
   if(!url.startsWith(target))blocked.push(url);
   callback({cancel:!url.startsWith(target)});
  });
  await window.loadURL(target+'scripts/fixtures/director-duration.html');
  const run=source=>window.webContents.executeJavaScript(source,true);
  const until=async source=>{
   for(let i=0;i<120;i++){const value=await run(source);if(value)return value;await wait(75);}
   const evidence=await run(`JSON.stringify({calls:durationFixture.calls.map(c=>[c.kind,c.profileId]),unexpected:durationFixture.unexpected,held:!!durationFixture.releaseRetry,saved:durationFixture.saved?.map?.(p=>p.episodes?.[0]?.prompts?.map(row=>row.durationEstimate?.status)),text:document.querySelector('.director-stage')?.textContent.slice(-650)})`);
   throw Error('Timed out: '+source+' '+evidence);
  };
  const press=(selector,label)=>until(`(() => { const control=[...document.querySelectorAll(${JSON.stringify(selector)})].find(node=>node.getClientRects().length&&!node.disabled&&(node.getAttribute('aria-label')===${JSON.stringify(label)}||node.textContent.trim()===${JSON.stringify(label)})); if (!control) return false; control.click(); return true; })()`);
  const selectDuration=(label,seconds)=>run(`(() => {const node=document.querySelector('select[aria-label="${label}"]');node.value='${seconds}';node.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const escape=()=>run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  const openDirector=async query=>{
   await window.loadURL(target+'scripts/fixtures/director-duration.html'+query);
   await press('#app-sidebar button','导演工作台');
   await until('document.querySelector(".quick-budget-readout")');
  };
  await press('#app-sidebar button','导演工作台');
  await until('document.querySelector(\'.quick-scene-card\')?.getClientRects().length');
  await press('.quick-generation-controls button','生成');
  await until('durationFixture.releaseRetry&&document.querySelectorAll(".duration-estimate-ready").length===2&&durationFixture.saved?.[0].episodes[0].prompts.filter(p=>p.durationEstimate?.status==="estimated").length===2');
  await run('durationFixture.releaseRetry();durationFixture.releaseRetry=null');
  await until('document.querySelector(".duration-estimate-ready")?.textContent.includes("11 秒")&&document.querySelector(".duration-estimate-action")?.textContent==="补估"');
  const first=await run('durationFixture.calls');
  assert.deepEqual(first.map(row=>[row.kind,row.profileId]),[['body','director-fixture'],['review','director-fixture'],['estimate','director-fixture'],['estimate','director-fixture']]);
  assert.equal(first[0].independent,true);
  assert.equal(first[2].skillIsolated,true);
  assert.equal(first[2].stream,true);assert.equal(first[2].analysisMode,true);
  assert.notEqual(first[2].taskId,first[3].taskId);
  assert.deepEqual(first[3].input.segments.map(row=>row.segment_id),['1-1-3']);
  assert.match(first[2].input.segments[0].script,/- 她掏出手机/);
  assert.match(first[2].input.segments[0].prompt,/【内心独白/);
  await run(`(() => { const node=document.querySelector('.duration-estimate-review');node.focus();node.dispatchEvent(new FocusEvent('focusin',{bubbles:true})); })()`);
  await until(`document.querySelector('[role="tooltip"]')?.textContent.includes('模型漏掉了这个片段')`);
  await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.activeElement.blur()");
  const widths=[1280,1600,1920];
  for(const width of widths){
   window.setContentSize(width,940);
   await until(`innerWidth===${width}`);
   const layout=await run(`(() => {const header=document.querySelector('.quick-scene-prompts-title'),title=header.querySelector('.director-duration-heading'),a=header.querySelector('.director-duration-reestimate'),b=header.querySelector('.director-duration-retry'),rect=node=>node.getBoundingClientRect(),middle=node=>(rect(node).top+rect(node).bottom)/2; return {aligned:Math.abs(middle(title)-middle(a))<2&&Math.abs(middle(a)-middle(b))<2,inside:rect(title).right<=rect(a).left&&rect(b).right<=rect(header).right,primary:getComputedStyle(b).backgroundColor,primaryText:getComputedStyle(b).color,secondary:getComputedStyle(a).backgroundColor,height:rect(header).height};})()`);
   assert.ok(layout.aligned&&layout.inside,JSON.stringify({width,layout}));
   assert.equal(layout.primary,'rgb(108, 86, 189)');assert.equal(layout.primaryText,'rgb(255, 255, 255)');
   assert.notEqual(layout.secondary,'rgb(255, 255, 255)');
   assert.ok(layout.height<65,JSON.stringify(layout));
  }
  await run(`(() => {const node=document.querySelector('select[aria-label="估时模型"]');node.value='estimator-fixture';node.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await press('.prompt-card button','补估');
  await until('durationFixture.releaseRetry&&document.querySelector(".director-duration-progress")?.textContent==="估时 0/1"');
  await run('durationFixture.releaseRetry();durationFixture.releaseRetry=null');
  await until('document.querySelector(".duration-estimate-tight")?.textContent.includes("34 秒")');
  await until('document.querySelector(".director-duration-result")?.textContent.includes("成功 1 条 · 失败 0 条")');
  let calls=await run('durationFixture.calls');
  assert.deepEqual(calls.map(row=>[row.kind,row.profileId]),[...first.map(row=>[row.kind,row.profileId]),['estimate','estimator-fixture']]);
  assert.deepEqual(calls[4].input.segments.map(row=>row.segment_id),['1-1-3']);
  assert.equal(calls[4].analysisMode,false);
  for(const width of widths){
   window.setContentSize(width,940);
   await until(`innerWidth===${width}`);
   const result=await run(`(() => { const caps=document.querySelector('select[aria-label="最高视频时长"]'); const ready=[...document.querySelectorAll('.duration-estimate-ready')].find(node=>node.textContent.includes('30 秒')); ready.scrollIntoView({block:'center'});ready.focus();ready.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));return {choices:[...caps.options].map(option=>option.value),cap:caps.value,overflow:document.documentElement.scrollWidth>innerWidth}; })()`);
   assert.deepEqual(result,{choices:['15','30','45'],cap:'30',overflow:false});
   const popup=await until(`(() => { const popup=document.querySelector('[role=tooltip] .duration-estimate-detail');if(!popup)return false;const rect=popup.getBoundingClientRect();return {text:popup.textContent,left:rect.left,right:rect.right}; })()`);
   for(const label of ['自然演完 34 秒','发声 0 秒','非并行动作 33.4 秒','气口缓冲 0.6 秒'])assert.ok(popup.text.includes(label),JSON.stringify(popup));
   assert.ok(popup.left>=0&&popup.right<=width,JSON.stringify(popup));
   await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.activeElement.blur()");
  }
  await press('.director-batch-launcher > button','一键生成整本提示词');
  const batchOptions=await until(`(() => {const node=document.querySelector('select[aria-label="整本最高视频时长"]');return node&&[...node.options].map(option=>option.value);})()`);
  assert.deepEqual(batchOptions,['15','30','45']);
  await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  await press('.prompt-card button','编辑');
  await until('document.querySelector("[aria-label=\\"编辑提示词 1-1-1\\"]")?.getClientRects().length');
  await run(`(() => {const node=document.querySelector('[aria-label="编辑提示词 1-1-1"]');node.focus();const v=node.textContent;node.textContent=v+'手工核对。';node.dispatchEvent(new InputEvent('input',{bubbles:true,data:'手工核对。'}));})()`);
  await press('.prompt-card button','保存修改');
  await until('document.querySelector(".duration-estimate-review")?.textContent==="待复核"');
  assert.equal((await run('durationFixture.calls')).length,5);
  await press('.prompt-card button','重估时长');
  await until('durationFixture.calls.length===6&&document.querySelectorAll(".duration-estimate-ready").length===3');
  await press('.director-duration-actions button','重估时长');
  await until('durationFixture.releaseRetry&&document.querySelector(".director-duration-progress")?.textContent==="估时 0/3"');
  await press('.director-duration-actions button','取消估时');
  await until('durationFixture.cancelled.length===1&&document.querySelector(".director-duration-result")?.textContent.includes("已取消")');
  assert.deepEqual(await run('durationFixture.unexpected'),[]);
  await window.loadURL(target+'scripts/fixtures/director-duration.html?auto=1');
  await press('#app-sidebar button','导演工作台');
  await press('.quick-generation-controls button','生成');
  await until('document.querySelector(".duration-estimate-overload")?.textContent.includes("自然 36 秒")&&[...document.querySelectorAll(".prompt-locator-toolbar button")].some(b=>b.textContent.trim()==="重分本场")');
  assert.deepEqual(await run('durationFixture.calls.map(row=>row.kind)'),['plan','body','estimate']);
  const initial=await run('durationFixture.saved[0].episodes[0].prompts.map(p=>p.content)');
  await press('.prompt-locator-toolbar button','重分本场');
  await press('.workspace-dialog button','取消');
  assert.deepEqual(await run('durationFixture.saved[0].episodes[0].prompts.map(p=>p.content)'),initial);
  assert.equal(await run('durationFixture.calls.filter(row=>row.kind==="body").length'),1);
  await press('.prompt-locator-toolbar button','重分本场');
  await press('.workspace-dialog button','确认');
  await until('durationFixture.saved[0].episodes[0].prompts.length>'+initial.length+'&&durationFixture.saved[0].episodes[0].prompts.every(p=>p.content.includes("第 2 版"))');
  assert.equal(await run('durationFixture.calls.filter(row=>row.kind==="body").length'),2);
  assert.ok((await run('durationFixture.saved[0].promptHistory.map(p=>p.content)')).some(content=>initial.includes(content)));
  assert.deepEqual(await run('durationFixture.unexpected'),[]);
  await window.loadURL(target+'scripts/fixtures/director-duration.html?legacy=1');
  await press('#app-sidebar button','导演工作台');
  await until('document.querySelector(".duration-estimate-ready")?.textContent.includes("9 秒")');
  await press('.director-duration-actions button','重估时长');
  await until('durationFixture.saved?.[0].episodes[0].prompts[0].durationEstimate.version==="3.0.0"');
  const refreshed=await run('durationFixture.saved[0].episodes[0].prompts[0]');
  assert.equal(refreshed.durationEstimate.status,'estimated');
  assert.equal(refreshed.durationEstimate.recommendedSeconds,4);
  assert.match(refreshed.content,/500万，OK/);
  assert.deepEqual(await run('durationFixture.unexpected'),[]);
  const boundaries={
   15:[['15.00',1],['15.01',1],['17.50',1],['18.00',1],['18.001',2],['18.01',2],['35.00',3]],
   30:[['30.00',1],['30.01',1],['32.00',1],['35.00',1],['35.001',2],['35.01',2],['65.00',3]],
   45:[['45.00',1],['45.01',1],['50.00',1],['50.001',2],['50.01',2],['95.00',3]],
  };
  const assertCompactReference=async(cap,seconds)=>{
   await press('.quick-source-tabs button','自动分段稿 · 1 段');
   const label=`划分参考 ${cap} 秒 · 紧凑 · 自然 ${Number(seconds)} 秒`;
   await until(`document.querySelector('.quick-plan-timing')?.textContent.includes(${JSON.stringify(label)})`);
   for(const width of widths){
    window.setContentSize(width,940);
    await until(`innerWidth===${width}`);
    const layout=await run(`(() => {
      const label=document.querySelector('.quick-plan-timing span'),rail=label.parentElement;
      const bounds=label.getBoundingClientRect(),railBounds=rail.getBoundingClientRect(),range=document.createRange();
      range.selectNodeContents(label);
      const text=range.getBoundingClientRect();
      const lineTops=[...range.getClientRects()].map(rect=>rect.top);
      return {visible:bounds.width>0&&bounds.left>=Math.max(0,railBounds.left)&&bounds.right<=Math.min(innerWidth,railBounds.right)+1
        &&text.left>=bounds.left&&text.right<=bounds.right&&label.scrollWidth<=label.clientWidth+1,
        oneLine:lineTops.length>0&&Math.max(...lineTops)-Math.min(...lineTops)<1};
    })()`);
    assert.deepEqual(layout,{visible:true,oneLine:true},`紧凑参考栏 ${width} / ${cap} / ${seconds}`);
   }
  };
  for(const [tier,values] of Object.entries(boundaries))for(const [seconds,count] of values){
   const cap=Number(tier),natural=Number(seconds),compact=count===1&&natural>cap;
   const query=`?boundary=${seconds}&cap=${cap}`;
   await openDirector(query);
   assert.equal(await run(`document.querySelector('select[aria-label="最高视频时长"]').value`),'30');
   await press('.quick-apply-calibration','应用到全剧');
   await selectDuration('最高视频时长',cap);
   await until(`document.querySelector('.quick-budget-readout')?.textContent.includes('预计 ${count} 条')`);
   for(const width of widths){
    window.setContentSize(width,940);
    await until(`innerWidth===${width}`);
    assert.ok(await run(`(() => {
      const cap=document.querySelector('select[aria-label="最高视频时长"]'), preview=document.querySelector('.quick-budget-readout');
      return [cap,preview].every(node=>{const rect=node.getBoundingClientRect();return rect.width>0&&rect.left>=0&&rect.right<=innerWidth&&node.scrollWidth<=node.clientWidth+1;});
    })()`),`单场控件被裁切 ${width} / ${cap} / ${seconds}`);
    await press('.director-batch-launcher > button','一键生成整本提示词');
    await until(`document.querySelector('.director-batch-calibration')?.textContent.includes('/ ${count} 条')`);
    const layout=await run(`(() => {
      const cap=document.querySelector('select[aria-label="整本最高视频时长"]'), preview=document.querySelector('.director-batch-calibration'), dialog=preview.closest('[role="dialog"]');
      const bounds=dialog.getBoundingClientRect();
      return {choices:[...cap.options].map(o=>o.value),value:cap.value,visible:[cap,preview].every(node=>{const rect=node.getBoundingClientRect();return rect.width>0&&rect.left>=bounds.left&&rect.right<=bounds.right&&node.scrollWidth<=node.clientWidth+1;})};
    })()`);
    assert.deepEqual(layout,{choices:['15','30','45'],value:tier,visible:true},`${width} / ${cap} / ${seconds}`);
    await escape();
   }
   await press('.quick-generation-controls button','生成');
   await until(`[...durationFixture.runs.values()].some(row=>row.phase==='completed'&&row.plan?.segments.length===${count})`);
   await until(`document.querySelector('.quick-budget-readout')?.textContent.includes('已划分 ${count} 条')`);
   const savedPlan=await run('durationFixture.saved[0].episodes[0].quickScenePlans[0]');
   assert.equal(savedPlan.editorialBudget.totalEstimatedSeconds,natural);
   assert.equal(savedPlan.editorialBudget.targetCount,count);
   assert.equal(savedPlan.editorialBudget.compact,compact);
   assert.equal(savedPlan.segments.map(s=>savedPlan.sourceText.slice(s.sourceStart,s.sourceEnd)).join(''),savedPlan.sourceText);
   if(compact){
    const segment=savedPlan.segments[0],compression=segment.durationCompression;
    assert.equal(segment.naturalEstimatedSeconds,natural);
    assert.equal(segment.recommendedDurationSeconds,cap);
    assert.equal(compression.naturalEstimatedSeconds,natural);
    assert.equal(compression.targetDurationSeconds,cap);
    assert.equal(compression.paceFactor,Math.round(natural/cap*10000)/10000);
    assert.match(compression.kind,new RegExp(`\\b${cap}\\b`));
    assert.deepEqual(await run('durationFixture.saved[0].episodes[0].prompts[0].durationCompression'),compression);
   }else{
    assert.ok(savedPlan.segments.every(segment=>segment.durationCompression===undefined));
   }
   if(natural===({15:18,30:35,45:50})[cap]){
    await assertCompactReference(cap,seconds);
    await openDirector(query+'&reopen=1');
    await until(`document.querySelector('.quick-budget-readout')?.textContent.includes('已划分 1 条')`);
    await assertCompactReference(cap,seconds);
    assert.deepEqual(await run('durationFixture.calls'),[]);
   }
   assert.deepEqual(await run('durationFixture.unexpected'),[]);
  }
  await openDirector('?saved237=1');
  const historical=await run('durationFixture.saved[0].episodes[0]');
  assert.deepEqual(historical.prompts.map(row=>row.label),['1-1-1','1-1-2']);
  assert.equal(historical.quickScenePlans[0].editorialBudget.totalEstimatedSeconds,32);
  await until(`document.querySelector('.quick-budget-readout')?.textContent.includes('已划分 2 条')
    &&document.querySelector('.director-stage')?.textContent.includes('旧版提示词，第 1 条。')
    &&document.querySelector('.director-stage')?.textContent.includes('旧版提示词，第 2 条。')`);
  assert.equal(await run(`[...document.querySelectorAll('.quick-run-warning')].some(node=>node.textContent.includes('设定已变化'))`),false);
  assert.deepEqual(await run('durationFixture.calls'),[]);
  await press('.quick-generation-controls button','生成');
  await until(`[...durationFixture.runs.values()].some(row=>row.phase==='completed')
    &&document.querySelector('.quick-budget-readout')?.textContent.includes('已划分 1 条')`);
  const regenerated=await run('durationFixture.saved[0]');
  assert.deepEqual(regenerated.episodes[0].prompts.map(row=>row.label),['1-1-1']);
  assert.equal(regenerated.episodes[0].prompts[0].durationCompression.naturalEstimatedSeconds,32);
  assert.equal(regenerated.episodes[0].quickScenePlans.length,2);
  for(const old of historical.prompts)assert.ok(regenerated.promptHistory.some(row=>row.id===old.id&&row.label===old.label&&row.content===old.content));
  await openDirector('?saved237=1&reopen=1');
  await until(`document.querySelector('.quick-budget-readout')?.textContent.includes('已划分 1 条')`);
  await assertCompactReference(30,32);
  assert.deepEqual(await run('durationFixture.calls'),[]);

  const staleNotice=`[...document.querySelectorAll('.quick-run-warning')].some(node=>node.textContent.includes('设定已变化'))`;
  const openOldPace=async()=>{
   await openDirector('?savedPace=1');
   await until(`document.querySelector('.quick-budget-readout')?.textContent.includes('已划分 2 条')`);
   assert.equal(await run(`document.querySelector('input[aria-label="短剧节奏梯度"]').value`),'-150');
   assert.equal(await run(staleNotice),false);
  };
  await openOldPace();
  assert.equal(await run('durationFixture.saved[0].episodes[0].quickScenePlans[0].editorialBudget.timingScale'),32/57.65);
  await run(`document.querySelector('.director-pace-rail').dispatchEvent(new WheelEvent('wheel',{deltaY:-1,bubbles:true,cancelable:true}))`);
  await until(staleNotice);
  assert.equal(await run(`document.querySelector('input[aria-label="短剧节奏梯度"]').value`),'-145');
  assert.deepEqual(await run('durationFixture.calls'),[]);

  await openOldPace();
  await run(`(() => {
   const editor=document.querySelector('.quick-scene-textarea[contenteditable="true"]');
   editor.focus();
   editor.append(document.createElement('br'),document.createTextNode('△ 她等待两秒。'));
   editor.dispatchEvent(new InputEvent('input',{bubbles:true}));
   editor.blur();
  })()`);
  await until(staleNotice);
  assert.deepEqual(await run('durationFixture.calls'),[]);

  await openOldPace();
  await press('.quick-generation-controls button','生成');
  await until(`[...durationFixture.runs.values()].some(row=>row.phase==='completed')`);
  const preciseRun=await run('[...durationFixture.runs.values()].find(row=>row.phase==="completed")');
  assert.equal(preciseRun.snapshot.timingScale,0.55);
  assert.equal(preciseRun.plan.editorialBudget.totalEstimatedSeconds,31.7075);
  assert.equal(preciseRun.plan.segments.length,1);
  assert.equal(await run(staleNotice),false);

  for(const kind of ['native','legacy']){
   await window.loadURL(target+'scripts/fixtures/director-duration.html?repair45='+kind);
   await press('#app-sidebar button','导演工作台');
   await until('document.querySelector(".quick-budget-readout")');
   if(kind==='native')await selectDuration('最高视频时长',45);
   await press('.quick-generation-controls button','生成');
   await until(`[...durationFixture.runs.values()].some(row=>row.phase==='completed')`);
   if(kind==='legacy'){
    await selectDuration('最高视频时长',45);
    await press('.director-duration-actions button','重估时长');
   }
   await until(`document.querySelector('.duration-estimate-overload')?.textContent.includes('自然 51 秒')`);
   const current=await run('durationFixture.saved[0].episodes[0].prompts');
   assert.ok(current.every(row=>row.content.includes('第 1 版')));
   assert.equal(current[0].durationEstimate.maxDurationSeconds,45);
   assert.equal(current[0].recommendedDurationSeconds,undefined);
   if(kind==='native')assert.equal(current[0].durationCompression.naturalEstimatedSeconds,48);
   await press('.prompt-locator-toolbar button','重分本场');
   await press('.workspace-dialog button','确认');
   await until(`durationFixture.saved[0].episodes[0].prompts.length>${current.length}&&durationFixture.saved[0].episodes[0].prompts.every(p=>p.content.includes('第 2 版'))`);
   const repaired=await run('durationFixture.saved[0]');
   assert.ok(repaired.episodes[0].prompts.every(p=>p.maxDurationSeconds===45&&p.durationEstimate.maxDurationSeconds===45));
   assert.ok(current.every(row=>repaired.promptHistory.some(p=>p.id===row.id&&p.content===row.content)));
   assert.deepEqual(await run('durationFixture.unexpected'),[]);
  }
  assert.deepEqual(blocked,[]);
  console.log(JSON.stringify({widths,exactBatches:[3,1,1,1,3],partialResultsPersistBeforeRetry:true,deepSeekFastAndOtherProfilesUnchanged:true,preciseHiddenFailureTooltip:true,
   headerAlignmentAndPurple:true,progressSummaryAndCancellation:true,legacy35MappedTo30:true,manualCuts:true,staleManualEdit:true,keyboardTooltip:true,
   overloadKeepsFirstDraft:true,explicitResegmentAfterConfirmation:true,legacyV2ReadAndExplicitV3Reestimate:true,
   exactSecondBoundaries:boundaries,compressedSceneReopened:[15,30,45],historicalV237PreservedThenRegenerated:true,
   historicalCompactPace:{pace:-150,sourceAndPaceChangesDetected:true,newScale:0.55,newTotal:31.7075},
   overload51AndResegment:['native','legacy'],paidCalls:0}));
 }catch(error){exit=1;console.error(error);}
 finally{
  window?.destroy();await server?.close();
  if(path.dirname(fs.realpathSync(profile))===temp)await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:200});
  app.exit(exit);
 }
});
