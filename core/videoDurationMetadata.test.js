import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pendingDurationEstimate,savedDurationEstimate,validatedDurationEstimate,normalizeVideoDurationLimit,durationCapacity} from './videoDurationMetadata.js';
import {promptTimingMetadata,recommendedPromptDuration} from './promptDisplay.js';
import {storyboardDurationSelection} from './storyboardTiming.js';

test('archives and storyboard submissions retain v2 timing while new v3 estimates use the same validated record shape',()=>{
 const raw={status:'estimated',maxDurationSeconds:30,naturalSeconds:34,recommendedSeconds:30,needsResegment:false,
  capacityStatus:'略偏紧',breakdown:{speechSeconds:23,nonparallelActionSeconds:5.8,pauseBufferSeconds:4.6},reason:'声画并行并留换人气口。'};
 for(const version of ['2.0.0','3.0.0']){
  const estimate={...raw,version};
  const card={content:'旧版原稿',durationEstimate:estimate};
  assert.deepEqual(validatedDurationEstimate(estimate),estimate);
  assert.deepEqual(savedDurationEstimate(card),estimate);
  assert.equal(recommendedPromptDuration(card),30);
  assert.equal(promptTimingMetadata(card).durationEstimate.version,version);
  const result=storyboardDurationSelection({value:{durationMode:'recommended'},timing:card,policy:{supportedDurations:[5,15,30]}});
  assert.equal(result.duration,30);assert.equal(result.issue,'');
  assert.equal(validatedDurationEstimate({...estimate,naturalSeconds:35}),null);
 }
 assert.equal(validatedDurationEstimate({...raw,version:'4.0.0'}),null);
 assert.equal(pendingDurationEstimate(15,'TIMEOUT','估时超时。').version,'3.0.0');
 assert.equal(savedDurationEstimate({durationEstimate:{version:'2.0.0',status:'pending',maxDurationSeconds:15,error:{code:'TIMEOUT',message:'旧版估时超时。'}}}).version,'2.0.0');
});

test('desktop and cloud capacity rules recognize the same three exact limits and preserve previous defaults',()=>{
 const cloud=createRequire(import.meta.url)('../cloud-backend/src/prompt-duration.cjs');
 assert.deepEqual([0,20,30,35,'',undefined,36,44,45,46,50].map(normalizeVideoDurationLimit),
  [30,30,30,30,30,30,30,30,45,30,30]);
 for(const [limit,edges] of [[15,[15,16,18,19]],[30,[30,31,35,36]],[45,[45,46,50,51]]])for(const naturalSeconds of edges){
  const estimate={version:'3.0.0',status:'estimated',maxDurationSeconds:limit,naturalSeconds,
   ...durationCapacity(naturalSeconds,limit),breakdown:{speechSeconds:naturalSeconds-1,nonparallelActionSeconds:0,pauseBufferSeconds:1},
   reason:'需重新划分片段并重新生成提示词。'};
  assert.deepEqual(cloud.validatedDurationEstimate(estimate),validatedDurationEstimate(estimate));
  assert.deepEqual(cloud.validatedDurationEstimate(estimate),estimate);
 }
});
