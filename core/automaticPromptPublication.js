import {promptReviewState,skipPromptNeed} from './promptReviewBatch.js';
import {saveBindingVersion} from './promptBindingVersions.js';
import {saveDistribution} from './promptArtBinding.js';
import {getPromptPublicationJob} from './promptPublicationJob.js';

export async function automaticallyPublishPrompts({api,projectId,accountId,service,store,guard=()=>{},onProgress}){
 guard();
 const state=await service.read(),versionId=state.snapshot.versionId;
 let autoSkipped=0;
 if(promptReviewState(state).pendingMissing.length)await service.mutate(versionId,current=>{
  guard();
  autoSkipped=0;
  const {pendingMissing}=promptReviewState({...current,service},{},{visualOnly:true});
  const decisions={...current.decisions};
  for(const {entry,need} of pendingMissing)decisions[entry.id]=skipPromptNeed(decisions[entry.id],need.id,'无需核实发布：自动确认无需补充，可恢复待补充');
  const ready=promptReviewState({...current,decisions,service},{},{visualOnly:true});
  const eligible=new Set(ready.reviewableEntries.map(entry=>entry.id)),changed={...current.decisions};
  for(const {entry} of pendingMissing)if(eligible.has(entry.id)){
   changed[entry.id]=saveDistribution(current.snapshot,entry,decisions[entry.id]);autoSkipped++;
  }
  return autoSkipped?saveBindingVersion(current.saved,current.snapshot,changed):null;
 });
 guard();
 const publication=getPromptPublicationJob(api,accountId,projectId);
 const unsubscribe=onProgress?publication.subscribe(()=>onProgress(publication.snapshot())):()=>{};
 let result;
 try{result=await publication.start({service,store,actor:accountId,action:'approve-publish',versionId,partial:true,guard});}
 finally{unsubscribe();}
 const remaining=promptReviewState(await service.read(versionId),{},{visualOnly:true});
 return {...result,autoSkipped,totalPublished:remaining.published,remaining:remaining.entries.length-remaining.published,problems:remaining.problems};
}
