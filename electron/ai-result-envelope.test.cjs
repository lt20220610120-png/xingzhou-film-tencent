const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {assertTextProviderAvailable}=require('./text-provider.cjs');

// Evaluate the actual IPC handler, not a separately mocked serializer. The
// request remains local and never loads Electron or forwards to a provider.
function ipcBridge(requestText){
 const handlers=new Map();
 const main=fs.readFileSync(path.join(__dirname,'main.cjs'),'utf8');
 const source=main.slice(main.indexOf('const activeAiRequests='),main.indexOf('const analysisStore='));
 vm.runInNewContext(source,{requestText,assertTextProviderAvailable,chatgptRun:async()=>{throw new Error('browser must not start in serializer tests');},geminiRun:async()=>{throw new Error('browser must not start in serializer tests');},AbortController,setTimeout,clearTimeout,ipcMain:{handle:(channel,handler)=>handlers.set(channel,handler)}});
 return payload=>handlers.get('ai-chat')(null,payload);
}

test('desktop rejects a retired provider before making any text request',async()=>{
 let invoked=false;
 const bridge=ipcBridge(async()=>{invoked=true;});
 const result=await bridge({provider:'doubaoWork',resultEnvelope:true,builtinSkillId:'old-task'});
 assert.equal(result.code,'TEXT_PROVIDER_RETIRED');
 assert.equal(invoked,false);
});

test('desktop result envelopes retain classified errors and paid partial text without copying internal details',async()=>{
 const bridge=ipcBridge(async()=>{throw Object.assign(new Error('号池限流，已保留进度'),{code:'RATE_LIMITED',partialText:'部分正文',apiKey:'private-must-not-cross-ipc'});});
 const result=structuredClone(await bridge({resultEnvelope:true,taskId:'fixture'}));
 assert.deepEqual(result,{ok:false,code:'RATE_LIMITED',error:'号池限流，已保留进度',partialText:'部分正文'});
 const {executeSkillWithAi}=await import('../core/skillExecution.js');
 await assert.rejects(executeSkillWithAi({api:{aiChat:bridge},state:{skills:[{id:'s',content:'完整Skill'}],apiProfiles:[{id:'p',model:'mock'}]},skillId:'s',input:'完整场景',requestOptions:{resultEnvelope:true}}),error=>error.code==='RATE_LIMITED'&&error.partialText==='部分正文');
});

test('desktop abort envelope has a stopped classification while success still returns its body',async()=>{
 const stopped=await ipcBridge(async()=>{throw Object.assign(new Error('aborted'),{name:'AbortError'});})({resultEnvelope:true});
 assert.equal(stopped.code,'STOPPED');assert.equal(stopped.error,'任务已停止');
 assert.equal((await ipcBridge(async()=> '完整正文')({resultEnvelope:true})).output,'完整正文');
});

test('HTTP failures carry a safe status across IPC for duration diagnostics',async()=>{
 const respond=status=>ipcBridge(async()=>{throw Object.assign(new Error('接口失败'),{httpStatus:status,providerType:'private'});})({resultEnvelope:true});
 const valid=await respond(429);
 assert.equal(valid.httpStatus,429);
 assert.equal('providerType' in valid,false);
 for(const invalid of ['429',399,600])assert.equal('httpStatus' in await respond(invalid),false);
});

test('stream diagnostics cross IPC only through an explicit metadata whitelist',async()=>{
 const bridge=ipcBridge(async()=>{throw Object.assign(new Error('流中断'),{code:'STREAM_INCOMPLETE',partialText:'已付费部分',providerDiagnostic:{frameCount:3,receivedBytes:80,outputCharacters:6,hasDoneMarker:false,streamEOF:true,completionMarker:'',finishReason:'aborted',headers:{Authorization:'private'},prompt:'private',endpoint:'https://private',apiKey:'private',extra:'private'}});});
 const result=structuredClone(await bridge({resultEnvelope:true}));
 assert.deepEqual(result.providerDiagnostic,{frameCount:3,receivedBytes:80,outputCharacters:6,hasDoneMarker:false,streamEOF:true,completionMarker:'',finishReason:'aborted'});
 assert.equal(result.code,'STREAM_INCOMPLETE');assert.equal(result.partialText,'已付费部分');
 const invalid=await ipcBridge(async()=>{throw Object.assign(new Error('invalid'),{providerDiagnostic:{frameCount:-1,receivedBytes:NaN,outputCharacters:1.5,hasDoneMarker:'false',finishReason:'private response text with spaces'}});})({resultEnvelope:true});
 assert.equal('providerDiagnostic' in invalid,false);
});

