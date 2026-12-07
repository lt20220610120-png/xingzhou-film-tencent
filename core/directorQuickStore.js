import {directorEditionKey,sameDirectorEdition} from './directorPromptEditions.js';
import {buildSkillContext} from './skillContext.js';
import {parseDirectorScenes,parseMasterScript} from './scriptImport.js';
import {buildProjectPreamble,collectDirectorPromptHistory} from './projectStore.js';
import {buildSceneSourceTape,estimateSegmentSeconds} from './directorSegmentation.js';
import {directorSpeechBoundary} from './directorSpeechBoundaries.js';
import {validWholeSceneCompression,assertDirectorDurationSelection,effectiveDirectorDurationLimit,assertDirectorPace,assertDirectorTimingScale,DEFAULT_DIRECTOR_PACE} from './directorDurationPolicy.js';
import {validateDirectorSegmentTiming} from './directorTiming.js';
import {quickReviewWarnings} from './directorQuickReview.js';
import {validateEditorialPlan} from './directorSceneBudget.js';
import {directorDurationForCard,directorRunDurationScript} from './directorDurationWorkflow.js';
export {markPromptTimingStale} from './promptTiming.js';

const SHA256_K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
const rotate = (x,n) => (x >>> n) | (x << (32-n));
// Browser-compatible synchronous SHA256 lets the final pure reducer verify the
// latest documents too, including after checkpoint recovery; no Node dependency.
export function sha256Text(value) {
  const input = new TextEncoder().encode(String(value ?? ''));
  const bytes = new Uint8Array(Math.ceil((input.length+9)/64)*64);
  bytes.set(input); bytes[input.length]=0x80;
  const view = new DataView(bytes.buffer), bits=input.length*8;
  view.setUint32(bytes.length-8,Math.floor(bits/0x100000000)); view.setUint32(bytes.length-4,bits>>>0);
  const h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19], w=new Uint32Array(64);
  for(let offset=0;offset<bytes.length;offset+=64){
    for(let i=0;i<16;i++)w[i]=view.getUint32(offset+i*4);
    for(let i=16;i<64;i++){
      const a=w[i-15],b=w[i-2],s0=rotate(a,7)^rotate(a,18)^(a>>>3),s1=rotate(b,17)^rotate(b,19)^(b>>>10);
      w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;
    }
    let [a,b,c,d,e,f,g,j]=h;
    for(let i=0;i<64;i++){
      const t1=(j+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^((~e)&g))+SHA256_K[i]+w[i])>>>0;
      const t2=((rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c)))>>>0;
      j=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
    }
    [a,b,c,d,e,f,g,j].forEach((n,i)=>{h[i]=(h[i]+n)>>>0;});
  }
  return h.map(n=>n.toString(16).padStart(8,'0')).join('');
}

export const directorSettingText = (project) => String(project?.episodes?.find(ep=>ep.kind==='setting' || ep.title==='设定和小传')?.content
  ?? parseMasterScript(project?.masterScript || '').setting);

export function directorSceneInput(project,episode,sceneLabel) {
  const number=(project?.episodes || []).filter(ep=>ep.kind!=='setting' && ep.title!=='设定和小传').findIndex(ep=>ep.id===episode?.id)+1;
  const scene=parseDirectorScenes(episode?.content || '',Math.max(1,number)).find(item=>item.label===sceneLabel);
  if(!scene)return null;
  return Object.hasOwn(episode.quickSceneEdits || {},sceneLabel) ? String(episode.quickSceneEdits[sceneLabel] ?? '') : scene.content;
}

// Explicit public fields prevent credentials, custom authorization headers and
// arbitrary provider extensions from entering durable fingerprints or payloads.
export const publicModelConfiguration = (profile) => ({
  protocol:profile?.protocol || '',provider:profile?.provider || '',
  endpoint:profile?.endpoint || profile?.baseUrl || '',
  model:profile?.model || profile?.modelName || profile?.model_id || '',
  reasoningEffort:profile?.reasoningEffort || '',requiresApiKey:profile?.requiresApiKey ?? null,
  contextWindowTokens:profile?.contextWindowTokens || profile?.contextWindow || profile?.maxContextTokens || null,
});

