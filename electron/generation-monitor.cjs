// The monitor only reads original tasks and downloads authorized results.
function libtvPollAt(job,now){
 const anchor=Math.max(job.libtvLastChangeAt||0,job.libtvWakeAt||0,Date.parse(job.createdAt)||0);
 if(job.remoteStatus==='verifying-start'&&job.libtvDispatchAt&&(!job.libtvLastQueryAt||job.libtvLastQueryAt<job.libtvDispatchAt))return job.libtvDispatchAt+1500;
 if(!job.libtvLastQueryAt)return now;
 const age=now-(anchor||job.libtvLastQueryAt);
 if(age>=86400000)return Infinity;
 return job.libtvLastQueryAt+(age<600000?7000:age<3600000?30000:age<21600000?90000:240000);
}
function createGenerationMonitor({jobs,getProfiles,authorize,currentOwner,concurrency=4,now=Date.now,onUpdate=()=>{}}){
 const active=new Map(),cooldown=new Map();
 let epoch=0;
 return {async pump(){
  const expected=epoch,owner=currentOwner?currentOwner():await authorize();if(!owner?.id||expected!==epoch)return;const manager=jobs(),tasks=manager.list({includeArchived:true});
  const due=tasks.filter(j=>{
   if(['success','failed'].includes(j.status)||j.referenceAccountId!==String(owner.id)||active.has(j.id)||(cooldown.get(j.id)||0)>now())return false;
   if(j.provider==='libtv')return !j.archived&&!!j.libtvNodeId&&!!j.libtvProjectId&&!manager.waitingToSendLibTV?.(j)&&libtvPollAt(j,now())<=now();
   if(j.provider==='likeai')return j.kind==='video'&&!!(j.likeJobId||j.jobId)&&(j.nextPollAt||0)<=now();
   return j.kind==='video'&&j.remoteStatus!=='awaiting-confirmation'&&(j.jobId||j.status==='downloading'&&(j.url||j.urls?.length))&&(j.nextPollAt||0)<=now();
  }).sort((a,b)=>(a.libtvLastQueryAt||Date.parse(a.checkedAt)||0)-(b.libtvLastQueryAt||Date.parse(b.checkedAt)||0));
  const downloading=new Set(tasks.filter(job=>job.provider==='libtv'&&job.status==='downloading').map(job=>job.id));
  let downloads=[...active.keys()].filter(id=>downloading.has(id)).length, reads=active.size-downloads;
  if(!due.length||reads>=concurrency&&downloads>=2)return;
  const profiles=due.some(job=>!['libtv','likeai'].includes(job.provider))?await getProfiles():[];if(expected!==epoch)return;
  const work=[];for(const job of due){
   const isDownload=downloading.has(job.id);
   if(isDownload?downloads>=2:reads>=concurrency)continue;
   if(active.has(job.id)||(cooldown.get(job.id)||0)>now())continue;
   const profile=profiles.find(p=>p.id===job.profileId);let match=false;try{match=profile&&new URL(profile.endpoint).origin===new URL(job.endpoint).origin;}catch{}
   if(!match&&!['libtv','likeai'].includes(job.provider))continue;
   const controller=new AbortController();active.set(job.id,controller);if(isDownload)downloads++;else reads++;cooldown.set(job.id,now()+5000);
   work.push((async()=>{try{const live=await authorize();if(controller.signal.aborted||String(live?.id)!==String(owner.id))return;const result=await manager.refresh({id:job.id,apiKey:profile?.apiKey,endpoint:profile?.endpoint,accountId:String(owner.id),signal:controller.signal});if(!controller.signal.aborted)onUpdate(result);}catch{if(!controller.signal.aborted)cooldown.set(job.id,now()+30000);}finally{active.delete(job.id);}})());
  }await Promise.allSettled(work);
 },cancel(){epoch++;for(const controller of active.values())controller.abort();cooldown.clear();},get activeCount(){return active.size;}};
}
module.exports={createGenerationMonitor,libtvPollAt};
