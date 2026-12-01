import {bindingSnapshot,bindingHash,bindingProblems,entryBindingSignature,currentEntryBinding,saveDistribution} from './promptArtBinding.js';
import {selectBindingVersion,saveBindingVersion,currentPromptVersionId} from './promptBindingVersions.js';
import {sceneDistributionMessages,sceneDistributionStamp,sceneCards} from './scenePromptDistribution.js';
import {isReviewCurrent,needsArtReviewDetails} from './artReview.js';
import {isArtDetailDeferred} from './artDeferredDetails.js';
import {artFailureScope,artLocalFailure} from './artAnalysisFailure.js';
import {artModelSignal,cancelArtModelJob,getArtModelQueue,readArtModelOutput,requestArtModel} from './artModelQueue.js';
import {createTaskPool} from './asyncTaskPool.js';
import {taskPriority} from './taskPriority.js';
import {analysisEpisodes} from './collabEpisodes.js';
import {storyboardPublicationPayload} from './storyboardPublication.js';
import {automaticEntryAssociation,calibratedEntryAssociation} from './automaticArtAssociation.js';
import {canonicalBindingValue} from './bindingPersistenceIdentity.js';
import {reconcilePromptSpeakers} from './voiceBinding.js';
import {bindingFollowsAdoptedImage,bindingImageId} from './adoptedAssetImage.js';

const pendingAssociation=(message,refresh=false)=>Object.assign(Error(message),{code:'PROMPT_ASSOCIATION_PENDING',refresh});
const sourceIdentity=(state,entry,source)=>JSON.stringify([state.snapshot.directorProjectId,
 state.snapshot.editionId,entry?.id,entry?.label,entry?.episodeId,entry?.sceneId,entry?.prompt,source]);

export function sceneReadyForPromptDistribution(project,ledger,sceneId){
 const number=Number(sceneId.split('-')[0]),episode=analysisEpisodes(project.episodes).find(e=>e.episodeNumber===number),record=ledger.episodes?.[number];
 const scene=record?.scenes.find(s=>s.id===sceneId);
 return Boolean(episode&&isReviewCurrent(record,episode)&&record.status!=='empty'&&record.status!=='inventory-pending'&&scene?.mappingReady&&scene.items.length&&scene.items.every(i=>!needsArtReviewDetails(i)||isArtDetailDeferred(record,i)));
}

export const hasActiveDistributionClaim=attempt=>attempt?.status==='running'&&attempt.startedAt>Date.now()-10*60*1000;

// Media adoption hydrates signatures; only semantic decisions signal a human edit.
const decisionFingerprint=decision=>{if(!decision)return bindingHash(null);const {signature,reuseEvidence,...value}=decision;return JSON.stringify(canonicalBindingValue({...value,needs:value.needs?.map(need=>{
 const {imageId,...rest}=need;return bindingFollowsAdoptedImage(need)?rest:need;
})}));};

