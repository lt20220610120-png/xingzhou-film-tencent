import {importLegacyArtReview,isReviewCurrent,isSceneVerified,reviewSceneSignature,confirmPublishedUnassigned,hasArtReviewDecisions,hasArtCandidates} from './artReview.js';
import {inspectCollabEpisodes} from './collabEpisodes.js';
import {artWorkflowState} from './artWorkflow.js';
import {createTaskPool} from './asyncTaskPool.js';
import {mergeSharedReviewLedger} from './sharedReviewLedger.js';
import {bindingStorageEpoch,subscribeBindingStorage} from './projectBindingCache.js';

const stores=new Map();
subscribeBindingStorage(()=>stores.clear());
const fullyPublished=record=>Boolean(record?.scenes?.length&&record.scenes.every(scene=>record.published?.[scene.id]?.signature===reviewSceneSignature(scene)));
const hasLocalDraft=record=>hasArtReviewDecisions(record)&&Boolean(record.pending||record.status!=='empty'&&!fullyPublished(record));
const reviewReplyHistory=new Set(['批量补齐信息卡回包','并发逐场模型对应回包','完整模型回包','自动逐场对应回包']);
const recentReplyLimit=24;
const distributionSceneInput=scene=>JSON.stringify([scene?.source,scene?.mappingReady,
 scene?.items.map(item=>[item.id,item.category,item.name,String(item.description||'').slice(0,180),item.detailStatus])]);
