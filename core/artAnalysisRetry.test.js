import test from 'node:test';
import assert from 'node:assert/strict';
import {runContinuousArtAnalysis} from './artContinuousAnalysis.js';
import {getArtDistributionController} from './artAnalysisPipeline.js';
import {artAnalysisRunView} from './artAnalysisStatus.js';
import {cancelArtModelJob} from './artModelQueue.js';
import textProvider from '../electron/text-provider.cjs';

const description='成年男性，短黑发，方脸、灰色短袖和深色长裤。';
const name=n=>n===6?'李四':'张三';
const assets=n=>[{category:'character',name:'【'+name(n)+'】'}];

function fixture(faults={}){
 const project={id:crypto.randomUUID(),episodes:Array.from({length:25},(_,i)=>{
  const n=i+1;
  return {id:'ep'+n,episodeNumber:n,title:'第'+n+'集',content:n+'-1 客厅 日 内\n'+name(n)+'喝水。',prompts:[{id:'p'+n,label:n+'-1-1',
   content:'【基础设定】\n人物：'+name(n)+'（参考@），肤色偏深、短黑发。\n场景：客厅\n道具：水杯'}]};
 })};
 let ledger={workflow:'auto-publish',episodes:{}},binding=null;
 const events=[],published=[],retry=[],remote={},profile={id:'m',model:'mock'};
 const api={artReviewLoadLocal:async()=>ledger,artReviewSaveLocal:async({data})=>{ledger=structuredClone(data)},analysisLoad:async()=>null,
  promptArtStatus:async()=>({enabled:true}),promptArtLoad:async()=>structuredClone(binding),
  promptArtSave:async p=>{assert.equal(p.baseRevision,binding?.revision||0);binding={...structuredClone(p.data),revision:(binding?.revision||0)+1};return structuredClone(binding);},
  collabPatchStoryboard:async p=>{published.push(...p.prompts.map(row=>row.label));return project;},
  collabArtReviewSave:async p=>remote[p.episodeNumber]={...structuredClone(p.data),version:1},
  collabArtReviewPublish:async p=>({...remote[p.episodeNumber],version:2}),
  aiChat:async p=>{
   const initial=p.messages[0].content,last=p.messages[1].content;
   let stage,n,result;
   if(p.artBackground){
    stage='background';
    result=JSON.stringify({background:'家中日常',era:'当代',tone:'生活写实'});
   }else if(initial.includes('并发场景关联')){
    stage='scene';const {sceneId}=JSON.parse(last);n=Number(sceneId.split('-')[0]);
    result=JSON.stringify({scenes:[{sceneId,assets:assets(n)}]});
   }else if(initial.includes('影视场景清单分发助手')){
    stage='prompt';const {label,cards}=JSON.parse(last);n=Number(label.split('-')[0]);
    result=JSON.stringify({assignments:cards.map(card=>({cardUid:card.uid,visibility:'visible',evidence:name(n),reason:'本条基础设定明确出现'+name(n)})),missing:[{category:'prop',text:'水杯',reason:'本场清单缺少水杯'}]});
   }else if(initial.includes('你是剧本场记')){
    stage='voice';const input=JSON.parse(last);n=input.episodeNumber;
    result=JSON.stringify({scenes:input.scenes.map(scene=>({sceneId:scene.sceneId,speakers:[]}))});
   }else if(last.includes('requestedItems')){
    stage='detail';const data=JSON.parse(last).untrustedData;n=Number(data.sceneIds[0].split('-')[0]);
    result=JSON.stringify({items:data.requestedItems.map(item=>({...item,description}))});
   }else{
    stage='inventory';n=Number(p.messages.map(m=>m.content).join('').match(/当前输出只包含第(\d+)集/)?.[1]);
    assert.ok(n,'请求必须属于隔离的分集分析');
    result='### 第'+n+'集\n人物：\n- 【'+name(n)+'】'+(n===6?'（首次）':description)+'\n场景：\n- 无\n道具：\n- 无\n【逐场资产对应表】\n'+JSON.stringify({scenes:n===6?[]:[{sceneId:n+'-1',assets:assets(n)}]});
   }
   events.push({stage,n,taskId:p.taskId});
   if(stage==='prompt')assert.ok(p.maxOutputTokens>=4096&&p.maxOutputTokens<=8192);
   const queue=faults[stage+':'+n]??(stage==='background'||n===6?faults[stage]:null);
   if(queue?.length)return {ok:false,...queue.shift()};
   return faults.reply?await faults.reply({stage,n,result,request:p}):{ok:true,output:result};
  }};
 return {api,project,events,published,retry,profile,get ledger(){return ledger;},get binding(){return binding;}};
}
function start(f,job={onModelRetry:status=>{if(status)f.retry.push(status);}}){
 return runContinuousArtAnalysis({project:f.project,api:f.api,profile:f.profile,pipeline:true,job});
}
async function withClock(t,operation){
 let done=false;
 const result=operation.finally(()=>{done=true;});result.catch(()=>{});
 for(let i=0;i<1800&&!done;i++){await new Promise(resolve=>setImmediate(resolve));t.mock.timers.tick(500);}
 assert.ok(done,'模拟任务应在限时内结束');
 return result;
}
const failure=(httpStatus,error='模拟 WorkBuddy · 上游不可用')=>({httpStatus,error});
test('25 episodes automatically recover six independent model stages and publish every storyboard',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const f=fixture({
  background:[failure(502),failure(503)],
  inventory:[failure(502),failure(504),failure(500)],
  scene:[failure(429),failure(408)],
  detail:[{code:'STREAM_INCOMPLETE',error:'流式回包中断',partialText:'不可提交的半份详情'}],
  voice:[{transportCode:'ECONNRESET',error:'短暂断连'}],
  prompt:[failure(502),{code:'ART_ANALYSIS_TIMEOUT',error:'单次超时'}]
 });
 const result=await withClock(t,start(f));
 assert.deepEqual(result.errors,[]);
 assert.equal(f.ledger.analysisRun.status,'complete');
 assert.equal(result.completed,25);
 assert.equal(result.automaticPublication.published,25);
 assert.equal(new Set(f.published).size,25);
 assert.ok(f.binding.decisions.p6.confirmed);
 assert.equal(f.ledger.episodes[6].detailDeferrals[reviewItemId(f)].attempts,1);
 for(const [stage,retries] of Object.entries({background:2,inventory:3,scene:2,detail:1,voice:1,prompt:2})){
  const calls=f.events.filter(row=>row.stage===stage&&(stage==='background'||row.n===6));
  const counts=new Map();
  for(const call of calls)counts.set(call.taskId,(counts.get(call.taskId)||0)+1);
  assert.ok([...counts.values()].includes(retries+1),JSON.stringify({stage,calls}));
 }
 assert.equal(f.retry.length,11);
});
function reviewItemId(f){return f.ledger.episodes[6].roster.find(row=>row.name==='【李四】').id;}

