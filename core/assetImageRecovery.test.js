import test from 'node:test';
import assert from 'node:assert/strict';
import {requestAssetImage,clearAssetImageRecovery,readAssetImageRecovery,assetImageRecoverySummary} from './assetImageRecovery.js';
test('FT recovery forwards current original-site credentials and never submits again',async()=>{
 let paid=0;const payload={endpoint:'https://fanke2026.xyz/v1',apiKey:'new-key'};const api={mediaGenerateImage:async()=>{paid++;return {pendingGeneration:{id:'saved',provider:'fnko'}};},generationRefresh:async p=>{assert.deepEqual(p,{id:'saved',...payload});return {status:'success',filePath:'original.png'};}};
 await assert.rejects(requestAssetImage(api,'ft','asset',payload),/原任务/);assert.equal((await requestAssetImage(api,'ft','asset',payload)).filePath,'original.png');assert.equal(paid,1);clearAssetImageRecovery('ft','asset');
});
test('confirmed failed recovery clears the block while uncertain original jobs stay protected',async()=>{
 const api={mediaGenerateImage:async()=>({pendingGeneration:{id:'confirmed',provider:'fnko'}}),generationRefresh:async()=>({status:'failed',error:'original failed'})};
 await assert.rejects(requestAssetImage(api,'terminal','asset',{}));await assert.rejects(requestAssetImage(api,'terminal','asset',{}),/original failed/);assert.equal(readAssetImageRecovery('terminal','asset'),null);
});
test('LibTV asset recovery uses original generation job without another paid submission',async()=>{let paid=0,queries=0;const api={mediaGenerateImage:async()=>{paid++;return{pendingGeneration:{id:'libtv-job'},error:'官方任务待恢复'};},generationRefresh:async()=>{queries++;return queries===1?{id:'libtv-job',status:'submitted',warning:'仍在运行'}:{id:'libtv-job',status:'success',filePath:'original.png'};}};await assert.rejects(requestAssetImage(api,'libtv','asset',{}),/待恢复/);await assert.rejects(requestAssetImage(api,'libtv','asset',{}),/仍在运行/);assert.equal((await requestAssetImage(api,'libtv','asset',{})).filePath,'original.png');assert.equal(paid,1);assert.equal(queries,2);clearAssetImageRecovery('libtv','asset');});
test('expired receipt blocks repeated downloads and generation until explicit reset',async()=>{
 let paid=0,reads=0;const api={mediaGenerateImage:async()=>{paid++;return {pendingDownload:{id:'old',reason:'expired'},error:'链接不可用'};},mediaRetryImageDownload:async()=>{reads++;}};
 await assert.rejects(requestAssetImage(api,'expired','a',{}),/不可用/);
 await assert.rejects(requestAssetImage(api,'expired','a',{}),/找回原图/);
 assert.equal(readAssetImageRecovery('expired','a').reason,'expired');assert.equal(paid,1);assert.equal(reads,0);clearAssetImageRecovery('expired','a');
});
test('download/save recovery never repeats paid generation, even when storage is full',async()=>{
  globalThis.localStorage={getItem:()=>null,setItem:()=>{throw Error('quota');},removeItem:()=>{}};
  let paid=0,downloads=0;
  const api={mediaGenerateImage:async()=>{paid++;return {pendingDownload:{id:'receipt'}};},mediaRetryImageDownload:async()=>{downloads++;return {filePath:'result.png'};}};
  await assert.rejects(requestAssetImage(api,'p','a',{}),/原图尚未取回/);
  assert.equal((await requestAssetImage(api,'p','a',{})).filePath,'result.png');
  assert.equal((await requestAssetImage(api,'p','a',{})).filePath,'result.png');
  assert.equal(paid,1);assert.equal(downloads,1);
  clearAssetImageRecovery('p','a'); delete globalThis.localStorage;
});

test('upstream 477 remains recoverable without a paid request; only explicit reset permits a new one',async()=>{
 let paid=0,reads=0;const failure={pendingDownload:{id:'receipt477',reason:'upstream',httpStatus:477,imageVerified:false},error:'源图片不存在或已过期'};
 const api={mediaGenerateImage:async()=>{paid++;return paid===1?failure:{filePath:'new.png'};},mediaRetryImageDownload:async()=>{reads++;return failure;}};
 await assert.rejects(requestAssetImage(api,'477','asset',{}),/已过期/);
 const pending=readAssetImageRecovery('477','asset');assert.equal(pending.httpStatus,477);assert.equal(pending.imageVerified,false);assert.match(assetImageRecoverySummary(pending),/上游.*477/);
 await assert.rejects(requestAssetImage(api,'477','asset',{}),/已过期/);assert.equal(paid,1);assert.equal(reads,1);
 clearAssetImageRecovery('477','asset');assert.equal(paid,1);assert.equal((await requestAssetImage(api,'477','asset',{})).filePath,'new.png');assert.equal(paid,2);clearAssetImageRecovery('477','asset');
});

test('asset generation and download recovery keep the project identity at the actual provider entrypoint',async()=>{
 let generated,recovered;
 const api={mediaGenerateImage:async p=>{generated=p;return {pendingDownload:{id:'receipt147'}};},mediaRetryImageDownload:async p=>{recovered=p;return {filePath:'frame147.png'};}};
 await assert.rejects(requestAssetImage(api,'local147','asset147',{model:'image'}));await requestAssetImage(api,'local147','asset147',{});
 assert.equal(generated.projectId,'local147');assert.equal(generated.assetId,'asset147');assert.equal(recovered.projectId,'local147');clearAssetImageRecovery('local147','asset147');
});