function limitReviewReplyHistory(record){
 const history=record?.history;if(!history||history.length<=recentReplyLimit)return record;
 let kept=0;
 // Preserve source-change, manual, conflict and prior-candidate recovery entries.
 const selected=history.toReversed().filter(entry=>!reviewReplyHistory.has(entry?.reason)||kept++<recentReplyLimit).reverse();
 return selected.length===history.length?record:{...record,history:selected};
}
const rejectedReviewRequest=error=>error?.category==='rejected'||[400,409].includes(error?.status)||/核实版本与当前条目不同|本集正文已改变|场次编号或原文已改变|本集已有其他核实修改|核实清单必须保留|资产名称、类别或描述格式不正确|资产清单格式不正确|场景条目必须属于本集资产名单|前集核实版本格式不正确|尚未核实或细节待补齐|本集清单过大|请选择已核实场景|资产 .+ (?:类别相互矛盾|已存在于其他类别)/.test(String(error?.message||error));
const retireRejectedReceipt=(record,error)=>{
 const next={...record,syncError:String(error?.message||error)};
 if(rejectedReviewRequest(error)&&record.cloudReceipt){
  next.failedReceipts=[...(record.failedReceipts||[]),{kind:record.cloudReceipt.kind,writeId:record.cloudReceipt.params.writeId,baseVersion:record.cloudReceipt.params.baseVersion,error:next.syncError,at:Date.now()}].slice(-20);
  delete next.cloudReceipt;delete next.publishRequest;delete next.uploadedWriteId;next.pending=true;
 }
 return next;
};
export function getArtReviewStore({api,projectId,accountId=''}){
 const key=`${accountId}:${projectId}`;
 if(stores.has(key))return stores.get(key);
 const storageEpoch=bindingStorageEpoch();
 const assertScope=()=>{if(storageEpoch!==bindingStorageEpoch())throw Error('资料目录已变化，请重新读取核实清单');};
 let ledger={episodes:{}},loaded=false,episodes=[],chain=Promise.resolve(),dataScope;const listeners=new Set(),sceneChanges=new Map(),cloudLanes=new Map(),cloudPool=createTaskPool(4);
 const notify=()=>listeners.forEach(fn=>{try{fn();}catch{}});
 const enqueue=fn=>{const promise=chain.then(()=>{assertScope();return fn();});chain=promise.catch(()=>{});return promise;};
 // Different episodes overlap network waits. The same episode keeps its receipt
 // and baseVersion in one ordered lane; local checkpoint writes remain atomic.
 const enqueueCloud=(number,fn)=>{const previous=cloudLanes.get(number)||Promise.resolve(),promise=previous.catch(()=>{}).then(()=>cloudPool.run(fn));cloudLanes.set(number,promise);promise.finally(()=>{if(cloudLanes.get(number)===promise)cloudLanes.delete(number);}).catch(()=>{});return promise;};
 const patchRecord=(number,reduce)=>enqueue(()=>persistRecord(number,reduce(structuredClone(ledger.episodes[number]))));
 // Do not expose an edit or cloud acknowledgement until its local checkpoint succeeds.
 const persist=async(next,backgroundOwner)=>{
  try{assertScope();await api.artReviewSaveLocal({projectId,...(accountId?{accountId}:{}),...(dataScope?{dataScope}:{}),data:next});assertScope();}
  catch(error){error.artCheckpointFailure=true;throw error;}
  for(const number of new Set([...Object.keys(ledger.episodes),...Object.keys(next.episodes)])){
   const before=ledger.episodes[number],after=next.episodes[number];
   if(before===after)continue;
   const prior=new Map((before?.scenes||[]).map(scene=>[scene.id,scene]));
   const current=new Map((after?.scenes||[]).map(scene=>[scene.id,scene]));
   for(const id of new Set([...prior.keys(),...current.keys()])){
    if(distributionSceneInput(prior.get(id))===distributionSceneInput(current.get(id)))continue;
    const external=sceneChanges.get(id)?.external||0;
    sceneChanges.set(id,{external:external+(backgroundOwner?0:1),owner:backgroundOwner});
   }
  }
  ledger=next;notify();
 };
 const persistRecord=async(number,record,backgroundOwner)=>{
  const saved=limitReviewReplyHistory(record);
  await persist({...ledger,episodes:{...ledger.episodes,[number]:saved}},backgroundOwner);
  return saved;
 };
 // Confirmed rejections retire their immutable payload; ambiguous network
 // failures retain the receipt and request ID for an idempotent recovery.
 const publishFailure=async(number,error)=>{await patchRecord(number,r=>retireRejectedReceipt(r,error));throw error;};
 const alreadyUploaded=record=>Boolean(!record.pending&&(record.version||0)>0||record.writeId&&record.uploadedWriteId===record.writeId);
 const remoteData=record=>{const data=structuredClone(record);for(const key of ['pending','writeId','syncError','publishRequest','uploadedWriteId','cloudReceipt','failedReceipts','analysisIncomplete'])delete data[key];return data;};
 const acknowledge=(number,receipt,saved)=>patchRecord(number,current=>{
  const unchanged=current.writeId===receipt.draftWriteId;
  // Recover only the cloud version and publication metadata. A newer local draft
  // keeps its descriptions, approvals, generation result and new write ID.
  const next={...current,version:saved.version,lastWriteId:saved.lastWriteId,published:structuredClone(saved.published||{}),managedAssetNames:structuredClone(saved.managedAssetNames||[]),updatedAt:saved.updatedAt,updatedBy:saved.updatedBy};
  for(const key of ['classificationCorrections','publicationWarnings'])if(Array.isArray(saved[key]))next[key]=structuredClone(saved[key]);
  delete next.cloudReceipt;delete next.syncError;
  if(receipt.kind==='save'&&unchanged)next.uploadedWriteId=current.writeId;
  if(receipt.kind==='publish'){
   delete next.publishRequest;delete next.uploadedWriteId;
   if(unchanged){next.pending=false;delete next.writeId;}
  }
  return unchanged?confirmPublishedUnassigned(next):next;
 });
 const resolveReceipt=async number=>{
  const current=ledger.episodes[number],receipt=current.cloudReceipt;if(!receipt)return current;
  let saved;
  try{saved=receipt.kind==='publish'?await api.collabArtReviewPublish({projectId,...(accountId?{accountId}:{}),...receipt.params}):await api.collabArtReviewSave({projectId,...(accountId?{accountId}:{}),...receipt.params});}
  catch(error){return publishFailure(number,error);}
  return acknowledge(number,receipt,saved);
 };
 // Only the episode explicitly selected for publication is uploaded.
 const uploadForPublish=async(number,snapshot,progress=()=>{})=>{
  const recovered=await resolveReceipt(number);
  let r={...structuredClone(snapshot),version:recovered.version};
  if(recovered.writeId===r.writeId&&alreadyUploaded(recovered)||!r.pending&&alreadyUploaded(r))return r;
  if(!r.writeId){r.writeId=crypto.randomUUID();await patchRecord(number,current=>current.writeId?current:{...current,writeId:r.writeId});}
  const receipt={kind:'save',draftWriteId:r.writeId,params:{episodeNumber:Number(number),baseVersion:r.version||0,writeId:r.writeId,data:remoteData(r)}};
  await patchRecord(number,current=>{const next={...current,cloudReceipt:receipt};delete next.syncError;return next;});
  let saved;
  try{progress('uploading');saved=await api.collabArtReviewSave({projectId,...(accountId?{accountId}:{}),...receipt.params});}
  catch(error){return publishFailure(number,error);}
  await acknowledge(number,receipt,saved);
  return {...r,version:saved.version,uploadedWriteId:r.writeId};
 };
 const store={
  snapshot:()=>ledger,
  sceneDistributionChange:id=>sceneChanges.get(id)||{external:0},
  flush:()=>chain,
  subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},
  setVoiceProfile(key,reduce){return enqueue(async()=>{const value=reduce(structuredClone(ledger.voiceProfiles?.[key]??{}));await persist({...ledger,voiceProfiles:{...ledger.voiceProfiles,[key]:value}});return value;});},
  setContext(value){return enqueue(()=>persist({...ledger,scriptContext:structuredClone(value)}));},
  setAnalysisRun(value){return enqueue(()=>persist({...ledger,analysisRun:structuredClone(value)}));},
  setWorkflow(mode){return enqueue(async()=>{if(!['automatic','guided','auto-publish'].includes(mode))throw Error('未知美术分析方式');if(ledger.workflow!==mode)await persist({...ledger,workflow:mode});});},
  async load(project,assets=[]){return enqueue(async()=>{
   let local=ledger;
   if(!loaded){
    const result=await api.artReviewLoadLocal({projectId,...(accountId?{accountId}:{}),includeStorageScope:true});
    assertScope();
    if(result?.dataScope){dataScope=result.dataScope;local=result.ledger;}else local=result;
   }
   const next=mergeSharedReviewLedger(local,project);next.episodes||={};
   for(const [n,p]of Object.entries(project.analysis_progress||{}))if(p.review){
    const local=next.episodes[n];
    // Old pending checkpoints and unpublished results remain local, even when a
    // previous cloud write was acknowledged by a later project refresh.
    if(!local||!hasLocalDraft(local)&&(p.review.version||0)>(local.version||0))next.episodes[n]={...structuredClone(p.review),pending:false};
   }
   const incoming=inspectCollabEpisodes(project.episodes).episodes;
   const missing=incoming.filter(episode=>!next.episodes[episode.episodeNumber]);
   const legacy=missing.length?await api.analysisLoad?.({projectId}):null;
   for(const episode of missing){
    const n=episode.episodeNumber,output=project.analysis_progress?.[n]?.output||legacy?.episodes?.[n]?.outputs?.filter(Boolean).join('\n\n')||'';
    const record=importLegacyArtReview(episode,{output,assets,genre:project.genre});
    next.episodes[n]={...record,pending:record.status!=='empty',...(record.status!=='empty'?{writeId:crypto.randomUUID()}:{})};
   }
   for(const [number,record] of Object.entries(next.episodes)){
    const recovered=record.cloudReceipt&&record.syncError&&rejectedReviewRequest(record.syncError)?retireRejectedReceipt(record,record.syncError):record;
    next.episodes[number]=limitReviewReplyHistory(confirmPublishedUnassigned(recovered));
   }
   if(!loaded||Object.entries(next.episodes).some(([number,record])=>ledger.episodes[number]!==record))await persist(next);
   loaded=true;episodes=incoming;return ledger;
  });},
  update(number,reduce,{diagnostic=false,backgroundOwner}={}){return enqueue(async()=>{
   const current=ledger.episodes[number];if(!current)throw Error('请先读取本集核实清单');
   const next=reduce(structuredClone(current));
   if(JSON.stringify(next)===JSON.stringify(current))return structuredClone(current);
   next.version=current.version||0;
   if(!diagnostic){
    if(hasArtReviewDecisions(next)){next.pending=true;next.writeId=crypto.randomUUID();delete next.syncError;delete next.publishRequest;delete next.uploadedWriteId;}
    else{next.pending=false;delete next.writeId;}
   }
   if(current.cloudReceipt)next.cloudReceipt=structuredClone(current.cloudReceipt);
   return persistRecord(number,next,backgroundOwner);
  });},
  // A bulk approval uses one atomic disk write, not one full ledger write per scene.
  updateMany(changes){return enqueue(async()=>{
   const next={...ledger,episodes:{...ledger.episodes}},results=[];
   for(const {number,reduce}of changes){
    const current=next.episodes[number];if(!current)continue;
    const r=reduce(structuredClone(current));if(JSON.stringify(r)===JSON.stringify(current))continue;r.version=current.version||0;r.pending=true;r.writeId=crypto.randomUUID();delete r.syncError;delete r.publishRequest;delete r.uploadedWriteId;
    if(current.cloudReceipt)r.cloudReceipt=structuredClone(current.cloudReceipt);const saved=limitReviewReplyHistory(r);next.episodes[number]=saved;results.push(saved);
   }
   if(results.length)await persist(next);return results;
  });},
  // Compatibility for old callers: retrying a local checkpoint never uploads it.
  sync(){return enqueue(async()=>{await persist(ledger);return ledger;});},
  publish(number,sceneIds,{onProgress}={}){
   const progress=phase=>{try{onProgress?.(phase);}catch{}};
   // Freeze the exact approved content requested by the user in the local lane.
   const capture=enqueue(()=>{
   const r=ledger.episodes[number];if(!r)throw Error('请先读取本集核实清单');
   if(!isReviewCurrent(r,episodes.find(e=>e.episodeNumber===Number(number))))throw Error(`第 ${number} 集正文已变化，请重新读取本集并核实`);
   if(!Array.isArray(sceneIds)||!sceneIds.length||new Set(sceneIds).size!==sceneIds.length)throw Error('请选择已核实场景');
   for(const id of sceneIds){const scene=r.scenes.find(s=>s.id===id);if(!scene||!isSceneVerified(scene))throw Error(`场景 ${id} 尚未核实或细节待补齐`);}
   // Earlier ledgers are generation references, not publication dependencies.
   return {snapshot:structuredClone(r)};
   });
   capture.catch(()=>{}); // The cloud lane may still be handling an earlier request.
   progress('queued');
   return enqueueCloud(number,async()=>{
   const captured=await capture;let r=captured.snapshot;
   const ids=[...sceneIds].sort();
   progress(ledger.episodes[number]?.cloudReceipt?.kind==='save'?'uploading':'preparing');
   const recovered=await resolveReceipt(number);
   r={...r,version:recovered.version,published:recovered.published};
   if(recovered.writeId===r.writeId){r.publishRequest=recovered.publishRequest;r.uploadedWriteId=recovered.uploadedWriteId;r.pending=recovered.pending;}
   if(!recovered.pending&&r.sourceContent===recovered.sourceContent&&r.scenes.length===recovered.scenes.length&&r.scenes.every(s=>{
    const prior=recovered.scenes.find(v=>v.id===s.id);
    return prior&&reviewSceneSignature(s)===reviewSceneSignature(prior);
   })){r.pending=false;delete r.writeId;delete r.publishRequest;delete r.uploadedWriteId;}
   if(!r.pending&&ids.every(id=>r.published?.[id]?.signature===reviewSceneSignature(r.scenes.find(s=>s.id===id)))){progress('unchanged');return r;}
   let request=r.publishRequest;
   if(!request||JSON.stringify(request.sceneIds)!==JSON.stringify(ids)){
    request={writeId:crypto.randomUUID(),sceneIds:ids,...(alreadyUploaded(r)?{uploadedVersion:r.version}:{})};
    r={...r,writeId:r.writeId||crypto.randomUUID(),publishRequest:request};
    await patchRecord(number,current=>({...current,...(!current.writeId?{writeId:r.writeId}:{}),publishRequest:request}));
   }
   if(request.uploadedVersion===undefined){r=await uploadForPublish(number,r,progress);request={...request,uploadedVersion:r.version};await patchRecord(number,current=>({...current,publishRequest:request}));}
   const receipt={kind:'publish',draftWriteId:r.writeId,params:{episodeNumber:Number(number),baseVersion:request.uploadedVersion,sceneIds:ids,writeId:request.writeId}};
   await patchRecord(number,current=>{const next={...current,pending:true,cloudReceipt:receipt};delete next.syncError;return next;});
   let saved;
   try{progress('publishing');saved=await api.collabArtReviewPublish({projectId,...(accountId?{accountId}:{}),...receipt.params});}
   catch(error){return publishFailure(number,error);}
   const result=await acknowledge(number,receipt,saved);progress('saved');return result;
  });},
  useCloud(number,project){return enqueueCloud(number,()=>enqueue(async()=>{
   const remote=project.analysis_progress?.[number]?.review;if(!remote)throw Error('云端尚无本集核实清单');
   const old=ledger.episodes[number],record={...structuredClone(remote),pending:false,history:[...(remote.history||[]),{reason:'保留同步冲突本地版本',at:Date.now(),previous:structuredClone(old)}]};
   delete record.writeId;delete record.syncError;delete record.publishRequest;delete record.uploadedWriteId;delete record.cloudReceipt;
   await persistRecord(number,record);return ledger;
  }));},
 };
 stores.set(key,store);return store;
}
export function summarizeArtReview(ledger,project){
 const records=Object.entries(ledger.episodes||{}).filter(([,r])=>hasArtCandidates(r)),published=records.filter(([,r])=>!r.pending&&fullyPublished(r)),counted=records.filter(([,r])=>r.status!=='inventory-pending'&&!r.analysisIncomplete),pending=counted.filter(([,r])=>r.pending||!fullyPublished(r));
 return {completed:counted.length,published:published.length,pending:pending.length,pendingEpisodes:pending.map(([n])=>Number(n)),warnings:[...new Set([...(ledger.scriptContext?.summary?.warnings||[]),...(ledger.analysisRun?.notes||[]),...records.flatMap(([,r])=>[...(r.warnings||[]),...(r.publicationWarnings||[]).map(w=>typeof w==='string'?w:w.message).filter(Boolean)])])],syncErrors:records.filter(([,r])=>r.syncError).map(([n,r])=>({episode:Number(n),error:r.syncError})),identityError:project?inspectCollabEpisodes(project.episodes).error:'',stale:project?inspectCollabEpisodes(project.episodes).episodes.filter(e=>!isReviewCurrent(ledger.episodes[e.episodeNumber],e)).length:0,...(project?{workflow:artWorkflowState(ledger,project)}:{})};
}