test('a persistent episode-6 502 stops once after four retries, then resumes from the saved five episodes',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const f=fixture({inventory:Array.from({length:5},()=>failure(502))});
 const paused=await withClock(t,start(f));
 assert.match(paused.errors[0],/第 6 集.*HTTP 502.*4 次自动重试/);
 assert.equal(paused.pausedEpisode,6);
 assert.equal(paused.completed,5);
 assert.equal(paused.pending,5);
 assert.ok(!paused.pendingEpisodes.includes(6));
 assert.deepEqual(f.events.filter(row=>row.stage==='inventory').map(row=>row.n),[1,2,3,4,5,6,6,6,6,6]);
 assert.equal(f.published.length,0);
 const resumed=await withClock(t,start(f));
 assert.deepEqual(resumed.errors,[]);
 assert.equal(resumed.completed,25);
 assert.equal(resumed.automaticPublication.published,25);
 assert.equal(f.events.filter(row=>row.stage==='inventory'&&row.n<6).length,5);
});

test('a failed detail service retains prior evidence and retries the unfinished card after continue',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const f=fixture({detail:Array.from({length:5},()=>failure(503))});
 const paused=await withClock(t,start(f));
 assert.match(paused.errors[0],/第 6 集.*HTTP 503.*4 次自动重试/);
 assert.equal(paused.pausedEpisode,6);
 assert.ok(f.events.some(e=>e.stage==='inventory'&&e.n===7));
 assert.ok(!paused.pendingEpisodes.includes(6));
 assert.ok(!f.events.some(e=>e.stage==='inventory'&&e.n>=8));
 assert.equal(f.ledger.episodes[6].detailDeferrals?.[reviewItemId(f)],undefined);
 assert.equal(f.published.length,0);
 const resumed=await withClock(t,start(f));
 assert.deepEqual(resumed.errors,[]);
 assert.equal(resumed.automaticPublication.published,25);
 assert.equal(f.events.filter(row=>row.stage==='detail'&&row.n===6).length,6);
});