test('a queued asset marked on a different desktop is checked just before a new paid batch request',async()=>{
 let reads=0, paid=0, marked=false;
 const key='remote-preference-batch';
 const api={collabListAssets:async p=>{assert.deepEqual(p,{projectId:key});reads++;return [{id:'asset-a',noReferenceImage:marked},{id:'asset-b',noReferenceImage:false}];},
  mediaGenerateImage:async()=>{paid++;return {filePath:'result.png'};}};
 const options={respectReferencePreference:true};
 marked=true;
 await assert.rejects(requestAssetImage(api,key,'asset-a',{},options),{code:'ASSET_REFERENCE_IMAGE_EXEMPT'});
 assert.equal(paid,0);
 await requestAssetImage(api,key,'asset-a',{}); // Explicit single-card generation remains available.
 clearAssetImageRecovery(key,'asset-a');
 marked=false;
 await requestAssetImage(api,key,'asset-a',{},options);
 assert.equal(reads,2);
 assert.equal(paid,2);
 clearAssetImageRecovery(key,'asset-a');
});

test('asset preference lookup fails closed, coalesces concurrent checks and leaves recovery read-only',async()=>{
 let reads=0, paid=0;
 const projectId='remote-preference-recovery',options={respectReferencePreference:true};
 const api={collabListAssets:async()=>{reads++;throw Error('offline');},
  mediaGenerateImage:async()=>{paid++;return {pendingDownload:{id:'original'}};},
  mediaRetryImageDownload:async()=>({filePath:'original.png'})};
 const blocked=await Promise.allSettled(['a','b'].map(id=>requestAssetImage(api,projectId,id,{},options)));
 assert.deepEqual(blocked.map(result=>result.reason.code),['ASSET_REFERENCE_IMAGE_UNVERIFIED','ASSET_REFERENCE_IMAGE_UNVERIFIED']);
 assert.equal(reads,1);
 assert.equal(paid,0);
 await assert.rejects(requestAssetImage(api,projectId,'a',{}),/原图尚未取回/);
 assert.equal((await requestAssetImage(api,projectId,'a',{},options)).filePath,'original.png');
 assert.equal(reads,1);
 assert.equal(paid,1);
 clearAssetImageRecovery(projectId,'a');
});

test('pausing during a fresh preference read prevents the queued asset from submitting',async()=>{
 let release, paid=0;
 const api={collabListAssets:()=>new Promise(resolve=>{release=resolve;}),mediaGenerateImage:async()=>{paid++;}};
 const work=requestAssetImage(api,'paused-preference','asset-a',{}, {respectReferencePreference:true,beforeDispatch:()=>{throw Error('已暂停');}});
 await Promise.resolve();
 release([{id:'asset-a',noReferenceImage:false}]);
 await assert.rejects(work,/已暂停/);
 assert.equal(paid,0);
});

test('workspace batches honor new provider, profile and LibTV space while dedicated recovery uses the original',async()=>{
 const make=(provider,profileId,libtvSlotId)=>({provider,profileId,libtvSlotId,libtvIdentity:libtvSlotId,model:'model'});
 const original=make('libtv','original','old-space');
 for(const [index,next] of [make('codexLocal','codex'),make('libtv','new-profile','old-space'),make('libtv','original','new-space'),{...original,model:'new-model'}].entries()){
  const project='channel-'+index;
  const calls=[];
  const api={mediaGenerateImage:async payload=>{
   calls.push(['generate',payload.provider,payload.profileId,payload.libtvSlotId]);
   if(calls.length===1)return {pendingGeneration:{id:'original',provider:'libtv',remoteStatus:'awaiting-confirmation'},error:'暂未确认'};
   return {filePath:'new.png'};
  },generationRefresh:async payload=>{calls.push(['recover',payload.id,payload.startOriginal]);return {status:'success',filePath:'old.png'};}};
  await assert.rejects(requestAssetImage(api,project,'asset',original),/暂未确认/);
  const result=await requestAssetImage(api,project,'asset',next,{batchChannel:true});
  assert.equal(result.filePath,index===3?'old.png':'new.png');
  assert.equal(calls[1][0],index===3?'recover':'generate');
  if(index!==3)assert.deepEqual(calls[1],['generate',next.provider,next.profileId,next.libtvSlotId]);
  clearAssetImageRecovery(project,'asset');
 }
 const api={
  mediaGenerateImage:async()=>({pendingGeneration:{id:'job',provider:'libtv',remoteStatus:'awaiting-confirmation'}}),
  generationRefresh:async value=>{assert.equal(value.id,'job');assert.equal(value.startOriginal,true);assert.equal(value.apiKey,undefined);return {status:'success',filePath:'original.png'};},
 };
 await assert.rejects(requestAssetImage(api,'dedicated','asset',original));
 const recovered=await requestAssetImage(api,'dedicated','asset',{...make('codexLocal','new'),apiKey:'synthetic'},
  {batchChannel:true,recoveryOnly:true,startOriginal:true});
 assert.equal(recovered.filePath,'original.png');
 clearAssetImageRecovery('dedicated','asset');
});