export function createPromptDistributionService({api,projectId,accountId,getContext,onSaved,onPublished,concurrency}){
 let context=getContext,publishedListener=onPublished,writer=Promise.resolve(),generation=0,notice='',paused=false,focusedSceneId='',lastCompleted=null,viewVersionEpoch=0;
 // Bound preparation/persistence too. Hundreds of queued entries must not all
 // read, claim and rewrite the complete version archive before the first reply.
 const tasks=new Map(),maintenance=new Set(),listeners=new Set(),modelQueue=getArtModelQueue(api),lane=createTaskPool(concurrency||5);
 const emit=()=>listeners.forEach(fn=>fn());
 const entrySceneId=id=>{const label=context().project.episodes.flatMap(e=>e.prompts||[]).find(p=>p.id===id)?.label,match=/^(\d+)-(\d+)-(\d+)$/.exec(String(label||''));return match?`${Number(match[1])}-${Number(match[2])}`:null;};
 const sceneSource=(ctx,sceneId)=>{const n=Number(String(sceneId).split('-')[0]),record=ctx.ledger?.episodes?.[n];return record?.scenes?.find(s=>s.id===sceneId)?.source||'';};
 modelQueue.subscribe(emit);
 const read=async versionId=>{
  const saved=await api.promptArtLoad({projectId,accountId}),ctx=context();
  if(ctx.project.id!==projectId)throw Error('项目已变化');
  const current=bindingSnapshot(ctx.project,ctx.ledger,ctx.assets||[],saved?.snapshot);
  try{return {saved,ctx,currentSnapshot:current,...selectBindingVersion(current,saved,versionId)};}
  catch(error){if(error.code==='BINDING_VERSION_MISSING')throw pendingAssociation(error.message);throw error;}
 };
 const mutate=(versionId,reduce)=>{
  const task=writer.then(async()=>{
   for(let attempt=0;attempt<4;attempt++){
    const state=await read(versionId),data=reduce(state);
    if(!data)return state.saved;
    try{const next=await api.promptArtSave({projectId,accountId,baseRevision:state.saved?.revision||0,data});onSaved?.(next);emit();return next;}
    catch(error){if(!/另一窗口|记录.*更新/.test(error.message)||attempt===3)throw error;}
   }
  });writer=task.catch(()=>{});return task;
 };
 const service={
  configure(fn,onPublish){if(fn)context=fn;if(onPublish)publishedListener=onPublish;},read,mutate,getContext:()=>context(),
  invalidateVersionSelection(){viewVersionEpoch++;},
  versionFence(){const initial=viewVersionEpoch;return ()=>initial===viewVersionEpoch;},
  focusScene(sceneId=''){focusedSceneId=sceneId;lane.reprioritize();modelQueue.notify();},
  async publishStoryboards(state,entries,options){
   if(!api.collabPatchStoryboard)return;
   const project=await api.collabPatchStoryboard({projectId,ackOnly:true,...storyboardPublicationPayload(state.snapshot,state.decisions,entries,options)});
   if(!project?.publicationReceipt)publishedListener?.(project);
  },
  async withSceneMaintenance(sceneId,fn){
   if(maintenance.has(sceneId))throw Error('本场正在补充，请完成后再试');
   maintenance.add(sceneId);emit();
   try{
    const state=await read(),ids=state.snapshot.entries.filter(e=>e.sceneId===sceneId).map(e=>e.id);
    if(ids.some(id=>tasks.has(id))||Object.values(state.saved?.sceneDistributionAttempts||{}).some(a=>hasActiveDistributionClaim(a)&&ids.some(id=>a.label===state.snapshot.entries.find(e=>e.id===id)?.label)))throw Error('本场正在模型分发，请完成后再补充');
    return await fn();
   }finally{maintenance.delete(sceneId);emit();}
  },
  subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},
  isBusy:id=>tasks.has(id)||maintenance.has(entrySceneId(id)),
  status:()=>{
   const queued=[...tasks].filter(([,t])=>t.phase==='queued').sort((a,b)=>taskPriority(entrySceneId(b[0])===focusedSceneId?6:0,b[1].queuedAt)-taskPriority(entrySceneId(a[0])===focusedSceneId?6:0,a[1].queuedAt)||a[1].queuedAt-b[1].queuedAt);
   return {working:tasks.size>0,entryIds:[...tasks.keys()],entryTasks:Object.fromEntries([...tasks].map(([id,t])=>[id,{phase:t.phase,attempt:t.attempt,queuedAt:t.queuedAt,phaseAt:t.phaseAt,startedAt:t.startedAt,receivedBytes:t.receivedBytes,versionId:t.versionId,...(t.phase==='queued'?{queuePosition:queued.findIndex(([key])=>key===id)+1}:{})}])),notice,paused,lastCompleted,...modelQueue.status(),preparing:[...tasks.values()].filter(t=>t.phase==='preparing').length,saving:[...tasks.values()].filter(t=>t.phase==='saving').length,queued:lane.queued+modelQueue.status().queued};
  },
  resume(){paused=false;emit();},
  async autoAssociate({versionId,sceneId,voiceEnabled=true,confirmedOnly=false,isStopped=()=>false}={}){
   return mutate(versionId,state=>{
    if(isStopped())return null;
    const decisions={...state.decisions},attempts={...state.saved?.sceneDistributionAttempts};let changed=false;
    for(const entry of state.snapshot.entries){
     if(sceneId&&entry.sceneId!==sceneId||!entry.sceneReady||entry.duplicateLabel||tasks.has(entry.id)||maintenance.has(entry.sceneId))continue;
     const record=state.ctx.ledger?.episodes?.[entry.episode],scene=record?.scenes?.find(s=>s.id===entry.sceneId);
     if(!scene?.mappingReady)continue;
     const prior=decisions[entry.id];
     if(prior?.confirmed&&bindingProblems(state.snapshot,entry,prior,{voiceEnabled}).length===0)continue;
     const stamp=sceneDistributionStamp(state.snapshot,entry,scene.source,prior,{voiceEnabled}),attempt=attempts[state.snapshot.versionId+':'+entry.id];
     if(attempt?.pending===true||hasActiveDistributionClaim(attempt)||prior?.origin==='scene-inventory-ai'&&attempt?.status!=='running'&&
      (attempt?.stamp===stamp||prior.signature===currentEntryBinding(state.snapshot,entry).signature))continue;
     const next=automaticEntryAssociation(state.snapshot,entry,prior,{voiceEnabled});
     if(confirmedOnly&&!next.confirmed)continue;
     if(JSON.stringify(next)===JSON.stringify(prior))continue;
     decisions[entry.id]=next;changed=true;
     if(next.confirmed)attempts[state.snapshot.versionId+':'+entry.id]={stamp:sceneDistributionStamp(state.snapshot,entry,scene.source),status:'done',label:entry.label,origin:'automatic'};
    }
    return changed?{...saveBindingVersion(state.saved,state.snapshot,decisions),sceneDistributionAttempts:attempts}:null;
   });
  },
  async refreshEpisodeSpeakers(episode,previousVoiceCards,{versionId,isStopped=()=>false}={}){
   return mutate(versionId,state=>{
    if(isStopped())return null;
    const before={...state.snapshot,voiceCards:previousVoiceCards},decisions={...state.decisions};
    let changed=false;
    for(const entry of state.snapshot.entries){
     if(entry.episode!==episode||tasks.has(entry.id)||hasActiveDistributionClaim(state.saved?.sceneDistributionAttempts?.[state.versionId+':'+entry.id]))continue;
     const prior=decisions[entry.id];
     if(!prior||prior.origin==='rules'||prior.signature!==entryBindingSignature(before,entry))continue;
     const speakers=reconcilePromptSpeakers(state.snapshot,entry,prior.speakers);
     const locked=(prior.speakers||[]).filter(row=>row.locked);
     const next={...prior,...speakers,speakers:[...locked,...speakers.speakers.filter(row=>!locked.some(old=>old.voiceUid===row.voiceUid))],
      signature:currentEntryBinding(state.snapshot,entry).signature};
     if(JSON.stringify(next)===JSON.stringify(prior))continue;
     decisions[entry.id]=saveDistribution(state.snapshot,entry,next);changed=true;
    }
    return changed?saveBindingVersion(state.saved,state.snapshot,decisions):null;
   });
  },
  async stop(){paused=true;generation++;for(const task of tasks.values())if(!task.manual)cancelArtModelJob(api,task);emit();},
  run(entryId,{profile,manual=false,versionId,job={},voiceEnabled=true,backgroundOwner,sceneChange}={}){
   const sceneId=entrySceneId(entryId);
   if(maintenance.has(sceneId))return Promise.reject(pendingAssociation('本场正在补充，请完成后再分发'));
   if(tasks.has(entryId))return tasks.get(entryId).promise;
   if(paused&&!manual)return Promise.reject(pendingAssociation('已暂停自动分发'));
   if(!profile)return Promise.reject(Error('请选择分发模型'));
   const token=generation,viewEpoch=viewVersionEpoch,task={manual,taskIds:[],phase:'queued',attempt:0,queuedAt:Date.now(),phaseAt:Date.now(),versionId};
   const priority=()=>sceneId===focusedSceneId?6:0;
   const phase=value=>{if(task.phase!==value){task.phaseAt=Date.now();task.phase=value;}emit();};
   const stopped=()=>job.cancelled||(!manual&&generation!==token);
   task.promise=(!manual?lane.run:fn=>Promise.resolve().then(fn))(async()=>{
    let selectedId,claimKey,owner,stamp,claimed=false,entryLabel;
    const options={voiceEnabled};
    try{
     if(stopped())throw Error('任务已停止');
     phase('preparing');
     const initial=await read(versionId);
     const initialEntry=initial.snapshot.entries.find(entry=>entry.id===entryId);
     if(!initialEntry||!sceneReadyForPromptDistribution(initial.ctx.project,initial.ctx.ledger,initialEntry.sceneId))
      throw pendingAssociation('场景清单尚未分析完成，请先分析本场清单');
     entryLabel=initialEntry.label;
     selectedId=initial.snapshot.versionId;task.versionId=selectedId;
     claimKey=selectedId+':'+entryId;
     const followedCurrent=selectedId===currentPromptVersionId(initial.currentSnapshot,initial.saved);
     const originalSource=sourceIdentity(initial,initialEntry,sceneSource(initial.ctx,initialEntry.sceneId));
     const originalDecision=decisionFingerprint(initial.decisions[entryId]);
     let savedSelection=initial.saved?.selectedVersionId;
     const externalGuard=(latest,verifyOwner)=>{
      if(stopped())throw Error('任务已停止');
      if(viewEpoch!==viewVersionEpoch||followedCurrent&&currentPromptVersionId(latest.currentSnapshot,latest.saved)!==selectedId||
       savedSelection&&latest.saved?.selectedVersionId&&latest.saved.selectedVersionId!==savedSelection)
       throw pendingAssociation('提示词来源版本已变化，旧分发未应用');
      const entry=latest.snapshot.entries.find(row=>row.id===entryId),source=sceneSource(latest.ctx,entry?.sceneId);
      if(!entry||sourceIdentity(latest,entry,source)!==originalSource)throw pendingAssociation('本条来源已变化，旧分发未应用');
      if(decisionFingerprint(latest.decisions[entryId])!==originalDecision)throw pendingAssociation('分发期间关联已被人工修改，已保留最新选择');
      const running=latest.saved?.sceneDistributionAttempts?.[claimKey];
      if(verifyOwner?running?.owner!==owner:hasActiveDistributionClaim(running))
       throw pendingAssociation('本条分发已由另一窗口接手');
      return {entry,source};
     };
     const attempt=initial.saved?.sceneDistributionAttempts?.[claimKey];
     if(!manual&&!attempt?.pending&&initial.decisions[entryId]?.confirmed&&
      bindingProblems(initial.snapshot,initialEntry,initial.decisions[entryId],options).length===0)return initial.decisions[entryId];
     owner=crypto.randomUUID();
     const freeze=(state,entry,source)=>{
      const previous=state.decisions[entryId],seeded=currentEntryBinding(state.snapshot,entry,previous);
      const seed={...seeded,needs:previous?.signature===seeded.signature?previous.needs:seeded.needs.filter(need=>need.locked),issue:''};
      return {state,entry,source,seed,messages:sceneDistributionMessages(state.snapshot,entry,seed,source,options),change:sceneChange?.(entry.sceneId)};
     };
     let captured;
     const claim=await mutate(selectedId,latest=>{
      const {entry,source}=externalGuard(latest,false);
      captured=freeze(latest,entry,source);
      stamp=sceneDistributionStamp(latest.snapshot,entry,source,captured.seed,options);
      const saved=latest.saved?.snapshot?latest.saved:saveBindingVersion(latest.saved,latest.snapshot,latest.decisions);
      return {...saved,sceneDistributionAttempts:{...saved.sceneDistributionAttempts,
       [claimKey]:{stamp,status:'running',owner,startedAt:Date.now(),label:entryLabel}}};
     });
     claimed=true;savedSelection||=claim?.selectedVersionId;
     for(let replay=0;;replay++){
      const {state,entry,source,seed,messages,change}=captured;
      notice=`${manual?'重新':'自动'}分发 ${entryLabel}`;emit();
      task.attempt=replay+1;phase('waiting');
      const taskId=crypto.randomUUID();task.taskIds.push(taskId);job.taskIds||=[];job.taskIds.push(taskId);
      const cardCount=sceneCards(state.snapshot,entry).length;
      let raw,modelError;
      try{
       const reply=await requestArtModel(api,{...structuredClone(profile),profileId:profile.id,messages,taskId,maxOutputTokens:Math.min(8192,Math.max(4096,512+cardCount*64)),analysisMode:true,resultEnvelope:true},{manual,job,priority,signal:artModelSignal(task),isStopped:stopped,onStart:()=>{task.startedAt=Date.now();task.receivedBytes=0;phase('requesting');},onProgress:status=>{if(stopped())return;if(status.receivedBytes>task.receivedBytes){task.receivedBytes=status.receivedBytes;phase('receiving');}}});
       raw=readArtModelOutput(reply,profile);
      }catch(error){modelError=error;}
      let result;
      phase('saving');
      try{
       await mutate(selectedId,latest=>{
        const {entry:current,source:latestSource}=externalGuard(latest,true);
        const next=freeze(latest,current,latestSource);
        const changed=JSON.stringify(next.messages)!==JSON.stringify(messages);
        if(modelError)throw modelError;
        if(changed){
         const refresh=!manual&&backgroundOwner&&change&&next.change?.owner===backgroundOwner&&next.change.external===change.external;
         throw pendingAssociation(refresh?'场景清单已更新，关联待重新分发':'场景清单已变化，旧分发未应用',Boolean(refresh));
        }
        try{result=calibratedEntryAssociation(state.snapshot,entry,seed,raw,source,options);}
        catch(error){throw artLocalFailure(error);}
        const cards=new Map(latest.snapshot.cards.map(card=>[card.uid,card]));
        const rebased={...result,signature:currentEntryBinding(latest.snapshot,current).signature,
         needs:result.needs.map(need=>({...need,imageId:bindingImageId(cards.get(need.cardUid),need)}))};
        const decisions={...latest.decisions,[entryId]:saveDistribution(latest.snapshot,current,rebased,options)};
        const saved=saveBindingVersion(latest.saved,latest.snapshot,decisions);
        return {...saved,selectedVersionId:latest.saved?.selectedVersionId||saved.selectedVersionId,
         sceneDistributionAttempts:{...latest.saved.sceneDistributionAttempts,[claimKey]:{stamp,status:'done',label:entryLabel}}};
       });
       lastCompleted={label:entryLabel,at:Date.now(),versionId:selectedId};notice=`已分发 ${entryLabel}`;return result;
      }catch(error){
       if(!error.refresh||replay>=2)throw error;
       phase('retrying');
       const latest=await read(selectedId),{entry:current,source:latestSource}=externalGuard(latest,true);
       const next=freeze(latest,current,latestSource);
       if(next.change?.owner!==backgroundOwner||next.change.external!==change.external)
        throw pendingAssociation('场景清单已变化，旧分发未应用');
       captured=next;stamp=sceneDistributionStamp(latest.snapshot,current,latestSource,next.seed,options);
      }
     }
    }catch(error){
     if(claimed)try{await mutate(selectedId,latest=>{
      if(latest.saved?.sceneDistributionAttempts?.[claimKey]?.owner!==owner)return null;
      const current=latest.snapshot.entries.find(e=>e.id===entryId),prior=latest.decisions[entryId];
      const kept=current&&prior?.confirmed&&bindingProblems(latest.snapshot,current,prior,options).length===0;
      const pending=artFailureScope(error,job)!=='blocking'||stopped();
      const status=!pending&&kept?'calibration-failed':'failed';
      return {...latest.saved,sceneDistributionAttempts:{...latest.saved.sceneDistributionAttempts,
       [claimKey]:{stamp,status,...(pending?{pending:true}:{}),label:entryLabel,error:error.message}}};
     });}catch{/* The current owner or the current version may have changed. */}
     notice=error.message;throw error;
    }
   },{priority});
   tasks.set(entryId,task);emit();
   const done=()=>{tasks.delete(entryId);emit();};task.promise.then(done,done);return task.promise;
  }
 };
 return service;
}

const registries=new WeakMap();
export function getPromptDistributionService(options){
 const {api,projectId,accountId}=options;let registry=registries.get(api);if(!registry){registry=new Map();registries.set(api,registry);}
 const key=accountId+':'+projectId;if(!registry.has(key))registry.set(key,createPromptDistributionService(options));
 const service=registry.get(key);if(options.getContext||options.onPublished)service.configure(options.getContext,options.onPublished);return service;
}
