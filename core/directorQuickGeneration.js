import {sameDirectorEdition} from './directorPromptEditions.js';
import {directorRunEntries,completedDirectorReceipt} from './directorRunView.js';
import { parseScenePlanningJson, recoverScenePlan } from './directorPlanRecovery.js';
import { buildSceneSourceTape, validateScenePlan } from './directorSegmentation.js';
import { recalibrateScenePlanTimings, getDirectorSegmentTimingFacts } from './directorTiming.js';
import { packScenePlan } from './directorPlanPacking.js';
import { buildSegmentationMessages, buildWholeSceneSkillRequest, buildSceneAuditMessages } from './directorSegmentationMessages.js';
import { identifyPromptContract, validateAndRepairGeneratedSegment, splitWholeScenePromptOutput, parseSceneAudit } from './directorPromptValidation.js';
import { createSceneSnapshot } from './directorQuickStore.js';
import { effectiveDirectorDurationLimit, wholeSceneCompressionLimit } from './directorDurationPolicy.js';
import {quickReviewWarnings} from './directorQuickReview.js';
import { buildEditorialSceneFacts, buildEditorialPlanningMessages, createSceneDurationBudget, planEditorialScene } from './directorSceneBudget.js';
import { parseStructuredJson } from './directorSegmentation.js';
import {directorEstimationFinished,estimateDirectorRun} from './directorDurationWorkflow.js';

const activePhases = new Set(['planning','validating-plan','generating','auditing','estimating','ready-to-commit']);
export const isQuickRunActive = run => Boolean(run && activePhases.has(run.phase));
const uid = () => crypto.randomUUID();
const error = (message,code='FAILED') => Object.assign(new Error(message),{code});
const clone = value => structuredClone(value);
const snapshotKey = s => JSON.stringify([s.accountId,s.projectId,s.episodeId,s.sceneLabel]);
const PROCESSING_VERSION = 10;
const issueMessages = issues => [...new Set((issues || []).map(issue => issue.message || issue.code).filter(Boolean))].join('；');
const trimmedRange=(sourceText,start,end)=>{
  while(start<end&&/\s/u.test(sourceText[start]))start++;
  while(end>start&&/\s/u.test(sourceText[end-1]))end--;
  return {sourceStart:start,sourceEnd:end};
};
const classicPlanCandidate=(plan,tape)=>({segments:plan.segments.map(segment=>{
  const offset=segment?.sourceEnd;
  const unit=tape.units.find(unit=>unit.end===offset)||tape.units.find(unit=>unit.start<offset&&unit.end>offset);
  const end=unit?{unitId:unit.id,...(unit.end===offset?{}:{prefix:unit.text.slice(0,offset-unit.start)})}:null;
  return {...segment,end};
})});
const canResumeClassicPlan=(plan,tape,maxDurationSeconds)=>{
  if(plan.sourceText!==tape.sourceText||plan.sceneHeader!==tape.sceneHeader||!Array.isArray(plan.segments))return false;
  const checked=validateScenePlan(classicPlanCandidate(plan,tape),{tape,maxDurationSeconds});
  return checked.ok&&checked.plan.segments.every((segment,index)=>{
    const saved=plan.segments[index];
    return segment.sourceStart===saved.sourceStart&&segment.estimatedSeconds===saved.estimatedSeconds
      &&segment.recommendedDurationSeconds===saved.recommendedDurationSeconds;
  });
};
// Old plan offsets refer to its canonical text before harmless import markers
// were removed. Map those positions to the new tape; repeated lines must retain
// their own paid performances instead of borrowing the first equal string.
const reusablePaidRanges=(run,tape)=>{
  const oldText=run.plan.sourceText,oldTape=buildSceneSourceTape(oldText);
  if(oldTape.sourceText!==tape.sourceText)return [];
  return run.plan.segments.flatMap(segment=>{
    const draft=run.segmentDrafts[segment.id];if(!draft?.prompt?.content)return [];
    const rows=oldTape.sourceMap.filter(row=>row.kind==='text'&&row.originalStart<segment.sourceEnd&&row.originalEnd>segment.sourceStart);
    if(!rows.length)return [];
    const mapped=(row,offset)=>row.sourceStart+oldText.slice(row.originalStart,Math.max(row.originalStart,Math.min(offset,row.originalEnd))).replace(/\r\n?/gu,'\n').length;
    const range=trimmedRange(tape.sourceText,mapped(rows[0],segment.sourceStart),mapped(rows.at(-1),segment.sourceEnd));
    return [{...range,source:tape.sourceText.slice(range.sourceStart,range.sourceEnd),output:draft.prompt.content}];
  });
};