export function directorSettingsHash({project,episode,maxDurationSeconds,pace=DEFAULT_DIRECTOR_PACE,timingScale}) {
  const normalizedPace=assertDirectorPace(pace);
  return sha256Text(JSON.stringify({maxDurationSeconds,
    ...(normalizedPace!==DEFAULT_DIRECTOR_PACE?{pace:normalizedPace}:{}),
    ...(assertDirectorTimingScale(timingScale)!==undefined?{timingScale}:{}),
    style:project?.style || '',aspectRatio:project?.aspectRatio || '',
    settingText:directorSettingText(project),episodeSourceHash:sha256Text(String(episode?.content ?? '')),rulesVersion:1}));
}

function snapshotOf({accountId,project,episode,sceneLabel,inputText,maxDurationSeconds,pace,timingScale,skill,profile,estimateProfileId}) {
  if(!accountId || !project?.id || !episode?.id || !sceneLabel || !skill?.id || !profile?.id)throw new Error('场景目标、账号、Skill 或模型配置已不存在');
  assertDirectorDurationSelection(maxDurationSeconds);
  const normalizedPace=assertDirectorPace(pace);
  if(inputText == null)throw new Error('场景原文已不存在');
  const sourceSnapshot=String(inputText),style=project.style || '',aspectRatio=project.aspectRatio || '',settingText=directorSettingText(project),rulesVersion=1;
  return {
    accountId,projectId:project.id,episodeId:episode.id,sceneLabel,sourceSnapshot,promptEditionId:directorEditionKey(project),
    sourceHash:sha256Text(sourceSnapshot),
    episodeSourceHash:sha256Text(String(episode.content ?? '')),
    settingsHash:directorSettingsHash({project,episode,maxDurationSeconds,pace:normalizedPace,timingScale}),
    skillId:skill.id,skillHash:sha256Text(JSON.stringify({name:skill.name || '',context:buildSkillContext(skill)})),
    profileId:profile.id,profileHash:sha256Text(JSON.stringify(publicModelConfiguration(profile))),
    ...(estimateProfileId?{estimateProfileId}:{}),
    maxDurationSeconds,pace:normalizedPace,...(assertDirectorTimingScale(timingScale)!==undefined?{timingScale}:{}),style,aspectRatio,settingText,rulesVersion,
  };
}

export async function createSceneSnapshot(context) { return snapshotOf(context); }

const snapshotFields=['accountId','projectId','episodeId','sceneLabel','sourceHash','episodeSourceHash','settingsHash','skillId','skillHash','profileId','profileHash','rulesVersion'];
export function snapshotMatchesContext(snapshot,context) {
  try { const current=snapshotOf({...context,maxDurationSeconds:context.maxDurationSeconds ?? snapshot.maxDurationSeconds,pace:context.pace ?? snapshot.pace,timingScale:context.timingScale ?? snapshot.timingScale});
    return sameDirectorEdition(context.project,snapshot)&&snapshotFields.every(key=>current[key]===snapshot[key]);
  } catch { return false; }
}