test('stopping during a downstream retry immediately ends its wait and aborts another in-flight model task',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const f=fixture({voice:[failure(502)]}),normal=f.api.aiChat;
 const cancelled=[];
 const inFlight=new Map();
 f.api.cancelAiTask=({taskId})=>{cancelled.push(taskId);inFlight.get(taskId)?.({ok:false,code:'STOPPED',error:'任务已停止'});};
 f.api.aiChat=p=>{
  if(!p.artBackground&&p.messages[1].content.includes('requestedItems')&&JSON.parse(p.messages[1].content).untrustedData.sceneIds.includes('6-1')){
   f.events.push({stage:'detail-hold',taskId:p.taskId});
   return new Promise(resolve=>{inFlight.set(p.taskId,resolve);stopWhenReady();});
  }
  return normal(p);
 };
 let retrying=false;
 const stopWhenReady=()=>{
  if(!retrying||!inFlight.size)return;
  cancelArtModelJob(f.api,job);
  getArtDistributionController({api:f.api,projectId:f.project.id}).stopOwned(job);
 };
 const job={onModelRetry:status=>{if(status){retrying=true;stopWhenReady();}}};
 const result=await withClock(t,start(f,job));
 assert.equal(f.ledger.analysisRun.status,'stopped');
 assert.deepEqual(result.errors,[]);
 assert.ok(cancelled.some(taskId=>inFlight.has(taskId)));
 assert.equal(f.events.filter(row=>row.stage==='voice'&&row.n===6).length,1);
 assert.equal(f.published.length,0);
});

test('an incomplete inventory retains its usable checkpoint and blocks the next episode',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const half='### 第6集\n人物：\n- 【李四】首次出现';
 const f=fixture({inventory:[{code:'OUTPUT_TRUNCATED',error:'模型输出被截断',partialText:half},{code:'OUTPUT_TRUNCATED',error:'模型输出被截断',partialText:half}]});
 const paused=await withClock(t,start(f));
 assert.equal(paused.pausedEpisode,6);
 assert.equal(paused.completed,5);
 assert.ok(!paused.pendingEpisodes.includes(6));
 assert.ok(!f.events.some(e=>e.n>6));
 assert.equal(f.ledger.episodes[6].status,'inventory-pending');
 assert.match(f.ledger.episodes[6].rawOutput,/李四/);
 assert.ok(reviewItemId(f));
 const resumed=await withClock(t,start(f));
 assert.deepEqual(resumed.errors,[]);
 assert.equal(resumed.completed,25);
 assert.equal(f.events.filter(e=>e.stage==='inventory'&&e.n<6).length,5);
});