/** A scene transaction: no React closures or credentials belong in its checkpoint. */
export function createQuickGenerationController({getContext,executeText,executeSkill,checkpoints,commitRun,beginRun=null,commitProgress=null,estimateScene=null,groundedTiming=false,editorialPlanning=false,legacyPromptReview=false,maxQualityAttempts=2,cancelRequest=()=>{},onChange=()=>{}}) {
  const contractFor=skill=>legacyPromptReview?identifyPromptContract(skill):'routing-only';
  const runs=new Map(),listeners=new Set(),executions=new Map(),versions=new Map(),saveTails=new Map(),resegments=new Set();
  let disposed=false;
  const emit=()=>{if(disposed)return;onChange();for(const listener of listeners)listener();};
  const persist=async run=>{
    run.updatedAt=new Date().toISOString();run.revision=(run.revision||0)+1;
    const copy=clone(run);
    const tail=(saveTails.get(run.id)||Promise.resolve()).catch(()=>{}).then(()=>checkpoints.save({run:copy}));
    saveTails.set(run.id,tail);await tail;
    if(checkpoints.compactCompleted&&run.phase==='completed'&&runs.get(run.id)===run)runs.set(run.id,completedDirectorReceipt(run));
    emit();
  };
  const assertCurrent=async(run,version)=>{
    if(disposed || versions.get(run.id)!==version)throw error('任务已停止','STOPPED');
    const context=await getContext(run.snapshot);
    if(!context || context.accountId!==run.snapshot.accountId)throw error('账号已切换，任务已暂停','ACCOUNT_CHANGED');
    if(context.project&&!sameDirectorEdition(context.project,run.snapshot))throw error('提示词版本已切换，原版本草稿已保留','STALE');
    const currentRun=context.episode?.activeSceneGenerationRuns?.[run.snapshot.sceneLabel]?.runId;
    if(currentRun&&currentRun!==run.id)throw error('本场已开始新的生成批次，旧任务仅保留在历史中','STALE');
    const original=run.durationRepair?.originalPrompts;
    if(original&&context.episode?.activeQuickScenePlanIds?.[run.snapshot.sceneLabel]!==run.plan?.id&&original.some(row=>context.episode?.prompts?.find(p=>p.id===row.id)?.content!==row.content))throw error('首次提示词已手动修改，原稿和重分进度已保留','STALE');
    if(!context.project || !context.episode || !context.skill || !context.profile)throw error('项目、场景、Skill 或模型已不存在','STALE');
    if(context.permissions?.canGenerate===false || context.project.cloudLocked)throw error('项目已锁定或无权生成','STALE');
    const latest=await createSceneSnapshot({...context,sceneLabel:run.snapshot.sceneLabel,maxDurationSeconds:run.snapshot.maxDurationSeconds,pace:run.snapshot.pace,timingScale:run.snapshot.timingScale});
    if(disposed||versions.get(run.id)!==version)throw error('任务已停止','STOPPED');
    for(const key of ['sourceHash','settingsHash','skillHash','profileHash'])if(latest[key]!==run.snapshot[key])throw error('原文、项目设定、Skill 或模型配置已修改，请重新生成','STALE');
    return context;
  };
  const publishProgress=async(run,version)=>{
    if(!commitProgress||run.durationRepair)return;
    await assertCurrent(run,version);
    const result=await commitProgress(clone(run));
    if(!result?.applied)throw error(result?.conflict||'已生成结果保存失败','STALE');
    await assertCurrent(run,version);
  };
  // Save and show the paid text before quality checks. A later warning must
  // never remove this work from the right pane or cause a paid rewrite.
  const stageResponse=async(run,version,response)=>{
    const labels=run.plan.segments.map(segment=>`${run.snapshot.sceneLabel}-${segment.index}`);
    const parsed=splitWholeScenePromptOutput({output:response.output,expectedLabels:labels,complete:response.complete!==false,includeIncomplete:true,includeDuplicates:true});
    let changed=false;
    for(const segment of run.plan.segments){
      const matches=parsed.prompts.filter(prompt=>prompt.label===labels[segment.index-1]);if(!matches.length)continue;
      // Even a duplicate numbered body must remain visible. Keep both bodies
      // together under the planned card ID and report the numbering problem.
      const item={label:matches[0].label,content:matches.map(p=>p.content).join('\n\n'),complete:matches.every(p=>p.complete!==false)};
      const existing=run.segmentDrafts[segment.id];
      const sameChain=existing?.requestGroupId&&existing.requestGroupId===response.requestGroupId&&existing.responseComplete===false;
      if(existing?.prompt?.content&&existing.generationComplete!==false&&!sameChain&&(!run.recoveringPaidReplies||existing.validated))continue;
      run.segmentDrafts[segment.id]={prompt:{label:item.label,content:item.content},rawContent:item.content,
        validated:false,issues:item.complete===false?[{code:'TRUNCATED_PROMPT',message:'回包未完整，已返回内容先展示，请继续未完成部分'}]:[],
        generationComplete:item.complete!==false&&Boolean(item.content.split('\n').slice(1).join('\n').trim()),requestGroupId:response.requestGroupId,responseComplete:response.complete!==false};
      changed=true;
    }
    if(changed){await persist(run);await publishProgress(run,version);}
    return parsed;
  };
  const request=async(run,version,kind,payload)=>{
    if(run.pauseRequested)throw error('已保存当前进度，任务已暂停','PAUSED');
    await assertCurrent(run,version);
    const taskId=`director-quick-${run.id}-${kind}-${uid()}`;
    if(kind==='skill'&&run.durationRepair){
      if(run.durationRepair.skillRequestId)throw error('上次重分请求已开始，保留首次提示词，请人工核对','NEEDS_REVIEW');
      run.durationRepair.skillRequestId=taskId;
    }
    run.pendingRequestId=taskId;await persist(run);
    await assertCurrent(run,version);
    let response;
    try{response=await (kind==='skill'?executeSkill:executeText)({...payload,taskId,snapshot:run.snapshot});}
    catch(e){
      await assertCurrent(run,version);
      if(kind==='skill'&&e.partialText){
        run.wholeSceneResponses||=[];
        run.wholeSceneResponses.push({output:e.partialText,complete:false,planId:run.plan?.id,requestGroupId:payload.requestGroupId,at:new Date().toISOString(),error:e.message});
        run.wholeSceneOutput=e.partialText;
        await persist(run);
        await stageResponse(run,version,run.wholeSceneResponses.at(-1));
      }
      // Only explicit completion recovery gets a bounded larger-output retry.
      // HTTP failures may already have reached a paid provider, even when they
      // return no partial body. The verified pre-forward 429 is handled below
      // the IPC boundary by the gateway admission scheduler.
      const controlFailure=/^(?:STOPPED|PAUSED|ACCOUNT_CHANGED|STALE|FORBIDDEN|UNAUTHORIZED|RATE_LIMITED|ABORT_ERR|SECURITY_SIGNAL_REVOKED)$/.test(e.code||'')||e.name==='AbortError'||[401,403,429].includes(e.status);
      if(controlFailure)throw e;
      const retryable=/输出被截断|只返回了推理过程|没有返回模型正文/i.test(e.message||'');
      if(!retryable||payload.recoveryAttempt||run.durationRepair&&kind==='skill'){e.directorRequestFailure=true;throw e;}
      run.recoveries||=[];run.recoveries.push({kind,message:e.message,partialText:e.partialText||'',at:new Date().toISOString()});
      run.retryMessage='接口未完整返回，正在自动重试本次未完成请求';await persist(run);
      return request(run,version,kind,{...payload,recoveryAttempt:1,maxOutputTokens:32768});
    }
    await assertCurrent(run,version);
    run.pendingRequestId=null;
    run.retryMessage='';
    const value=response?.output ?? response;
    if(typeof value!=='string'||!value.trim()){
      const empty=error(kind==='skill'?'模型未返回提示词正文，请保留当前分段设置后重试':'模型未返回有效规划内容，将使用本机规则继续处理','EMPTY_OUTPUT');
      empty.directorRequestFailure=true;throw empty;
    }
    return value;
  };
  const auditRanges=run=>{
    const segments=run.plan.segments;
    const size=segments.reduce((n,s)=>n+(run.segmentDrafts[s.id]?.prompt?.content.length||0),0)+run.plan.sourceText.length;
    if(size<24000||segments.length<2)return [segments.map(s=>s.index)];
    return segments.slice(1).map((segment,index)=>[segments[index].index,segment.index]);
  };
  const execute=async run=>{
    const version=(versions.get(run.id)||0)+1;versions.set(run.id,version);
    let finalCommitApplied=false;
    try {
      await assertCurrent(run,version);
      if(estimateScene)run.durationEstimateEnabled=true;
      run.reviewIsAdvisory=true;
      if(!legacyPromptReview)run.promptReviewMode='skill';
      const tape=buildSceneSourceTape(run.snapshot.sourceSnapshot);
      const sourceFor=segment=>({text:tape.sourceText.slice(segment.sourceStart,segment.sourceEnd),sourceText:tape.sourceText,sourceStart:segment.sourceStart,sourceEnd:segment.sourceEnd});
      if(editorialPlanning){
        // Keep saved partitions and paid work intact. Only an invalid classic
        // plan with no paid result can return to planning on continuation.
        const hasPaidWork=Object.values(run.segmentDrafts||{}).some(d=>d?.prompt?.content)
          || (run.wholeSceneResponses||[]).some(r=>r?.output?.trim());
        if(run.plan&&!run.plan.editorialBudget&&!hasPaidWork&&!canResumeClassicPlan(run.plan,tape,run.snapshot.maxDurationSeconds)){
          run.previousPlans=[...(run.previousPlans||[]),clone(run.plan)];
          run.nextPlanId=`plan-${run.id}-editorial-${uid()}`;
          run.plan=null;run.lastPlanningOutput='';run.planIssues=[];run.planQualityFailures=0;
        }
        // Do not send old paid partitions through the retired 4-characters/sec
        // recalibrator, including when continuing an earlier failed audit.
        run.processingVersion=PROCESSING_VERSION;
        if(!run.plan){
          const facts=buildEditorialSceneFacts(tape,{pace:run.snapshot.pace});
          const budget=createSceneDurationBudget({facts,pace:run.snapshot.pace,timingScale:run.snapshot.timingScale,maxDurationSeconds:run.snapshot.maxDurationSeconds});
          run.phase='planning';await persist(run);
          let assessment=run.editorialAssessment;
          if(!assessment && (run.durationRepair||budget.targetCount>1 || budget.timingScale===undefined)){
            try{
              const messages=buildEditorialPlanningMessages({snapshot:run.snapshot,tape,facts});
              if(run.durationRepair)messages.push({role:'user',content:`本场精准核验发现表演超载，重分要求至少 ${run.durationRepair.minimumSegments} 段。完整保留所有动作、原话和场次，给出自然转场切点。`});
              const output=await request(run,version,'plan',{messages,maxOutputTokens:4096,profileId:run.snapshot.profileId});
              run.lastPlanningOutput=output;await persist(run);
              try{assessment=parseStructuredJson(output);}catch{assessment={};}
            }catch(e){
              if(!e.directorRequestFailure)throw e;
              await assertCurrent(run,version);
              // The local pace-aware planner already retains all screenplay
              // characters. Optional AI timing must not gate the actual Skill.
              assessment={};run.pendingRequestId=null;
              run.auditWarnings=[...(run.auditWarnings||[]),{code:'PLANNING_UNAVAILABLE',message:'模型估时暂不可用，已按所选节奏在本机完成分段，继续生成提示词。'}];
            }
            run.editorialAssessment=assessment;await persist(run);
          }
          const plan=planEditorialScene({tape,maxDurationSeconds:run.snapshot.maxDurationSeconds,pace:run.snapshot.pace,timingScale:run.snapshot.timingScale,strictModelCap:true,assessment,facts,minimumSegments:run.durationRepair?.minimumSegments});
          if(run.durationRepair&&plan.segments.length<plan.editorialBudget.targetCount)throw error('可用切点不足，已保留首次提示词，请人工重分','NEEDS_REVIEW');
          const planId=run.nextPlanId||`plan-${run.id}`;
          run.plan={...plan,id:planId,sceneLabel:run.snapshot.sceneLabel,pace:run.snapshot.pace,
            sourceHash:run.snapshot.sourceHash,settingsHash:run.snapshot.settingsHash,skillHash:run.snapshot.skillHash,profileHash:run.snapshot.profileHash,
            rulesVersion:run.snapshot.rulesVersion,createdAt:new Date().toISOString(),
            segments:plan.segments.map((s,i)=>({...s,id:`${planId}-segment-${i+1}`,index:i+1}))};
          run.promptIds=plan.segments.map(()=>uid());run.commitKey=run.id;run.planIssues=[];run.lastPlanningOutput='';
          run.planQualityFailures=0;run.wholeSceneQualityFailures=0;run.wholeSceneIssues=[];
          if(run.auditWarnings?.some(w=>w.code==='PLANNING_UNAVAILABLE'))run.plan.planningWarnings.push(...run.auditWarnings.filter(w=>w.code==='PLANNING_UNAVAILABLE'));
          await persist(run);
        }
      }
      // Older failed checkpoints often contain valid paid output rejected by
      // the former cast/OS parser. Recheck it locally before spending again.
      if(!editorialPlanning&&run.processingVersion!==PROCESSING_VERSION){
        const recoveringVersion6=run.processingVersion===6;
        const recoveringVersion7=run.processingVersion===7||run.processingVersion===8;
        const recoveringVersion9=run.processingVersion===9;
        const recoverPaid=recoveringVersion6||recoveringVersion7||recoveringVersion9;
        run.recoveringPaidReplies=recoverPaid;
        const context=await assertCurrent(run,version),contract=contractFor(context.skill);
      run.segmentQualityFailures={};run.wholeSceneQualityFailures=0;run.wholeSceneIssues=[];run.auditRepairIndexes=[];run.auditRepairAttempts={};run.auditWarnings=[];run.checks={audited:false,ranges:{}};
        run.planQualityFailures=0;run.planIssues=[];
        if(groundedTiming&&run.plan){
          const candidate=classicPlanCandidate(run.plan,tape);
          const calibrated=recalibrateScenePlanTimings(candidate,{tape,maxDurationSeconds:run.snapshot.maxDurationSeconds}).candidate;
          const packed=packScenePlan(calibrated,{tape,maxDurationSeconds:run.snapshot.maxDurationSeconds,optimizeUnderfilled:'segment-count'});
          const checked=validateScenePlan(packed.candidate,{tape,maxDurationSeconds:run.snapshot.maxDurationSeconds,groundedTiming:true});
          const paidPartition=validateScenePlan(candidate,{tape,maxDurationSeconds:run.snapshot.maxDurationSeconds,groundedTiming:false});
          // An underfilled but otherwise legal saved clip is a packing
          // preference, not a reason to throw away an existing paid partition.
          const publishedPaidPlan=context.episode.quickScenePlans?.find(plan=>plan.id===run.plan.id);
          const legalPaidPartition=paidPartition.ok||(recoveringVersion7&&publishedPaidPlan&&JSON.stringify(publishedPaidPlan)===JSON.stringify(run.plan)&&paidPartition.issues.every(issue=>issue.code==='UNDERFILLED_SEGMENT'));
          const completePaidDrafts=recoverPaid&&run.plan.sourceText===tape.sourceText&&legalPaidPartition&&run.plan.segments.every(segment=>{
            const draft=run.segmentDrafts[segment.id];
            const speech=getDirectorSegmentTimingFacts({sourceText:tape.sourceText,sourceStart:segment.sourceStart,sourceEnd:segment.sourceEnd});
            const capacity=segment.durationCompression?wholeSceneCompressionLimit(run.snapshot.maxDurationSeconds):effectiveDirectorDurationLimit(run.snapshot.maxDurationSeconds);
            return speech.speechSecondsAt4<=capacity+0.25&&(recoveringVersion7&&Boolean(publishedPaidPlan)||recoveringVersion9&&draft?.prompt?.content&&draft.generationComplete!==false||(draft?.prompt?.content&&validateAndRepairGeneratedSegment({output:draft.prompt.content,expectedLabel:`${run.snapshot.sceneLabel}-${segment.index}`,source:sourceFor(segment),contract,sharedBaseline:run.sharedBaseline}).ok));
          });
          const partitionChanged=checked.ok&&(checked.plan.segments.length!==run.plan.segments.length||checked.plan.segments.some((segment,index)=>segment.sourceStart!==run.plan.segments[index].sourceStart||segment.sourceEnd!==run.plan.segments[index].sourceEnd));
          const compressionChanged=checked.ok&&checked.plan.segments.some((segment,index)=>JSON.stringify(segment.durationCompression||null)!==JSON.stringify(run.plan.segments[index]?.durationCompression||null));
          if(completePaidDrafts){
            // Recent paid plans already have complete legal speech boundaries.
            // Re-estimating shorter actions cannot justify regenerating every
            // paid clip. New scenes still receive the new timing/packing rules.
            run.recoveredPaidPartition=true;
          }else if(!checked.ok||partitionChanged||compressionChanged||run.plan.sourceText!==tape.sourceText){
            if(recoverPaid)run.reusablePaidClips=reusablePaidRanges(run,tape);
            run.previousDrafts=[...(run.previousDrafts||[]),...Object.values(run.segmentDrafts).filter(d=>d.prompt?.content)];
            // A partially published plan is immutable. A new source partition
            // needs fresh plan/prompt IDs while preserving its paid history.
            run.nextPlanId=`plan-${run.id}-revised-${uid()}`;
            run.previousPlans=[...(run.previousPlans||[]),clone(run.plan)];
            run.previousWholeSceneResponses=[...(run.previousWholeSceneResponses||[]),...(run.wholeSceneResponses||[])];
            run.wholeSceneResponses=[];run.wholeSceneOutput='';run.processedWholeSceneResponseIndex=-1;run.wholeSceneQualityFailures=0;run.wholeSceneIssues=[];
            run.previousPlan=run.plan;run.plan=null;run.segmentDrafts={};run.promptIds=[];run.sharedBaseline='';run.lastPlanningOutput=recoverPaid&&checked.ok?JSON.stringify(packed.candidate):'';
          }else{
            const published=context.episode.quickScenePlans?.find(plan=>plan.id===run.plan.id);
            // New timing facts alone cannot rewrite a plan already referenced
            // by saved cards. The store rejects differing JSON for that ID.
            run.plan=published?clone(published):{...run.plan,segments:checked.plan.segments.map((segment,i)=>({...segment,id:run.plan.segments[i].id,index:i+1}))};
          }
        }
        let baseline='';
        for(const segment of run.plan?.segments||[]){
          const draft=run.segmentDrafts[segment.id];if(!draft?.prompt?.content)continue;
          const checked=validateAndRepairGeneratedSegment({output:draft.prompt.content,expectedLabel:`${run.snapshot.sceneLabel}-${segment.index}`,source:sourceFor(segment),contract,sharedBaseline:baseline});
          run.segmentDrafts[segment.id]={...draft,prompt:checked.prompt||{...draft.prompt,content:checked.output},baseline:checked.baseline||'',validated:checked.ok,issues:checked.issues||[],localRepairs:checked.repairs};
          if(checked.ok&&!baseline&&checked.baseline)baseline=checked.baseline;
        }
        // A previous repair may have copied the old parser's mistaken dialogue
        // into its latest draft. Revisit paid replies under the corrected
        // source contract, retaining already accepted local cards and IDs.
        if(recoveringVersion7&&run.plan)run.processedWholeSceneResponseIndex=-1;
        run.sharedBaseline=baseline||run.sharedBaseline;run.processingVersion=PROCESSING_VERSION;await persist(run);
        if(recoverPaid&&!run.plan&&!run.lastPlanningOutput&&run.previousPlanningCandidate){
          const calibrated=recalibrateScenePlanTimings(run.previousPlanningCandidate,{tape,maxDurationSeconds:run.snapshot.maxDurationSeconds}).candidate;
          const packed=packScenePlan(calibrated,{tape,maxDurationSeconds:run.snapshot.maxDurationSeconds,optimizeUnderfilled:'segment-count'});
          if(validateScenePlan(packed.candidate,{tape,maxDurationSeconds:run.snapshot.maxDurationSeconds,groundedTiming:true}).ok){run.lastPlanningOutput=JSON.stringify(packed.candidate);await persist(run);}
        }
      }
      if(!run.plan&&!editorialPlanning){
        let issues=run.planIssues||[];
        const acceptPlan=async validated=>{
          run.plan={...validated.plan,id:run.nextPlanId||`plan-${run.id}`,version:1,sceneLabel:run.snapshot.sceneLabel,
            sourceSnapshot:tape.sourceSnapshot,sourceText:tape.sourceText,sceneHeader:tape.sceneHeader,
            sourceHash:run.snapshot.sourceHash,settingsHash:run.snapshot.settingsHash,skillHash:run.snapshot.skillHash,profileHash:run.snapshot.profileHash,
            maxDurationSeconds:run.snapshot.maxDurationSeconds,rulesVersion:1,createdAt:new Date().toISOString(),
            segments:validated.plan.segments.map((s,i)=>({...s,id:`${run.nextPlanId||run.id}-segment-${i+1}`,index:i+1}))};
          run.promptIds=run.plan.segments.map(()=>uid());run.commitKey=run.id;run.lastPlanningOutput='';run.planIssues=[];await persist(run);
        };
        for(let attempt=run.planQualityFailures||0;attempt<maxQualityAttempts;attempt++){
          run.phase='planning';run.planningAttempts=(run.planningAttempts||0)+1;await persist(run);
          const output=run.lastPlanningOutput||await request(run,version,'plan',{messages:buildSegmentationMessages({snapshot:run.snapshot,tape,validationIssues:issues,previousCandidate:run.previousPlanningCandidate}),maxOutputTokens:Math.min(32768,Math.max(8192,tape.units.length*128)),profileId:run.snapshot.profileId});
          run.phase='validating-plan';run.lastPlanningOutput=output;await persist(run);
          let candidate;
          try{candidate=parseScenePlanningJson(output);}catch{issues=[{code:'INVALID_JSON',message:'请只返回完整且有效的 JSON 计划'}];run.lastPlanningOutput='';run.planIssues=issues;run.planQualityFailures=(run.planQualityFailures||0)+1;await persist(run);continue;}
          if(candidate.capacityIssue){
            issues=[{code:'PER_CLIP_CAPACITY',message:'上限只限制每一条视频，整场可以任意长。整场超过上限请按原文顺序拆成多条，并输出 segments 数组；不要因为整场台词总时长超过上限而报容量不足。',evidence:candidate.capacityIssue}];
            run.lastPlanningOutput='';run.planIssues=issues;run.planQualityFailures=(run.planQualityFailures||0)+1;await persist(run);continue;
          }
          if(Array.isArray(candidate?.segments))candidate.segments.forEach(segment=>{if(segment&&typeof segment==='object'&&segment.visualNotes===undefined)segment.visualNotes=[];});
          if(groundedTiming&&Array.isArray(candidate.segments)&&candidate.segments.every(segment=>segment&&typeof segment==='object'&&!Array.isArray(segment))){
            const originalSegmentCount=candidate.segments?.length;
            const calibration=recalibrateScenePlanTimings(candidate,{tape,maxDurationSeconds:run.snapshot.maxDurationSeconds});
            candidate=calibration.candidate;
            if(calibration.changed)run.timingCalibration={version:2,changes:calibration.changes};
            if(candidate.segments?.length!==originalSegmentCount)run.planPacking={version:2,originalSegmentCount,segmentCount:candidate.segments?.length};
            const packed=packScenePlan(candidate,{tape,maxDurationSeconds:run.snapshot.maxDurationSeconds,optimizeUnderfilled:'segment-count'});
            if(packed.changed){run.planPacking={version:1,originalSegmentCount:packed.originalSegmentCount,segmentCount:packed.segmentCount};candidate=packed.candidate;}
          }
          const validated=validateScenePlan(candidate,{tape,maxDurationSeconds:run.snapshot.maxDurationSeconds,groundedTiming});
          if(!validated.ok){issues=validated.issues;run.previousPlanningCandidate=candidate;run.planningHistory=[...(run.planningHistory||[]),{output,issues,at:new Date().toISOString()}].slice(-3);run.lastPlanningOutput='';run.planIssues=issues;run.planQualityFailures=(run.planQualityFailures||0)+1;await persist(run);continue;}
          await acceptPlan(validated);break;
        }
        if(!run.plan&&groundedTiming){
          await assertCurrent(run,version);
          const recovered=recoverScenePlan({tape,maxDurationSeconds:run.snapshot.maxDurationSeconds});
          run.planRecovery={method:recovered.method,estimatedUnknownActions:recovered.estimatedUnknownActions,originalIssues:issues};
          if(recovered.ok)await acceptPlan(recovered);
          else {issues=recovered.issues;run.planIssues=issues;await persist(run);}
        }
        if(!run.plan)throw error(issueMessages(issues)||'分段计划未通过时长与原文核对','NEEDS_REVIEW');
      }
      // When only import formatting/provenance changes, recover exact matching
      // paid ranges under the new immutable plan. Merged or otherwise changed
      // ranges still require whole-scene direction through the original Skill.
      if(run.reusablePaidClips?.length){
        const context=await assertCurrent(run,version),contract=contractFor(context.skill);
        for(const segment of run.plan.segments){
          if(run.segmentDrafts[segment.id]?.validated)continue;
          const source=sourceFor(segment),label=`${run.snapshot.sceneLabel}-${segment.index}`;
          const range=trimmedRange(tape.sourceText,segment.sourceStart,segment.sourceEnd);
          const cachedIndex=run.reusablePaidClips.findIndex(clip=>clip.sourceStart===range.sourceStart&&clip.sourceEnd===range.sourceEnd&&clip.source===tape.sourceText.slice(range.sourceStart,range.sourceEnd));
          const cached=run.reusablePaidClips[cachedIndex];
          if(!cached)continue;
          const output=cached.output.replace(/^\d+-\d+-\d+(?=\s*\n)/u,label);
          const checked=validateAndRepairGeneratedSegment({output,expectedLabel:label,source,contract,sharedBaseline:run.sharedBaseline});
          if(!checked.ok)continue;
          run.segmentDrafts[segment.id]={prompt:checked.prompt,validated:true,issues:[],baseline:checked.baseline||'',localRepairs:checked.repairs,recoveredPaidText:true};
          run.reusablePaidClips.splice(cachedIndex,1);
          if(!run.sharedBaseline&&checked.baseline)run.sharedBaseline=checked.baseline;
        }
        run.reusablePaidClips=[];await persist(run);
      }
      // An interrupted run from this same processing version can already have
      // paid text that needs only deterministic formatting repairs introduced
      // after it was saved. Recover that text before making another request;
      // keep the calibrated plan, accepted clips and their durable IDs intact.
      const recoveryContext=await assertCurrent(run,version);
      const recoveryContract=contractFor(recoveryContext.skill);
      if(!legacyPromptReview){
        const operational=new Set(['PLANNING_UNAVAILABLE','LOCAL_DURATION_ESTIMATE','SCENE_CAPACITY_CALIBRATED']);
        run.auditWarnings=(run.auditWarnings||[]).filter(item=>operational.has(item.code));
        run.wholeSceneIssues=[];
        for(const segment of run.plan.segments){
          const draft=run.segmentDrafts[segment.id];
          if(!draft?.prompt?.content||draft.generationComplete===false)continue;
          const checked=validateAndRepairGeneratedSegment({output:draft.prompt.content,expectedLabel:`${run.snapshot.sceneLabel}-${segment.index}`,contract:'routing-only'});
          draft.validated=checked.ok;
          draft.issues=checked.issues;
          draft.localRepairs=[];
        }
      }
      let recoveredDraft=false;
      for(const segment of run.plan.segments){
        const draft=run.segmentDrafts[segment.id];
        if(draft?.validated||!draft?.prompt?.content||draft.generationComplete===false)continue;
        const checked=validateAndRepairGeneratedSegment({output:draft.prompt.content,expectedLabel:`${run.snapshot.sceneLabel}-${segment.index}`,source:sourceFor(segment),contract:recoveryContract,sharedBaseline:run.sharedBaseline});
        if(!checked.ok&&checked.output===draft.prompt.content)continue;
        run.segmentDrafts[segment.id]={...draft,prompt:checked.prompt||{...draft.prompt,content:checked.output},baseline:checked.baseline||'',validated:checked.ok,issues:checked.issues||[],localRepairs:[...new Set([...(draft.localRepairs||[]),...checked.repairs])]};
        if(checked.ok&&!run.sharedBaseline&&checked.baseline)run.sharedBaseline=checked.baseline;
        recoveredDraft=true;
      }
      if(recoveredDraft)await persist(run);
      while(!run.checks.audited){
        run.phase='generating';await persist(run);
        const context=await assertCurrent(run,version);
        const contract=contractFor(context.skill);
        const consumeResponse=async(response,responseIndex)=>{
          const labels=run.plan.segments.map(segment=>`${run.snapshot.sceneLabel}-${segment.index}`);
          const parsed=await stageResponse(run,version,response);
          const issues=[...parsed.issues];
          for(const segment of run.plan.segments){
            const label=labels[segment.index-1],item=parsed.prompts.find(prompt=>prompt.label===label);
            if(!item)continue;
            const existing=run.segmentDrafts[segment.id];
            const checked=validateAndRepairGeneratedSegment({output:existing?.prompt?.content||item.content,expectedLabel:label,source:sourceFor(segment),contract,sharedBaseline:run.sharedBaseline});
            if(existing?.validated){
              // The accepted local draft is authoritative. Repair calls still
              // rehearse the whole scene; a model's rewritten copy must neither
              // replace this card nor block a correct repair of another card.
              continue;
            }
            run.currentSegmentIndex=segment.index;
            run.segmentDrafts[segment.id]={...existing,prompt:checked.prompt||{label,content:checked.output},baseline:checked.baseline||'',validated:checked.ok,issues:checked.issues||[],localRepairs:checked.repairs};
            if(checked.ok&&!run.sharedBaseline&&checked.baseline)run.sharedBaseline=checked.baseline;
            if(!checked.ok)issues.push(...checked.issues.map(issue=>({...issue,segmentIndex:segment.index})));
            await persist(run);
            await publishProgress(run,version);
          }
          run.wholeSceneIssues=issues;
          run.processedWholeSceneResponseIndex=responseIndex;
          if(run.plan.segments.some(segment=>!run.segmentDrafts[segment.id]?.prompt?.content||run.segmentDrafts[segment.id]?.generationComplete===false))run.wholeSceneQualityFailures=(run.wholeSceneQualityFailures||0)+1;
          await persist(run);
        };
        // A complete API response is written before any split/validation/store
        // work. A crash here can consume that paid response on resume locally.
        for(let index=(run.processedWholeSceneResponseIndex??-1)+1;index<(run.wholeSceneResponses||[]).length;index++){
          const response=run.wholeSceneResponses[index];
          // Once the authoritative cards are all recovered, a later cached
          // repair missing labels cannot undo that complete local result.
          if(run.plan.segments.every(segment=>run.segmentDrafts[segment.id]?.validated&&run.segmentDrafts[segment.id]?.generationComplete!==false)){
            run.wholeSceneIssues=[];run.processedWholeSceneResponseIndex=index;await persist(run);continue;
          }
          // A bounded completion retry belongs to one paid request chain. If
          // its full reply is already cached, do not first lock an earlier
          // truncated draft as accepted text after a crash/restart.
          const superseded=response.complete===false&&response.requestGroupId&&run.wholeSceneResponses.slice(index+1).some(later=>later.complete!==false&&later.planId===response.planId&&later.requestGroupId===response.requestGroupId);
          if(superseded){run.processedWholeSceneResponseIndex=index;await persist(run);continue;}
          if(response.planId===run.plan.id)await consumeResponse(response,index);
          else{run.processedWholeSceneResponseIndex=index;await persist(run);}
        }
        delete run.recoveringPaidReplies;
        const finished=()=>run.plan.segments.every(segment=>run.segmentDrafts[segment.id]?.prompt?.content&&run.segmentDrafts[segment.id]?.generationComplete!==false);
        while(!finished()&&(run.wholeSceneQualityFailures||0)<(run.durationRepair?1:maxQualityAttempts)){
          const validationIssues=[...(run.wholeSceneIssues||[]),...run.plan.segments.flatMap(segment=>(run.segmentDrafts[segment.id]?.issues||[]).map(issue=>({...issue,segmentIndex:segment.index})))];
          const built=buildWholeSceneSkillRequest({snapshot:run.snapshot,tape,plan:run.plan,sharedBaseline:run.sharedBaseline,drafts:run.segmentDrafts,validationIssues,repairAttempt:run.wholeSceneQualityFailures||0});
          run.currentSegmentIndex=null;run.wholeSceneAttempts=(run.wholeSceneAttempts||0)+1;await persist(run);
          const requestGroupId=uid();
          const output=await request(run,version,'skill',{...built,requestGroupId,skillId:run.snapshot.skillId,profileId:run.snapshot.profileId});
          run.wholeSceneResponses||=[];
          run.wholeSceneResponses.push({output,complete:true,planId:run.plan.id,requestGroupId,at:new Date().toISOString()});
          run.wholeSceneOutput=output;await persist(run);
          await consumeResponse(run.wholeSceneResponses.at(-1),run.wholeSceneResponses.length-1);
        }
        if(!finished())throw error(issueMessages(run.wholeSceneIssues)||'整场尚未返回全部提示词，已有内容已展示到右侧','NEEDS_REVIEW');
        run.auditWarnings=quickReviewWarnings({...run,auditWarnings:[]});
        await publishProgress(run,version);
        if(!legacyPromptReview){
          run.checks.audited=true;await persist(run);
          break;
        }
        run.phase='auditing';await persist(run);
        let auditIssue=null;
        for(const range of auditRanges(run)){
          const rangeKey=range.join('-');if(run.checks.ranges[rangeKey])continue;
          const prompts=range.map(index=>run.segmentDrafts[run.plan.segments[index-1].id].prompt);
          const messages=buildSceneAuditMessages({snapshot:run.snapshot,tape,plan:run.plan,prompts,range});
          let result,output;
          try{
            output=await request(run,version,'audit',{messages,profileId:run.snapshot.profileId});
            result=parseSceneAudit(output,{plan:run.plan,range});
            if(!result.ok&&result.issues.every(entry=>entry.code==='INVALID_AUDIT_OUTPUT')){
              run.lastAuditOutput=output;await persist(run);
              output=await request(run,version,'audit',{messages:[...messages,{role:'user',content:`请修正核对输出格式或证据，不改变核对范围。只返回完整JSON：${JSON.stringify(result.issues)}`}],profileId:run.snapshot.profileId});
              result=parseSceneAudit(output,{plan:run.plan,range});
            }
          }catch(e){
            if(!e.directorRequestFailure)throw e;
            await assertCurrent(run,version);run.pendingRequestId=null;
            auditIssue=[...(auditIssue||[]),{code:'AUDIT_UNAVAILABLE',message:'提示词已生成并保存；模型核对暂不可用，请核对本场内容。'}];
            break;
          }
          if(!result.ok){auditIssue=[...(auditIssue||[]),...result.issues];run.lastAuditOutput=output;continue;}
          run.checks.ranges[rangeKey]=true;await persist(run);
        }
        if(auditIssue){
          run.auditWarnings=quickReviewWarnings({...run,auditWarnings:[...run.auditWarnings,...auditIssue]});
          await persist(run);
        }
        run.checks.audited=true;await persist(run);
      }
      const current=()=>assertCurrent(run,version);
      await current();
      const commit=async(final=false)=>{
        run.phase='ready-to-commit';await persist(run);await current();
        const result=await commitRun(clone(run));
        if(!result?.applied)throw error(result?.conflict||'结果与当前项目不一致，已保留草稿','STALE');
        if(final)finalCommitApplied=true;
        await current();
      };
      if(estimateScene){
        if(!run.durationRepair&&!run.durationEstimates)await commit();
        if(run.pauseRequested&&!directorEstimationFinished(run))throw error('已保存提示词，估时尚未完成','PAUSED');
        await estimateDirectorRun({run,estimateScene,persist,assertCurrent:async retryId=>{
          const context=await current();
          if(!retryId||run.durationRepair)return;
          const index=run.plan.segments.findIndex(segment=>run.segmentDrafts[segment.id].prompt.label===retryId);
          const expected=run.segmentDrafts[run.plan.segments[index]?.id]?.prompt.content;
          if(!expected||context.episode.prompts?.find(prompt=>prompt.id===run.promptIds[index])?.content!==expected)throw error('提示词已编辑，保留现稿，请按需重新估时','STALE');
        },commitProgress:()=>publishProgress(run,version)});
      }
      await commit(true);
      run.phase='completed';run.errors=[];run.pendingRequestId=null;
      if(run.durationRepair)delete run.durationRepair.originalCheckpoint;
      await persist(run);
    }catch(e){
      if(versions.get(run.id)!==version)return clone(run);
      run.pendingRequestId=null;
      const repairFailed=run.durationRepair&&!finalCommitApplied&&!['ACCOUNT_CHANGED','PAUSED'].includes(e.code);
      if(repairFailed){
        const {originalCheckpoint,...repair}=run.durationRepair;
        const failedCheckpoint=clone({...run,durationRepair:repair});
        if(originalCheckpoint){
          const revision=run.revision;
          for(const key of Object.keys(run))delete run[key];
          Object.assign(run,originalCheckpoint,{revision});
        }
        run.durationRepair={...repair,failedCheckpoint,error:'重分未完成，已保留首次提示词'};
      }
      if(finalCommitApplied&&run.durationRepair)delete run.durationRepair.originalCheckpoint;
      run.phase=repairFailed||finalCommitApplied?'completed':['ACCOUNT_CHANGED','PAUSED'].includes(e.code)?'paused':e.code==='STALE'?'stale':e.code==='NEEDS_REVIEW'?'needs-review':'failed';
      run.errors=[{message:e.message||'生成失败',code:e.code||'FAILED',partialText:e.partialText||'',at:new Date().toISOString()}];
      try{await persist(run);}catch(saveError){run.errors.push({code:'SAVE_FAILED',message:saveError.message});emit();}
    }
    return clone(run);
  };
  const schedule=run=>{
    if(executions.has(run.id))return executions.get(run.id);
    const busy=[...runs.values()].find(other=>other.id!==run.id&&isQuickRunActive(other)&&snapshotKey(other.snapshot)===snapshotKey(run.snapshot));
    if(busy)return Promise.reject(error('当前场景已有生成任务，请先停止或等待完成','BUSY'));
    run.errors=[];
    const task=execute(run).finally(()=>{if(executions.get(run.id)===task)executions.delete(run.id);});executions.set(run.id,task);return task;
  };
  return {
    subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);},
    get:runId=>runs.has(runId)?clone(runs.get(runId)):null,
    entries:options=>directorRunEntries(runs.values(),options),
    async resegment(runId){
      if(resegments.has(runId)||executions.has(runId))throw error('当前场景已有任务，请等待完成','BUSY');
      resegments.add(runId);
      try{
        let run=runs.get(runId);
        if(run?.storedSummary||!run)run=await checkpoints.load({runId});
        if(!editorialPlanning||run?.kind!=='scene'||run.phase!=='completed'||!run.plan?.segments.length)throw error('当前场景没有已完成的自动分段可重分');
        if(run.durationRepair)throw error('本轮已进行过重分，请核对现有提示词');
        const context=await assertCurrent(run,versions.get(runId));
        const currentPrompts=run.promptIds.map(id=>context.episode.prompts?.find(row=>row.id===id));
        const overloads=currentPrompts.map(row=>row?.durationEstimate).filter(estimate=>estimate?.status==='estimated'&&estimate.needsResegment);
        if(!overloads.length)throw error('当前场景没有已确认超载的提示词');
        const originalPrompts=run.promptIds.map((id,index)=>({id,content:run.segmentDrafts[run.plan.segments[index].id]?.prompt?.content}));
        if(originalPrompts.some((row,index)=>!row.content||currentPrompts[index]?.content!==row.content))throw error('提示词已手动修改，保留现稿，请核对后使用分段工具','STALE');
        const originalCheckpoint=clone(run);
        if(run.snapshot.maxDurationSeconds!==45&&overloads.some(estimate=>estimate.maxDurationSeconds===45)){
          run.snapshot=await createSceneSnapshot({...context,sceneLabel:run.snapshot.sceneLabel,inputText:run.snapshot.sourceSnapshot,
            maxDurationSeconds:45,pace:run.snapshot.pace,timingScale:run.snapshot.timingScale,estimateProfileId:run.snapshot.estimateProfileId});
        }
        run.durationRepair={minimumSegments:run.plan.segments.length+1,originalPrompts,originalPlanId:run.plan.id,originalCheckpoint};
        run.previousPlans=[...(run.previousPlans||[]),clone(run.plan)];
        run.nextPlanId=`plan-${run.id}-duration-repair`;
        Object.assign(run,{phase:'planning',plan:null,segmentDrafts:{},promptIds:[],checks:{audited:false,ranges:{}},pauseRequested:false,
          sharedBaseline:'',lastPlanningOutput:'',editorialAssessment:null,durationEstimates:null,durationEstimatedAt:null,durationEstimateDispatched:false,auditWarnings:[]});
        delete run.durationEstimatesPartial;
        runs.set(runId,run);
        try{await persist(run);}catch(failure){runs.set(runId,originalCheckpoint);emit();throw failure;}
        if(!isQuickRunActive(run))return clone(run);
        return await schedule(run);
      }finally{resegments.delete(runId);}
    },
    async start(sceneRequest,{runId,batchId}={}){
      const snapshot=await createSceneSnapshot(sceneRequest);
      if([...runs.values()].some(r=>isQuickRunActive(r)&&snapshotKey(r.snapshot)===snapshotKey(snapshot)))throw error('当前场景正在生成','BUSY');
      const id=runId||uid();if(runs.has(id))throw error('任务编号已存在','BUSY');
      const run={id,kind:'scene',...(batchId?{batchId}:{}),snapshot,phase:'planning',createdAt:new Date().toISOString(),revision:0,processingVersion:PROCESSING_VERSION,reviewIsAdvisory:true,plan:null,segmentDrafts:{},segmentQualityFailures:{},sharedBaseline:'',checks:{audited:false,ranges:{}},errors:[],promptIds:[],auditRepairIndexes:[]};
      runs.set(run.id,run);
      const initialVersion=versions.get(run.id)||0;
      await persist(run);
      if(disposed||!isQuickRunActive(run)||(versions.get(run.id)||0)!==initialVersion)return clone(run);
      if(beginRun){try{const result=await beginRun(clone(run));if(!result?.applied)throw error(result?.conflict||'新批次准备失败','STALE');}catch(e){run.phase=e.code==='STALE'?'stale':'failed';run.errors=[{code:e.code||'SAVE_FAILED',message:e.message}];await persist(run);return clone(run);}}
      return schedule(run);
    },
    async resume(runId,{profileId,restoreOutput=false}={}){
      let run=runs.get(runId);if(!run||run.storedSummary){run=await checkpoints.load({runId});if(!run)throw error('找不到生成进度');if(run.kind==='manual-scene'||run.kind==='batch')throw error('这是人工分段或整本任务，请从整本任务继续','STALE');runs.set(runId,run);}
      if(profileId&&profileId!==run.snapshot.profileId){
       if(isQuickRunActive(run)||executions.has(runId))throw error('当前场景正在生成','BUSY');
       const context=await getContext({...run.snapshot,profileId});
       if(context?.accountId!==run.snapshot.accountId||context.profile?.id!==profileId||context.permissions?.canGenerate===false)throw error('账号或生成权限已变化','STALE');
       const next=await createSceneSnapshot({...context,sceneLabel:run.snapshot.sceneLabel,maxDurationSeconds:run.snapshot.maxDurationSeconds,pace:run.snapshot.pace,timingScale:run.snapshot.timingScale});
       if(['sourceHash','settingsHash','skillHash'].some(k=>next[k]!==run.snapshot[k]))throw error('原文或设定已变化，保留已有成果','STALE');
       run.profileTransitions=[...(run.profileTransitions||[]),{from:run.snapshot.profileHash,to:next.profileHash,fromProfileId:run.snapshot.profileId,toProfileId:next.profileId,at:Date.now()}];
       run.snapshot={...run.snapshot,profileId:next.profileId,profileHash:next.profileHash};await persist(run);
      }
      run.checks||={audited:false,ranges:{}};run.checks.ranges||={};run.auditRepairIndexes||=[];run.auditRepairAttempts||={};run.auditWarnings||=[];run.segmentQualityFailures||={};
      if(run.phase==='completed'){if(!restoreOutput)return clone(run);const committed=await commitRun(clone(run));if(!committed?.applied)throw error(committed?.conflict||'已完成提示词无法恢复','STALE');return clone(run);}
      run.pauseRequested=false;
      // A user-requested continuation gets a new bounded repair round. Keep
      // accepted paid drafts and fixed IDs; never loop automatically forever.
      if(run.phase==='needs-review'){
        run.repairRounds=(run.repairRounds||0)+1;run.planQualityFailures=0;run.wholeSceneQualityFailures=0;
        for(const [id,draft] of Object.entries(run.segmentDrafts))if(!draft.validated)run.segmentQualityFailures[id]=0;
      }
      return schedule(run);
    },
    async pauseAfterRequest(runId){const run=runs.get(runId);if(!run||!isQuickRunActive(run))return;run.pauseRequested=true;await persist(run);},
    async stop(runId){
      const run=runs.get(runId);if(!run||!isQuickRunActive(run))return;
      if(run.phase==='ready-to-commit'){await executions.get(runId);return;}
      versions.set(runId,(versions.get(runId)||0)+1);
      executions.delete(runId);
      const requestId=run.pendingRequestId;run.phase='paused';run.pendingRequestId=null;
      try{await persist(run);}finally{if(requestId)try{await cancelRequest(requestId);}catch{}}
    },
    async restore(){
      const saved=await checkpoints.list();
      for(const run of saved||[]){if(!run?.id||!run.snapshot||run.kind==='batch'||run.kind==='manual-scene'||runs.has(run.id))continue;
        if(isQuickRunActive(run)){run.phase='paused';run.pendingRequestId=null;}
        run.checks||={audited:false,ranges:{}};run.checks.ranges||={};run.auditRepairIndexes||=[];run.segmentQualityFailures||={};
        runs.set(run.id,run);
      }emit();
    },
    async pauseAll(){await Promise.all([...runs.values()].filter(isQuickRunActive).map(run=>this.stop(run.id)));},
    activate(){disposed=false;},
    dispose(){disposed=true;for(const run of runs.values()){versions.set(run.id,(versions.get(run.id)||0)+1);if(run.pendingRequestId)cancelRequest(run.pendingRequestId);}listeners.clear();},
  };
}