test('stream diagnostic terminal marker and absent finish reason retain their exact meaning',async()=>{
 const bridge=ipcBridge(async()=>{throw Object.assign(new Error('interrupted after marker'),{providerDiagnostic:{hasDoneMarker:true,completionMarker:'[DONE]',finishReason:null,streamEOF:false}});});
 const result=structuredClone(await bridge({resultEnvelope:true}));
 assert.deepEqual(result.providerDiagnostic,{hasDoneMarker:true,completionMarker:'[DONE]',finishReason:null,streamEOF:false});
});

test('desktop IPC through Skill execution pauses a throttled real batch and leaves its next scene pending',async()=>{
 const {executeSkillWithAi}=await import('../core/skillExecution.js');
 const {createQuickGenerationController}=await import('../core/directorQuickGeneration.js');
 const {createDirectorBatchController,createDirectorBatchPlan}=await import('../core/directorBatchGeneration.js');
 const {directorSceneInput}=await import('../core/directorQuickStore.js');
 const skill={id:'s',content:'生成编号提示词'},profile={id:'p',model:'mock'};
 const episode={id:'e',title:'第1集',content:'1-1 景：屋内 日 内\n甲：好。\n1-2 景：门外 日 外\n乙：走吧。'};
 const project={id:'project',style:'真人电影级',aspectRatio:'9:16',episodes:[episode]};
 const records=new Map(),started=[];
 const checkpoints={save:async({run})=>records.set(run.id,structuredClone(run)),load:async({runId})=>structuredClone(records.get(runId)),list:async()=>[...records.values()]};
 const getContext=target=>({accountId:'account',project,episode,skill,profile,inputText:directorSceneInput(project,episode,target.sceneLabel),permissions:{canGenerate:true}});
 const bridge=ipcBridge(async payload=>{
   if(payload.messages[0].content==='请读取Skill文档，严格按照Skill文档输出'){
     started.push(payload.messages.at(-1).content);
     throw Object.assign(new Error('号池限流'),{code:'RATE_LIMITED'});
   }
   return JSON.stringify({segments:[{end:{unitId:'u1'},timing:{speechSeconds:1,actionSeconds:0,overlapSeconds:0,transitionSeconds:0},startState:'起点',endState:'终点',boundary:'scene-end',visualNotes:[]}]});
 });
 const scene=createQuickGenerationController({getContext,checkpoints,groundedTiming:true,
   executeText:async payload=>{const result=await bridge({...payload,resultEnvelope:true});if(!result.ok)throw Object.assign(new Error(result.error),{code:result.code});return result.output;},
   executeSkill:payload=>executeSkillWithAi({api:{aiChat:bridge},state:{skills:[skill],apiProfiles:[profile]},skillId:'s',input:payload.input,requestOptions:{resultEnvelope:true}}),
   commitRun:async()=>({applied:true}),
 });
 const batch=createDirectorBatchController({sceneController:scene,getContext,checkpoints});
 const plan=await createDirectorBatchPlan({accountId:'account',project,skill,profile,maxDurationSeconds:30,concurrency:1});
 const paused=await batch.start(plan);
 assert.equal(paused.phase,'paused');assert.equal(started.length,1);
 assert.equal(paused.targets[1].status,'pending');
 assert.equal(paused.errors[0].code,'RATE_LIMITED');
});

test('art IPC keeps a safe retry delay and socket code for the renderer',async()=>{
 const bridge=ipcBridge(async()=>{throw Object.assign(Error('connection did not complete'),{httpStatus:429,retryAfterMs:17000,cause:{code:'ECONNRESET',private:'mock-secret'}});});
 const reply=await bridge({artAnalysis:true,resultEnvelope:true});
 assert.equal(reply.retryAfterMs,17000);
 assert.equal(reply.transportCode,'ECONNRESET');
 assert.equal('cause' in reply,false);
 assert.equal((await bridge({resultEnvelope:true})).retryAfterMs,undefined);
});