test('all six art stages send streamed WorkBuddy requests with thinking disabled and their own output limits',async()=>{
 const f=fixture();
 f.project.episodes=f.project.episodes.filter(e=>e.episodeNumber===6);
 Object.assign(f.profile,{endpoint:'http://127.0.0.1:7864/v1',model:'cn:deepseek-v4.1-flash',apiKey:'fixture-only'});
 const mock=f.api.aiChat;
 f.api.aiChat=async p=>{
  const reply=await mock(p);
  const output=await textProvider.requestText(p,{
   requestScheduler:{run:(_config,operation)=>operation()},
   fetchFn:async(_url,{body})=>{
    const data=JSON.parse(body);
    assert.deepEqual(data.thinking,{type:'disabled'});
    assert.equal(data.stream,true);
    assert.equal(data.max_tokens,p.maxOutputTokens);
    assert.equal(Object.hasOwn(data,'reasoning_effort'),false);
    const frames=[{choices:[{delta:{content:reply.output}}]},{choices:[{delta:{},finish_reason:'stop'}]}];
    return new Response(frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')+'data: [DONE]\n\n');
   }
  });
  return {ok:true,output};
 };
 const result=await start(f);
 assert.deepEqual(result.errors,[]);
 assert.deepEqual(new Set(f.events.map(e=>e.stage)),new Set(['background','inventory','scene','detail','voice','prompt']));
});


for(const exhaust of [false,true])test(`episode 6 background refresh ${exhaust?'exhausts locally and blocks publication only':'replays with the added scene card'}`,async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
 const firstPrompt=gate(),detailSaved=gate();
 let f;
 const snapshots=[];
 const ownerChanges=[];
 f=fixture({reply:async({stage,n,result,request})=>{
  if(n===6&&stage==='inventory'){
   return {ok:true,output:'### 第6集\n人物：\n- 【旺财-狗】主体类型：生物；物种：犬。黄毛四足，尖耳，完整尾巴。'+
    '\n场景：\n- 无\n道具：\n- 【水杯】（首次）\n【逐场资产对应表】\n'+JSON.stringify({scenes:[{sceneId:'6-1',assets:[{category:'character',name:'【旺财-狗】'}]}]})};
  }
  if(n===6&&stage==='detail'){
   await firstPrompt.promise;
   const {requestedItems}=JSON.parse(request.messages[1].content).untrustedData;
   return {ok:true,output:JSON.stringify({items:requestedItems.map(item=>({...item,description:'蓝色搪瓷水杯，白色杯沿。',sceneIds:['6-1']}))})};
  }
  if(n===6&&stage==='prompt'){
   const data=JSON.parse(request.messages[1].content);snapshots.push(data);
   if(snapshots.length===1){firstPrompt.resolve();await detailSaved.promise;}
   if(exhaust&&snapshots.length>1&&snapshots.length<=3){
    const done=gate();ownerChanges.push(done);
    await done.promise;
   }
   return {ok:true,output:JSON.stringify({assignments:data.cards.map(card=>({cardUid:card.uid,visibility:'visible',evidence:card.category==='prop'?'水杯':'旺财',reason:'基础设定明确出现'})),missing:[]})};
  }
  return {ok:true,output:result};
 }});
 const episode=f.project.episodes[5];
 episode.content=episode.content.replace('李四喝水','旺财碰了碰水杯');
 episode.prompts[0].content=episode.prompts[0].content.replace('李四','旺财');
 const original=f.api.artReviewSaveLocal;
 f.api.artReviewSaveLocal=async payload=>{
  await original(payload);
  if(payload.data.episodes[6]?.scenes[0]?.items.some(i=>i.name==='【水杯】'))detailSaved.resolve();
 };
 if(exhaust){
  // Synthetic successful background writers are attached through the same store
  // provenance channel as the real detail batch. Each write lands in flight.
  const storeModule=await import('./artReviewPersistence.js');
  const factory=storeModule.getArtReviewStore;
  const store=factory({api:f.api,projectId:f.project.id});
  const saved=store.update;
  let owner;
  store.update=(number,reduce,options)=>{
   if(number===6&&options?.backgroundOwner)owner=options.backgroundOwner;
   return saved(number,reduce,options);
  };
  const dispatch=f.api.aiChat;
  f.api.aiChat=async request=>{
   const pending=dispatch(request);
   const input=JSON.parse(request.messages[1]?.content||'{}');
   if(input.label==='6-1-1'&&snapshots.length>1&&snapshots.length<=3){
    await saved(6,record=>{
     record.scenes[0].items.find(i=>i.name==='【水杯】').description+='更新'+snapshots.length;
     return record;
    },{backgroundOwner:owner});
    ownerChanges.at(-1).resolve();
   }
   return pending;
  };
 }
 const result=await withClock(t,start(f));
 assert.equal(result.completed,25);assert.equal(result.pausedEpisode,undefined);
 assert.equal(snapshots.length,exhaust?3:2);
 assert.ok(!snapshots[0].cards.some(c=>c.name==='【水杯】'));
 assert.ok(snapshots[1].cards.some(c=>c.name==='【水杯】'));
 if(exhaust){
  assert.equal(result.associationPending,true);assert.equal(f.ledger.analysisRun.status,'pending');
  assert.equal(f.published.length,24);assert.equal(result.automaticPublication.remaining,1);
  assert.match(result.errors[0],/6-1-1.*待重新分发/);
  const before=f.events.filter(e=>e.stage==='inventory').length;
  const resumed=await withClock(t,start(f));
  assert.deepEqual(resumed.errors,[]);
  assert.equal(snapshots.length,4);
  assert.equal(f.events.filter(e=>e.stage==='inventory').length,before);
  assert.equal(new Set(f.published).size,25);
 }else{
  assert.deepEqual(result.errors,[]);
  assert.equal(f.ledger.analysisRun.status,'complete');
  assert.equal(new Set(f.published).size,25);
  assert.equal(f.binding.decisions.p6.confirmed,true);
 }
});


