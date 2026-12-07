import test from 'node:test';import assert from 'node:assert/strict';import * as mod from './storyboardBatch.js';
import {createRequire} from 'node:module';
import {validateStoryboardSubmission} from './storyboardPublication.js';
import {alignStoryboardDuration,storyboardDurationSelection} from './storyboardTiming.js';
const require=createRequire(import.meta.url);
const genericVideoProvider=require('../electron/video-provider.cjs');
const {prepareGenerationSubmission}=require('../electron/generation-submission-preflight.cjs');
const project={id:'p',episodes:[{id:'e1',episodeNumber:1,storyboardPrompts:[{id:'a',label:'1-1-1',content:'原词A',storyboardPublicationId:'pub',generationConfig:{references:[{id:'voice:a',kind:'audio',filePath:'D:/a.wav'}]}},{id:'b',label:'1-2-1',content:'原词B'}]},{id:'e2',episodeNumber:2,storyboardPrompts:[{id:'c',label:'2-1-1',content:'原词C'}]}]};
test('batch scope selects real published rows across episodes and keeps dirty prompt/references with top settings',()=>{const common={project,accountId:'owner',settings:{profileId:'v',duration:30},assets:[],media:[],readDraft:key=>key.includes(':a:pub')?{dirty:true,value:{prompt:'手改原词',references:[{id:'manual',kind:'audio',url:'https://fixture/voice.wav'}]}}:null};let rows=mod.storyboardBatchItems({...common,scope:'scene',episodeId:'e1',sceneId:'1-1'});assert.deepEqual(rows.map(r=>r.shotId),['a']);assert.equal(rows[0].value.prompt,'手改原词');assert.equal(rows[0].value.duration,30);assert.equal(rows[0].value.references[0].id,'manual');assert.deepEqual(mod.storyboardBatchItems({...common,scope:'episode',episodeId:'e1'}).map(r=>r.shotId),['a','b']);assert.deepEqual(mod.storyboardBatchItems({...common,scope:'project'}).map(r=>r.shotId),['a','b','c']);});
test('batch input resolves selected profile capabilities and preserves original prompt plus media aliases',async()=>{const state={activeVideoApiId:'v',mediaProfiles:[{id:'v',kind:'video',endpoint:'https://fixture/v1',apiKey:'fixture-only',model:'movie',videoProtocol:'videos-json',capabilities:{ratios:['16:9'],durations:[5,30],resolutions:['720p'],maxAudios:1}}]};const input=await mod.storyboardGenerationInput({state,value:{profileId:'v',model:'movie',prompt:'测试参考@audio1',duration:30,references:[{id:'a',kind:'audio',url:'https://fixture/a.wav'}]}});assert.equal(input.duration,30);assert.equal(input.originalPrompt,'测试参考@audio1');assert.equal(input.references[0].id,'a');assert.equal(input.profileId,'v');assert.equal(input.ratio,'16:9');assert.equal(input.resolution,'720p');});

test('recommended mode retains each shot duration instead of top uniform duration',()=>{
 const p=structuredClone(project);p.episodes[0].storyboardDefaultSettings={global:{revision:'timing',durationMode:'recommended',settings:{profileId:'v',model:'movie',duration:30},recommendedDurations:{a:12,b:17},recommendedDurationSecondsByShot:{a:12,b:17}}};
 const rows=mod.storyboardBatchItems({project:p,scope:'episode',episodeId:'e1',settings:{duration:30},accountId:'owner'});
 assert.deepEqual(rows.map(r=>r.value.duration),[12,17]);assert.ok(rows.every(r=>r.value.durationMode==='recommended'));
});

