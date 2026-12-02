const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createStoryboardBatchHost}=require('./storyboard-batch-host.cjs');

for(const explicit of [true,false]){
 test('queued LibTV shots keep the original '+(explicit?'selected':'default')+' account and space through dispatch',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xz-libtv-batch-scope-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const account=id=>({libtvSlotId:id,libtvOwnerKey:'owner',libtvIdentity:id+'-personal',libtvSpaceName:'个人空间'});
  let current='A';const expected=explicit?'B':'A',sent=[],saved=[],pins=[];
  const video={id:'movie-'+expected,kind:'video',name:'测试模拟视频',ratios:['16:9'],resolutions:['720p'],durations:[5],schema:{properties:{modeType:{items:{text2video:[0,0]}}}}};
  const shots=[1,2].map(n=>({id:'s'+n,label:'1-1-'+n,content:'合成样本 '+n,generationConfig:{references:[]}}));
  const project={id:'example',myRole:'producer',episodes:[{id:'ep',episodeNumber:1,storyboardPrompts:shots}]};
  const state={activeVideoApiId:'v',mediaProfiles:[{id:'v',kind:'video',provider:'libtv',model:'movie-A',libtvOwnerKey:'owner',modelCatalog:[{id:'movie-A',kind:'video'}]}]};
  const q=createStoryboardBatchHost({directory:dir,owner:()=>'user',license:async()=>{},getProject:async()=>structuredClone(project),listMedia:async()=>[],listJobs:()=>[],
   getState:()=>state,pinLibTV:async(user,request)=>{assert.equal(user,'user');pins.push(request);return account(request.libtvSlotId||current);},
   schema:async(user,model,scope)=>{assert.equal(user,'user');assert.equal(model,video.id);assert.deepEqual(scope,account(expected));return video;},
   patchShot:async update=>{saved.push(update);Object.assign(shots.find(s=>s.id===update.shotId),update.updates);return project;},
   submit:async input=>{sent.push(input);current='C';return {id:'mock-'+sent.length,status:'submitted'};}
  });
  await q.start({accountId:'user',projectId:'example',scope:'scene',sceneId:'1-1',episodeId:'ep',...(explicit?{libtvScope:account('B')}:{}),items:shots.map(s=>({shotId:s.id,baseContent:s.content,baseGenerationConfig:s.generationConfig,publicationId:'',value:{prompt:s.content,profileId:'v',model:video.id,references:[],duration:5,durationMode:'uniform'}}))});
  await q.idle();
  assert.equal(pins.length,1);
  assert.deepEqual(sent.map(input=>input.libtvIdentity),[expected+'-personal',expected+'-personal']);
  assert.equal(saved.length,2);assert(!JSON.stringify(saved).includes('libtvSlotId'));
 });
}

test('slot display distinguishes zero confirmed credit, unknown, shortage, and disconnected',async()=>{
 const {libtvQuotaLabel,scopedLibTVState}=await import('../core/libtvSlotSelection.js');
 assert.equal(libtvQuotaLabel({state:'confirmed',balance:0}),'剩余 0 积分');
 assert.equal(libtvQuotaLabel({state:'unknown'}),'已连接 · 额度未知');
 assert.equal(libtvQuotaLabel({state:'confirmed'}),'已连接 · 额度未知');
 assert.match(libtvQuotaLabel({state:'insufficient',at:8000}),/上次生成额度不足/);
 assert.equal(libtvQuotaLabel({state:'disconnected'}),'尚未连接');
 const lib={provider:'libtv',kind:'image',id:'stable',model:'A',modelCatalog:[{id:'A'}]},other={id:'codex',provider:'codexLocalImage',kind:'image'};
 const state={mediaProfiles:[other,lib]};
 const projected=scopedLibTVState(state,lib,{libtvSlotId:'B',libtvIdentity:'B-team'},{imageModels:[{id:'B'}]});
 assert.equal(projected.mediaProfiles.length,2);assert.equal(projected.mediaProfiles[0],other);
 assert.deepEqual(projected.mediaProfiles[1].modelCatalog,[{id:'B'}]);assert.deepEqual(lib.modelCatalog,[{id:'A'}]);
});