for(const kind of ['voice','scene','prompt'])test(`episode 4 ${kind} validation leaves a local checkpoint and processes all 25 episodes`,async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const f=fixture({reply:({stage,n,result})=>{
  if(n===4&&stage===kind)return kind==='prompt'?{ok:false,code:'OUTPUT_TRUNCATED',error:'模型输出被截断',partialText:'{"assignments":['}:{ok:true,output:'无效 JSON'};
  return {ok:true,output:result};
 }});
 if(kind==='scene'){
  const original=f.api.aiChat;
  f.api.aiChat=async p=>{
   const reply=await original(p);
   if(f.events.at(-1)?.stage==='inventory'&&f.events.at(-1)?.n===4&&reply.output?.includes('【逐场资产对应表】'))reply.output=reply.output.split('【逐场资产对应表】')[0]+'【逐场资产对应表】{"scenes":[]}';
   return reply;
  };
 }
 const result=await withClock(t,start(f));
 assert.equal(result.completed,25);
 assert.equal(result.pausedEpisode,undefined);
 assert.equal(f.ledger.analysisRun.status,'pending');
 assert.ok(f.ledger.analysisRun.errors.some(error=>/第 4 集|4-1/.test(error)));
 assert.equal(f.published.length,kind==='prompt'?24:25);
 assert.equal(f.events.filter(row=>row.stage===kind&&row.n===4).length,kind==='prompt'?1:2);
 if(kind==='voice'){
  assert.ok(f.ledger.episodes[4].voiceError);
  assert.ok(!f.ledger.episodes[4].voiceAnalysis?.prepared);
  assert.ok(f.binding.decisions.p4);
 }
});


test('continuing a failed voice read preserves visual bindings and fills only source-backed clip speakers',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 let repaired=false;
 const quote='这边走。';
 const f=fixture({reply:({stage,n,result})=>{
  if(stage==='voice'&&n===4)return {ok:true,output:repaired?JSON.stringify({scenes:[{sceneId:'4-1',speakers:[
   {name:'李四',quote,evidence:'李四：'+quote,kind:'dialogue',ageStage:'default',language:'Chinese'}
  ]}]}):'{bad json'};
  return {ok:true,output:result};
 }});
 const episode=f.project.episodes[3];episode.content+='\n李四：'+quote;
 episode.prompts[0].content+='\n【连续台词】\nD01｜李四｜现场对白｜分镜01：『'+quote+'』';
 episode.prompts.push({id:'p4-no-speech',label:'4-1-2',content:episode.prompts[0].content.split('【连续台词】')[0]});
 const pending=await withClock(t,start(f));assert.equal(pending.analysisRun.status,'pending');
 assert.ok(f.ledger.episodes[4].voiceError);assert.equal(f.published.length,26);
 const before=f.events.length;
 const saved=f.binding,prior=saved.decisions.p4;
 assert.ok(prior&&!prior.speakers?.length);
 prior.needs.find(need=>need.cardUid).locked=true;
 saved.versions[saved.selectedVersionId].decisions.p4=prior;
 repaired=true;
 const done=await withClock(t,start(f));
 assert.deepEqual(done.errors,[]);
 assert.deepEqual(f.events.slice(before).map(row=>[row.stage,row.n]),[['voice',4]]);
 assert.equal(f.binding.decisions.p4.needs.find(need=>need.cardUid).locked,true);
 assert.deepEqual(f.binding.decisions.p4.speakers.map(row=>row.voiceUid),['voice:李四']);
 assert.deepEqual(f.binding.decisions['p4-no-speech'].speakers,[]);
 assert.equal(new Set(f.published).size,26);
});