test('batch retains an explicitly applied fixed duration independently of the current toolbar seconds',()=>{
 const p=structuredClone(project);
 p.episodes[0].storyboardDefaultSettings={global:{revision:'fixed',durationMode:'uniform',settings:{profileId:'v',model:'movie',duration:20}}};
 const rows=mod.storyboardBatchItems({project:p,scope:'episode',episodeId:'e1',settings:{duration:30},accountId:'owner'});
 assert.ok(rows.every(({value})=>value.duration===20&&value.durationMode==='uniform'&&value.storyboardDefaultsRevision==='fixed'));
});
test('selective batches skip substantive drafts only, including a manually selected unchanged number',()=>{
 const p=structuredClone(project),shot=p.episodes[0].storyboardPrompts[0];
 const source='甲（参考@）推门，乙说进来。';
 const compiled=source.replace('参考@','参考@image1');
 const references=[{id:'visual',kind:'image',url:'https://fixture/reference.png'}];
 shot.content=source;
 shot.generationConfig={duration:23,durationMode:'recommended',references};
 const base={content:source,generationConfig:shot.generationConfig};
 const rows=value=>mod.storyboardBatchItems({project:p,scope:'episode',episodeId:'e1',skipUnavailable:true,readDraft:key=>key.includes(':a:pub')?{dirty:true,base,value}:null});
 const material={...shot.generationConfig,prompt:compiled,bindingSourcePrompt:source,bindingCompiledPrompt:compiled};
 assert.deepEqual(rows(material).map(row=>row.skipUnsavedDraft),[undefined,undefined]);
 assert.deepEqual(rows({...material,prompt:compiled.replace('进来','请你再进来')}).map(row=>row.skipUnsavedDraft),[true,undefined]);
 assert.deepEqual(rows({...material,durationMode:'uniform',durationManuallyAdjusted:true}).map(row=>row.skipUnsavedDraft),[true,undefined]);
});
test('recommended generation never rounds unsupported duration or fills missing recommendation',async()=>{
 const state={mediaProfiles:[{id:'v',kind:'video',endpoint:'https://fixture/v1',apiKey:'fixture',model:'movie',capabilities:{ratios:['16:9'],durations:[5,12,30],resolutions:['720p']}}]};
 const value={profileId:'v',model:'movie',prompt:'测试',references:[],durationMode:'recommended',recommendedDurationSeconds:17,duration:17};
 await assert.rejects(mod.storyboardGenerationInput({state,value}),/建议时长 17/);
 await assert.rejects(mod.storyboardGenerationInput({state,value:{...value,recommendedDurationSeconds:null}}),/缺少建议/);
 const input=await mod.storyboardGenerationInput({state,value:{...value,duration:12,recommendedDurationSeconds:12}});assert.equal(input.duration,12);
});

test('45-second recommendations use declared model durations in single, batch and main-process generation',async()=>{
 const scenarios=[
  {name:'discrete ceiling',recommended:18,capabilities:{durations:[20,30]},expected:20},
  {name:'no in-cap discrete choice',recommended:44,capabilities:{durations:[30,60]},expected:null},
  {name:'continuous interval above director cap',recommended:45,capabilities:{durationRange:{min:1,max:60}},expected:45},
  {name:'continuous interval below recommendation',recommended:45,capabilities:{durationRange:{min:1,max:30}},expected:null},
  {name:'resolution-specific discrete choices',recommended:45,capabilities:{durationRange:{min:1,max:60},durationByResolution:{'1080p':[15,30]}},expected:null},
  {name:'resolution-specific continuous ceiling',recommended:45,capabilities:{durationRange:{min:1,max:60},durationByResolution:{'1080p':{max:30}}},expected:null},
  {name:'intersection of global and selected resolution intervals',recommended:45,capabilities:{durationRange:{min:50,max:60},durationByResolution:{'1080p':{max:30}}},expected:null},
  {name:'discrete choices with a selected resolution ceiling',recommended:45,capabilities:{durations:[30,45,60],durationByResolution:{'1080p':{max:30}}},expected:null},
  {name:'happywan name alone',recommended:45,capabilities:{},expected:null},
 ];
 for(const {name,recommended,capabilities,expected} of scenarios){
  const value={profileId:'v',model:'happywan',prompt:'测试',references:[],durationMode:'recommended',durationAlignment:'ceil',duration:recommended,resolution:'1080p'};
  const state={mediaProfiles:[{id:'v',kind:'video',endpoint:'https://fixture.invalid/v1',apiKey:'fixture',model:'happywan',videoProtocol:'videos-json',capabilities:{...capabilities,resolutions:['1080p']}}]};
  const shot={id:'s',content:value.prompt,maxDurationSeconds:45,recommendedDurationSeconds:recommended,generationConfig:value};
  const {durationPolicy:policy,fallback}=await mod.storyboardGenerationModel({state,value});
  const single=storyboardDurationSelection({value,timing:shot,policy,fallback});
  assert.equal(alignStoryboardDuration(recommended,policy,45),expected,name);
  assert.equal(Boolean(single.issue),expected===null,name);
  const batch=()=>mod.storyboardGenerationInput({state,value,shot});
  const submittedSeconds=expected??recommended;
  const request={...value,kind:'video',endpoint:'https://fixture.invalid/v1',apiKey:'fixture',videoProtocol:'videos-json',modelCapabilities:capabilities,duration:submittedSeconds};
  const preflight=()=>genericVideoProvider.preflight(request);
  const rendererPreflight=()=>prepareGenerationSubmission(request,{renewImageReferences:async input=>input});
  const storyboardPreflight=()=>validateStoryboardSubmission({
   getProject:async()=>({id:'p',myRole:'producer',episodes:[{id:'e',storyboardPrompts:[shot]}]}),accountId:'u',
   value:{...value,projectId:'p',shotId:'s',originalPrompt:shot.content,duration:submittedSeconds},
   resolveDurationPolicy:async()=>policy,
  });
  if(expected!==null){
   assert.equal(single.duration,expected,name);
   const input=await batch();
   assert.equal(input.duration,expected,name);
   await preflight();
   await genericVideoProvider.preflight(input);
   await rendererPreflight();
   await storyboardPreflight();
  }else{
   await assert.rejects(batch(),/当前模型/,name);
   await assert.rejects(preflight(),/时长/,name);
   await assert.rejects(rendererPreflight(),{beforeSubmission:true},name);
   await assert.rejects(storyboardPreflight(),/当前模型/,name);
  }
 }
});