const fail = (state,message) => ({state,applied:false,conflict:message});
export function commitQuickSceneRun(state,run,{partial=false}={}) {
  const snapshot=run?.snapshot,plan=run?.plan,ids=run?.promptIds;
  const advisory=run?.reviewIsAdvisory===true;
  const statusFor=segment=>quickReviewWarnings(run,segment.index).length?'warning':run.promptReviewMode==='skill'?'saved':partial?'pending':'passed';
  if(!snapshot || !run.id || !run.commitKey || !plan?.id || !Array.isArray(plan.segments) || !plan.segments.length || !Array.isArray(ids)
    || ids.length!==plan.segments.length || ids.some(id=>!id) || new Set(ids).size!==ids.length)return fail(state,'自动生成任务或预分配提示词编号不完整');
  if(state.accountId!==snapshot.accountId)return fail(state,'当前账号已变化，不能提交其他账号的任务');
  const project=state.directorProjects?.find(p=>p.id===snapshot.projectId),episode=project?.episodes?.find(ep=>ep.id===snapshot.episodeId);
  if(!project || !episode)return fail(state,'目标项目或分集已删除，草稿已保留');
  const activeRun=episode.activeSceneGenerationRuns?.[snapshot.sceneLabel]?.runId;
  if(activeRun&&activeRun!==run.id)return fail(state,'本场已有新的生成批次，旧结果仅保留在历史中');
  if(!sameDirectorEdition(project,snapshot))return fail(state,'提示词版本已切换，付费回包保留在原版本任务中');
  if(project.cloudLocked || project.canWrite===false || project.permissions?.canWrite===false || project.permissions?.canGenerate===false || project.cloudConflict || episode.canWrite===false)return fail(state,'当前项目不可写入，请先核对权限或云端冲突');
  const tombstones=new Set([...(project.deletedPromptIds || []),...(project.episodes || []).flatMap(ep=>ep.deletedPromptIds || [])]);
  if(ids.some(id=>tombstones.has(id)))return fail(state,'本次结果已被删除，不能通过恢复重新添加');
  const history=collectDirectorPromptHistory(project),current=episode.prompts || [];
  const previous=run.durationRepair?.originalPrompts;
  if(previous&&episode.activeQuickScenePlanIds?.[snapshot.sceneLabel]!==plan.id&&previous.some(row=>current.find(p=>p.id===row.id)?.content!==row.content))return fail(state,'首次提示词已手动修改，保留现稿与重分回包');
  const belongs=(prompt,i)=>prompt?.generationRunId===run.id && prompt?.segmentId===plan.segments[i].id && prompt?.segmentationPlanId===plan.id;
  if(ids.every((id,i)=>belongs(current.find(pr=>pr.id===id),i)&&belongs(history.find(pr=>pr.id===id),i)
    &&current.find(pr=>pr.id===id)?.content===run.segmentDrafts?.[plan.segments[i].id]?.prompt?.content
    &&current.find(pr=>pr.id===id)?.sceneAuditStatus===statusFor(plan.segments[i])
    &&JSON.stringify(current.find(pr=>pr.id===id)?.sceneAuditWarnings||[])===JSON.stringify(quickReviewWarnings(run,i+1))
    &&(!run.durationEstimateEnabled||JSON.stringify(current.find(pr=>pr.id===id)?.durationEstimate)===JSON.stringify(directorDurationForCard(run,run.segmentDrafts[plan.segments[i].id].prompt.label,'').durationEstimate))))return {state,applied:true};
  if(ids.some((id,i)=>[history.find(pr=>pr.id===id),current.find(pr=>pr.id===id)].some(pr=>pr&&!belongs(pr,i))))return fail(state,'提示词编号已有不完整或冲突的提交，请核对历史');
  let latest;
  try { latest=snapshotOf({accountId:state.accountId,project,episode,sceneLabel:snapshot.sceneLabel,inputText:directorSceneInput(project,episode,snapshot.sceneLabel),maxDurationSeconds:snapshot.maxDurationSeconds,pace:snapshot.pace,timingScale:snapshot.timingScale,
    skill:state.skills?.find(s=>s.id===snapshot.skillId),profile:state.apiProfiles?.find(p=>p.id===snapshot.profileId)}); }
  catch(error){return fail(state,error.message);}
  if(!snapshotFields.every(key=>snapshot[key]===latest[key]))return fail(state,'场景原文、项目设定、Skill 或模型已变化，请重新生成');
  if(!partial && run.checks?.audited!==true)return fail(state,'全场审核尚未完成，结果继续保留为草稿');
  if(['sourceHash','settingsHash','skillHash','sceneLabel','maxDurationSeconds','rulesVersion'].some(key=>plan[key]!==snapshot[key]))return fail(state,'分段计划与生成快照不匹配');
  if(plan.profileHash!==snapshot.profileHash){
    let profile=plan.profileHash;
    const transitions=run.profileTransitions||[];
    const start=transitions.findIndex(step=>step?.from===profile);
    if(start<0)return fail(state,'分段计划与生成模型不匹配');
    for(const step of transitions.slice(start)){
      if(!step?.from||!step?.to||step.from!==profile)return fail(state,'生成模型切换记录不连续');
      profile=step.to;
    }
    if(profile!==snapshot.profileHash)return fail(state,'分段计划与生成模型不匹配');
  }
  if(typeof plan.sourceText!=='string' || typeof plan.sceneHeader!=='string')return fail(state,'分段原文带不完整');
  const tape=buildSceneSourceTape(snapshot.sourceSnapshot);
  if(plan.sourceText!==tape.sourceText || plan.sceneHeader!==tape.sceneHeader)return fail(state,'分段正文与固定原文不匹配，不能发布改写后的计划');
  const durationLimit=effectiveDirectorDurationLimit(snapshot.maxDurationSeconds);
  const editorial=Boolean(plan.editorialBudget);
  if(editorial&&(!validateEditorialPlan(plan,tape,snapshot.maxDurationSeconds)||
    snapshot.timingScale!==undefined&&plan.editorialBudget.timingScale!==snapshot.timingScale))return fail(state,'整场时长与固定分段计划不完整，草稿已保留');
  const existingPlan=(episode.quickScenePlans || []).find(p=>p.id===plan.id);
  const segmentIds=new Set();let end=0;
  for(const [i,segment] of plan.segments.entries()){
    const draft=run.segmentDrafts?.[segment.id];
    const timingTotal=segment.timing?(()=>{try{return estimateSegmentSeconds(segment.timing);}catch{return NaN;}})():editorial?segment.editorialEstimatedSeconds:segment.estimatedSeconds;
    const compressed=validWholeSceneCompression(segment,{maxDurationSeconds:snapshot.maxDurationSeconds,sourceLength:plan.sourceText.length,segmentCount:plan.segments.length,naturalEstimatedSeconds:timingTotal});
    if(!editorial&&!directorSpeechBoundary({sourceText:plan.sourceText,sourceEnd:segment.sourceEnd,maxDurationSeconds:durationLimit}).ok)return fail(state,'分段计划截断了完整台词，草稿保留，请重新划分');
    if((segment.durationCompression||segment.naturalEstimatedSeconds!==undefined)&&!compressed)return fail(state,'整场压缩标记与目标档位或自然估时不一致');
    if(compressed&&!editorial&&!validateDirectorSegmentTiming({sourceText:plan.sourceText,sourceStart:segment.sourceStart,sourceEnd:segment.sourceEnd,timing:segment.timing,maxDurationSeconds:snapshot.maxDurationSeconds,segmentIndex:i+1,wholeSceneCompression:true}).ok)return fail(state,'整场压缩仍须保留全部口播原字和自然估时，不能低报台词时长');
    if(!segment.id || segmentIds.has(segment.id) || segment.index!==i+1 || segment.sourceStart!==end || !Number.isInteger(segment.sourceEnd) || segment.sourceEnd<=end || segment.sourceEnd>plan.sourceText.length
      || !(segment.estimatedSeconds>0) || !Number.isFinite(segment.estimatedSeconds) || segment.estimatedSeconds>durationLimit
      || (segment.timing && (!Number.isFinite(timingTotal) || (!compressed && timingTotal!==segment.estimatedSeconds)))
      || segment.recommendedDurationSeconds!==Math.ceil(segment.estimatedSeconds) || (!partial && (!advisory&&!draft?.validated || advisory&&(!draft?.prompt?.content||draft.generationComplete===false)))
      || ((draft?.validated||advisory&&draft?.prompt) && (draft.prompt?.label!==`${snapshot.sceneLabel}-${i+1}` || !String(draft.prompt?.content || '').trim())))return fail(state,'分段计划或生成内容不完整，草稿已保留');
    segmentIds.add(segment.id);end=segment.sourceEnd;
  }
  if(end!==plan.sourceText.length)return fail(state,'分段计划未覆盖完整场景');
  if(existingPlan && JSON.stringify(existingPlan)!==JSON.stringify(plan))return fail(state,'同一分段计划编号存在不同内容');
  const timestamp=run.updatedAt || plan.createdAt || new Date().toISOString(),preamble=buildProjectPreamble(project);
  const prompts=plan.segments.flatMap((segment,i)=>(advisory?Boolean(run.segmentDrafts?.[segment.id]?.prompt?.content):run.segmentDrafts?.[segment.id]?.validated)?[{
    id:ids[i],label:run.segmentDrafts[segment.id].prompt.label,content:run.segmentDrafts[segment.id].prompt.content,
    sourceText:[preamble,plan.sceneHeader,plan.sourceText.slice(segment.sourceStart,segment.sourceEnd)].filter(Boolean).join('\n\n'),
    skillId:snapshot.skillId,skillName:state.skills.find(s=>s.id===snapshot.skillId)?.name || '',profileId:snapshot.profileId,profileHash:snapshot.profileHash,
    promptEditionId:snapshot.promptEditionId,generationComplete:run.segmentDrafts[segment.id].generationComplete!==false,generationMode:'quick',segmentationMode:'auto',generationRunId:run.id,segmentationPlanId:plan.id,segmentId:segment.id,
    sourceHash:snapshot.sourceHash,maxDurationSeconds:snapshot.maxDurationSeconds,estimatedSeconds:segment.estimatedSeconds,
    ...(!run.durationEstimateEnabled?{recommendedDurationSeconds:segment.recommendedDurationSeconds,durationStatus:'estimated'}:{}),timingRulesVersion:1,createdAt:current.find(pr=>pr.id===ids[i])?.createdAt || timestamp,
    ...directorDurationForCard(run,run.segmentDrafts[segment.id].prompt.label,directorRunDurationScript(run,null,segment)),
    ...(run.durationEstimatedAt?{durationEstimatedAt:run.durationEstimatedAt}:{}),
    ...(segment.durationCompression?{naturalEstimatedSeconds:segment.naturalEstimatedSeconds,durationCompression:segment.durationCompression}:{}),
    ...(editorial?{editorialEstimatedSeconds:segment.editorialEstimatedSeconds,sceneEstimatedSeconds:plan.editorialBudget.totalEstimatedSeconds,pace:plan.pace??snapshot.pace,timingRulesVersion:2}:{}),
    sceneAuditStatus:statusFor(segment),
    ...(quickReviewWarnings(run,segment.index).length?{sceneAuditWarnings:quickReviewWarnings(run,segment.index)}:{}),
  }]:[]);
  if(!prompts.length)return fail(state,'尚无已生成内容');
  if(prompts.some(pr=>current.some(old=>old.id===pr.id&&old.content!==pr.content&&old.durationStatus==='needs-review')))return fail(state,'已生成提示词被手工修改，保留修改并停止覆盖');
  const replacements=new Map(prompts.map(pr=>[pr.id,pr]));
  const merge=existing=>[...existing.map(pr=>replacements.get(pr.id)||pr),...prompts.filter(pr=>!existing.some(old=>old.id===pr.id))];
  const replies=(run.wholeSceneResponses||[]).map((r,i)=>({id:`${run.id}:response:${r.requestGroupId||i}:${i}`,sceneLabel:snapshot.sceneLabel,output:r.output,complete:r.complete,createdAt:r.at}));
  const previousIds=new Set(previous?.map(row=>row.id));
  const nextEpisode={...episode,manualSceneReplies:[...(episode.manualSceneReplies||[]),...replies.filter(r=>!(episode.manualSceneReplies||[]).some(old=>old.id===r.id))],...(!partial?{status:'已生成提示词'}:{}),prompts:merge(previous?current.filter(p=>!previousIds.has(p.id)):current),quickScenePlans:existingPlan ? episode.quickScenePlans : [...(episode.quickScenePlans || []),plan],activeQuickScenePlanIds:{...(episode.activeQuickScenePlanIds || {}),[snapshot.sceneLabel]:plan.id}};
  const nextProject={...project,episodes:project.episodes.map(ep=>ep.id===episode.id?nextEpisode:ep),promptHistory:merge(history),updatedAt:timestamp};
  return {state:{...state,directorProjects:state.directorProjects.map(p=>p.id===project.id?nextProject:p)},applied:true};
}