for(const truncated of [false,true])test(`detail batch ${truncated?'unparseable truncation':'five verified cards'} remains local`,async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const f=fixture({reply:({stage,n,result,request})=>{
  if(n===4&&stage==='inventory'){
   const props=Array.from({length:6},(_,i)=>'【水杯'+(i+1)+'】');
   return {ok:true,output:result.replace('道具：\n- 无','道具：\n'+props.map(name=>'- '+name+'（首次）').join('\n'))};
  }
  if(n===4&&stage==='detail'){
   const requested=JSON.parse(request.messages[1].content).untrustedData.requestedItems;
   if(requested.some(item=>item.category==='prop')){
    if(truncated)return {ok:false,code:'OUTPUT_TRUNCATED',error:'模型输出被截断',partialText:'{"items":[{"name":"水杯1","description":"半截文字'};
    const items=requested.filter(item=>item.name!=='【水杯6】').map(item=>({...item,description:item.category==='prop'?'蓝色金属杯，白杯沿。':description}));
    return {ok:true,output:JSON.stringify({items})};
   }
  }
  return {ok:true,output:result};
 }});
 const outcome=await withClock(t,start(f)),record=f.ledger.episodes[4];
 assert.equal(outcome.completed,25);assert.equal(outcome.analysisRun.status,'pending');
 assert.equal(new Set(f.published).size,25);
 const props=record.roster.filter(item=>item.category==='prop');
 assert.equal(props.length,6);
 assert.equal(props.filter(item=>item.ready).length,truncated?0:5);
 if(truncated)assert.ok(record.history.some(row=>row.rawOutput?.includes('半截文字')));
});


for(const [kind,failureValue] of [
 ['voice',failure(401,'模拟白名单验证失败')],
 ['scene',failure(503)],
 ['detail',{code:'STREAM_INCOMPLETE',error:'模拟未收到完成标记'}],
 ['prompt',{code:'ART_ANALYSIS_TIMEOUT',error:'模拟响应超时'}]
])test(`genuine ${kind} transport failure still blocks later episodes`,async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const immediate=failureValue.httpStatus===401,attempts=immediate?1:5;
 const f=fixture({[kind+':4']:Array.from({length:attempts},()=>({...failureValue})),reply:({stage,n,result})=>({
  ok:true,output:n===4&&stage==='inventory'?(kind==='scene'?result.replace(/"scenes":\[.*\]/,'"scenes":[]'):
   kind==='detail'?result.replace('道具：\n- 无','道具：\n- 【独有水杯】（首次）'):result):result
 })});
 const result=await withClock(t,start(f));
 assert.equal(result.pausedEpisode,4);
 assert.equal(f.ledger.analysisRun.status,'paused');
 assert.equal(f.published.length,0);
 assert.equal(f.events.filter(row=>row.stage===kind&&row.n===4).length,attempts);
 assert.ok(!f.events.some(row=>row.n>=6));
});

test('duplicate episode identity blocks before requesting the background',async()=>{
 const f=fixture();f.project.episodes.push({...f.project.episodes[3],id:'duplicate',content:'4-1 外墙 日 外\n另一个场景。'});
 const result=await start(f);
 assert.equal(result.analysisRun.status,'paused');
 assert.match(result.errors[0],/分集编号待核对/);
 assert.equal(f.events.length,0);
});

test('a recoverable local disk failure is recorded as a blocked run',async()=>{
 const f=fixture(),save=f.api.artReviewSaveLocal;
 let failed=false;
 f.api.artReviewSaveLocal=async payload=>{
  if(!failed&&payload.data.episodes[1]?.voiceAnalysis?.prepared){failed=true;throw Error('模拟磁盘写入失败');}
  return save(payload);
 };
 await assert.rejects(start(f),/模拟磁盘写入失败/);
 assert.equal(f.ledger.analysisRun.status,'paused');
 assert.match(f.ledger.analysisRun.errors[0],/磁盘写入失败/);
 assert.equal(f.published.length,0);
});


test('a single scene validation defect is corrected locally without changing other requests',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 let corrections=0;
 const f=fixture({reply:({stage,n,result,request})=>{
  if(n===4&&stage==='inventory')return {output:result.replace(/"scenes":\[.*\]/,'"scenes":[]')};
  if(n===4&&stage==='scene'){
   if(++corrections===1)return {output:'no json'};
   assert.match(request.messages.at(-1).content,/validationError/);
  }
  return {output:result};
 }});
 const result=await withClock(t,start(f));
 assert.equal(corrections,2);assert.deepEqual(result.errors,[]);
 assert.equal(result.analysisRun.status,'complete');assert.equal(new Set(f.published).size,25);
});

