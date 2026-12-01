import {promptReviewState,promptHumanReviewSignature,resolvePromptMissingReferences,skipPromptNeed} from './promptReviewBatch.js';
import {inspectCollabEpisodes} from './collabEpisodes.js';
import {getPromptPublicationJob} from './promptPublicationJob.js';

// Called only after an explicit whole-project analysis in auto-publish mode.
// Persist the same reversible exclusions and review receipts as manual actions.
export async function automaticallyPublishPrompts({api,projectId,accountId,service,store,guard=()=>{}}){
 guard();
 const state=await service.read(),versionId=state.snapshot.versionId;
 const episodes=state.ctx?.project?inspectCollabEpisodes(state.ctx.project.episodes).episodes:[];
 const voiceProblems=episodes.flatMap(episode=>{
  const row=state.ctx.ledger?.episodes?.[episode.episodeNumber];
  return row?.voiceError&&row.sourceContent===String(episode.content||'')?
   [`第 ${episode.episodeNumber} 集对白待核对：${row.voiceError}`]:[];
 });
 if(voiceProblems.length)return {published:0,remaining:state.snapshot.entries.length,failures:[],problems:voiceProblems};
 const pending=promptReviewState(state).pendingMissing,preview={...state.decisions};
 for(const {entry,need} of pending)preview[entry.id]=skipPromptNeed(preview[entry.id],need.id);
 const checked=promptReviewState({...state,decisions:preview,service});
 if(!checked.ready)return {published:0,remaining:checked.entries.length-checked.published,failures:[],problems:checked.problems};
 const targets=pending.map(({entry,need})=>({entryId:entry.id,needId:need.id,signature:promptHumanReviewSignature(state.snapshot,entry,state.decisions[entry.id])}));
 if(targets.length)await resolvePromptMissingReferences({service,targets,versionId,guard,reason:'无需核实发布：自动确认无需补充，可恢复待补充'});
 guard();const latest=promptReviewState({...await service.read(versionId),service});
 if(!latest.ready)return {published:0,remaining:latest.entries.length-latest.published,failures:[],problems:latest.problems};
 guard();const result=await getPromptPublicationJob(api,accountId,projectId).start({service,store,actor:accountId,action:'approve-publish',versionId,guard});
 const remaining=promptReviewState(await service.read(versionId));
 return {...result,autoSkipped:targets.length,remaining:remaining.entries.length-remaining.published,problems:remaining.problems};
}