test('an old storyboard with a 45-second value cannot silently use a shorter fallback',async()=>{
 const value={profileId:'v',model:'short',prompt:'测试',references:[],duration:45,resolution:'1080p'};
 const state={mediaProfiles:[{id:'v',kind:'video',endpoint:'https://fixture.invalid/v1',apiKey:'fixture',model:'short',capabilities:{durations:[30],resolutions:['1080p']}}]};
 const shot={id:'s',content:value.prompt,generationConfig:value};
 await assert.rejects(mod.storyboardGenerationInput({state,value,shot}),/当前模型/);
 await assert.rejects(validateStoryboardSubmission({
  getProject:async()=>({id:'p',myRole:'producer',episodes:[{id:'e',storyboardPrompts:[shot]}]}),accountId:'u',
  value:{...value,projectId:'p',shotId:'s',originalPrompt:shot.content,modelCapabilities:{durationRange:{min:1,max:60}}},
  resolveDurationPolicy:async()=>({supportedDurations:[30]}),
 }),/当前模型/);
});

test('main preflight rechecks long video seconds against the selected catalog before preparing references',async()=>{
 const request={kind:'video',profileId:'p',model:'happywan',resolution:'1080p',duration:45,references:[],modelCapabilities:{durationRange:{min:1,max:60}}};
 let referencePreparation=0;
 const options={resolveDurationPolicy:async()=>({durationRange:{min:1,max:30}}),renewImageReferences:async input=>{referencePreparation++;return input;}};
 await assert.rejects(prepareGenerationSubmission(request,options),{beforeSubmission:true});
 assert.equal(referencePreparation,0);
 await prepareGenerationSubmission({...request,duration:undefined},options);
 assert.equal(referencePreparation,1);
});

test('an explicit fixed time on a 45-second tier storyboard stays within its tier',async()=>{
 const value={profileId:'v',model:'long',prompt:'测试',references:[],durationMode:'uniform',duration:60,resolution:'720p'};
 const policy={durationRange:{min:1,max:60}};
 const state={mediaProfiles:[{id:'v',kind:'video',endpoint:'https://fixture.invalid/v1',apiKey:'fixture',model:'long',capabilities:{...policy,resolutions:['720p']}}]};
 const shot={id:'s',content:value.prompt,maxDurationSeconds:45,recommendedDurationSeconds:45,generationConfig:value};
 assert.match(storyboardDurationSelection({value,timing:shot,policy}).issue,/45 秒档/);
 await assert.rejects(mod.storyboardGenerationInput({state,value,shot}),/45 秒档/);
 await assert.rejects(validateStoryboardSubmission({
  getProject:async()=>({id:'p',myRole:'producer',episodes:[{id:'e',storyboardPrompts:[shot]}]}),accountId:'u',
  value:{...value,projectId:'p',shotId:'s',originalPrompt:shot.content},resolveDurationPolicy:async()=>policy,
 }),/45 秒档/);
});