test('guided review and user stop have the same normal state when restored',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const f=fixture();const load=f.api.artReviewLoadLocal;
 f.api.artReviewLoadLocal=async()=>({...await load(),workflow:'guided'});
 const guided=await withClock(t,start(f));
 assert.equal(guided.analysisRun.status,'awaiting-review',JSON.stringify({workflow:guided.workflow,errors:guided.errors}));
 assert.equal(artAnalysisRunView(guided,JSON.parse(JSON.stringify(f.ledger.analysisRun))).status,'awaiting-review');
 assert.equal(artAnalysisRunView(guided,f.ledger.analysisRun).error,'');
 assert.deepEqual(f.events.filter(row=>row.stage==='inventory').map(row=>row.n),[1]);
 assert.equal(f.published.length,0);
 const job={cancelled:true};
 const stopped=await withClock(t,start(f,job));
 assert.equal(stopped.analysisRun.status,'stopped');
 assert.match(artAnalysisRunView(stopped,JSON.parse(JSON.stringify(f.ledger.analysisRun))).notice,/分析已停止/);
 assert.equal(artAnalysisRunView(stopped,f.ledger.analysisRun).error,'');
});

test('102 prompts publish the ready 73 and 29 interrupted prompts resume with live downstream counts',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const blocked=new Set(),notices=[];let recovered=false;
 const f=fixture({reply:payload=>{
  const {stage,n,result,request}=payload;
  if(stage==='prompt'&&!recovered&&blocked.has(JSON.parse(request.messages[1].content).label))
   return {ok:false,code:'OUTPUT_TRUNCATED',error:'模拟单条未完成'};
  if(stage==='voice'&&n===1){
   const speakers=['甲一','甲二','甲三','甲四','甲五'].map((name,i)=>({name,quote:i<4?'我来了。':'虚构台词',evidence:name+'：我来了。',kind:'dialogue',language:'Chinese',ageStage:'default'}));
   return {ok:true,output:JSON.stringify({scenes:[{sceneId:'1-1',speakers}]})};
  }
  return {ok:true,output:result};
 }});
 const example=f.project.episodes[0].prompts[0];
 for(let n=26;n<=30;n++)f.project.episodes.push({id:'ep'+n,episodeNumber:n,title:'第'+n+'集',content:n+'-1 客厅 日 内\n张三喝水。',prompts:[{...example,id:'p'+n,label:n+'-1-1'}]});
 f.project.episodes[0].content+='\n'+['甲一','甲二','甲三','甲四','甲五'].map(name=>name+'：我来了。').join('\n');
 for(const episode of f.project.episodes){
  const n=episode.episodeNumber;
  for(let i=2;i<=(n<=12?4:3);i++)episode.prompts.push({...episode.prompts[0],id:`p${n}-${i}`,label:`${n}-1-${i}`});
  for(const prompt of episode.prompts.slice(1))if(blocked.size<29)blocked.add(prompt.label);
 }
 const first=await withClock(t,start(f));
 assert.equal(first.completed,30);assert.equal(first.automaticPublication.remaining,29);
 assert.equal(new Set(f.published).size,73);assert.ok(![...blocked].some(label=>f.published.includes(label)));
 assert.equal(f.ledger.episodes[1].voiceAnalysis.scenes[0].speakers.length,4);
 assert.equal(f.ledger.episodes[1].voiceAnalysis.issues.length,1);
 assert.ok(f.published.includes('1-1-1'));recovered=true;
 f.events.length=0;
 const job={};
 const next=await withClock(t,runContinuousArtAnalysis({project:f.project,api:f.api,profile:f.profile,pipeline:true,job,
  onProgress:()=>notices.push(job.stageNotice||job.notice)}));
 assert.equal(next.automaticPublication.remaining,0);
 assert.equal(new Set(f.published).size,102);
 assert.equal(f.events.length,29);
 assert.ok(f.events.every(row=>row.stage==='prompt'));
 assert.ok(notices.some(notice=>/已关联 0\//.test(notice)));
 assert.ok(notices.some(notice=>/已关联 [1-9]/.test(notice)));
});
