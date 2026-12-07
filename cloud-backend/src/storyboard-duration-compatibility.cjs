const {isDeepStrictEqual}=require('node:util');
const {migrateStoryboardWorkspaces}=require('../shared/storyboard-workspaces.cjs');
const {validatedDurationEstimate}=require('./prompt-duration.cjs');

const supportsStoryboardDuration=payload=>payload?.storyboardDurationProtocol===1;
const upgradeRequired=()=>Object.assign(Error('此操作涉及已保存的 45 秒估时，请升级至 2.8.237 或以上后重试。'),{
  status:409,code:'STORYBOARD_DURATION_UPGRADE_REQUIRED',
});
const list=value=>Array.isArray(value)?value:[];
const protectedEstimate=value=>value?.maxDurationSeconds===45?validatedDurationEstimate(value):null;

function preservesEstimate(previous,next,{allowFresh=false}={}) {
  const candidate=protectedEstimate(next);
  if(!candidate)return false;
  if(allowFresh&&candidate.status==='estimated')return true;
  if(isDeepStrictEqual(previous,candidate))return true;
  return previous.status==='estimated'&&isDeepStrictEqual({...previous,status:'needs-review'},candidate);
}

function assertDurationEstimateWrite(previous,next) {
  const saved=protectedEstimate(previous);
  if(saved&&!preservesEstimate(saved,next))throw upgradeRequired();
}

function *episodeTimingCollections(episodes) {
  for(const raw of list(episodes)){
    if(!raw||typeof raw!=='object')continue;
    const ep=migrateStoryboardWorkspaces(raw);
    const id=ep.id||ep.episodeNumber||ep.number||ep.title;
    const edition=ep.promptEditionId||list(ep.promptEditions).find(row=>String(row?.id).startsWith('original:'))?.id||'legacy';
    // An edition keeps the same prompt identity when activated or archived.
    for(const version of list(ep.promptEditions))yield [[id,'source',version?.id],version?.work?.prompts];
    for(const version of list(ep.collaborationEditions))yield [[id,'source',version?.id],version?.work?.prompts];
    yield [[id,'source',edition],ep.prompts];
    yield [[id,'storyboard','legacy'],ep.storyboardPrompts];
    for(const [key,workspace] of Object.entries(ep.storyboardEditions||{}))yield [[id,'storyboard',key],workspace?.storyboardPrompts];
  }
}

function *bindingTimingCollections(binding) {
  const snapshots=[['current',binding?.snapshot],...Object.entries(binding?.versions||{}).map(([id,version])=>[id,version?.snapshot])];
  for(const [version,snapshot] of snapshots){
    yield [[version],snapshot?.entries];
    for(const edition of list(snapshot?.promptEditions))yield [[version,edition?.id],edition?.entries];
  }
}

function *timingRecords(collections) {
  for(const [path,rows] of collections)for(const row of list(rows)){
    if(row?.id||row?.label)yield [JSON.stringify([...path,row.id||row.label]),row.durationEstimate];
  }
}

function preservesTimingRecords(before,after,options) {
  const protectedRecords=[];
  for(const [id,value] of timingRecords(before)){
    const estimate=protectedEstimate(value);
    if(estimate)protectedRecords.push([id,estimate]);
  }
  if(!protectedRecords.length)return true;
  const next=new Map(timingRecords(after));
  return protectedRecords.every(([id,estimate])=>preservesEstimate(estimate,next.get(id),options));
}

function assertDurationSnapshotWrite(before,after,payload) {
  if(!supportsStoryboardDuration(payload)&&!preservesTimingRecords(episodeTimingCollections(before),episodeTimingCollections(after)))throw upgradeRequired();
}

function safeDurationSnapshotRefresh(before,after) {
  return preservesTimingRecords(episodeTimingCollections(before),episodeTimingCollections(after),{allowFresh:true});
}

function assertBindingDurationWrite(before,after,payload) {
  if(!supportsStoryboardDuration(payload)&&!preservesTimingRecords(bindingTimingCollections(before),bindingTimingCollections(after)))throw upgradeRequired();
}

module.exports={supportsStoryboardDuration,upgradeRequired,protectedEstimate,assertDurationEstimateWrite,assertDurationSnapshotWrite,
  safeDurationSnapshotRefresh,assertBindingDurationWrite};
