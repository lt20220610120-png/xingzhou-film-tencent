import {projectVoiceRoster, setVoiceCandidate} from './characterVoices.js';
import {subscribeBindingStorage} from './projectBindingCache.js';

const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const denied=error=>/\b(?:401|403)\b|project_access_denied|forbidden|unauthorized|没有.*权限|无权|账号.*切换|登录状态|请先登录|资料目录.*变化/i.test(error?.message||'');
const emptyCloud=()=>({status:'idle',error:'',slots:[],byKey:{},unclaimed:[],legacyReferences:[]});
const scopes=new WeakMap();
const activeStores=new Set();
const clearCloudStores=()=>{for(const store of activeStores)store.invalidate();};
subscribeBindingStorage(clearCloudStores);
if(typeof window!=='undefined')window.addEventListener('xz-auth-ending',clearCloudStores);

export const voiceCandidateSourceId=sample=>sample.sourceResultId?'result:'+sample.sourceResultId:'candidate:'+sample.id;

export function voiceSlotIdentity(character,overrides={}){
 const identity={...character,...overrides};
 const name=Object.hasOwn(overrides,'name')?overrides.name:String(character.name||'').replace(/ · (年幼|成年|老年)$/,'');
 return {name:String(name||'').trim(),
  characterName:String(identity.characterName||identity.name||'').trim(),
  ageStage:identity.ageStage||'default',description:identity.description||'',
  sceneIds:overrides.sceneIds||character.allSpeakingSceneIds||character.speakingSceneIds||character.sceneIds||[],manual:Boolean(identity.manual)};
}

export function cloudVoiceSample(sample,projectId){
 return {...sample,kind:'audio',projectId,mediaId:sample.mediaId||sample.id,projectVoiceMedia:true};
}

const privateVoiceProfile=profile=>Object.fromEntries(
 ['draft','identityDraft','preparationEvidence','sampleOnly','sampleExpansion'].filter(key=>Object.hasOwn(profile,key)).map(key=>[key,profile[key]])
);

function projectProfile(local,slot,projectId){
 const profile=privateVoiceProfile(local||{});
 if(!slot)return profile;
 const candidates=(slot.candidates||[]).map(sample=>cloudVoiceSample(sample,projectId));
 const identity=slot.identity;
 return {...profile,...(identity?identity.manual?{manual:identity}:{association:identity}:{}),
  cloudVoiceSlot:true,cloudVoiceDecided:slot.decided===true,revision:slot.revision,voiceState:slot.state,candidates,confirmed:candidates.find(sample=>sample.id===slot.adoptedId)};
}

export function applyCloudVoiceProfiles(ledger,cloudSnapshot,projectId){
 const local=ledger?.voiceProfiles||{};
 const byKey=cloudSnapshot?.byKey||Object.fromEntries((cloudSnapshot?.slots||[]).map(slot=>[slot.key,slot]));
 const profiles=Object.fromEntries([...new Set([...Object.keys(local),...Object.keys(byKey)])].map(key=>[key,projectProfile(local[key],Object.hasOwn(byKey,key)?byKey[key]:null,projectId)]));
 return {...ledger,voiceProfiles:profiles,cloudVoiceProfiles:true};
}

export function getCloudVoiceStore({api,projectId,accountId=''}){
 let projects=scopes.get(api);
 if(!projects){projects=new Map();scopes.set(api,projects);}
 const scope=JSON.stringify([accountId,projectId]);
 if(projects.has(scope))return projects.get(scope);
 let state=emptyCloud(),readVersion=0,scopeVersion=0,writeVersion=0;
 const listeners=new Set();
 const emit=next=>{state=next;for(const listener of listeners)listener();};
 const visibleSlot=key=>Object.hasOwn(state.byKey,key)?state.byKey[key]:null;
 const assertScope=version=>{if(version!==scopeVersion)throw Error('账号或资料目录已变化，请重新读取云端音色');};
 const commitSlot=(slot,claimedId)=>{
  if(!slot||typeof slot.key!=='string'||!Array.isArray(slot.candidates))throw Error('未收到有效的云端音色登记回执');
  if((visibleSlot(slot.key)?.revision??-1)>slot.revision)return;
  const byKey={...state.byKey,[slot.key]:slot};
  writeVersion++;
  emit({...state,status:'ready',error:'',byKey,slots:Object.values(byKey),unclaimed:state.unclaimed.filter(row=>row.id!==claimedId)});
 };
 const load=async()=>{
  const request=++readVersion,scope=scopeVersion,wrote=writeVersion;
  try{
   const result=await api.collabListVoiceSlots({projectId});
   assertScope(scope);
   if(!Array.isArray(result?.slots)||!Array.isArray(result?.unclaimed))throw Error('未读取到完整的云端音色');
   if(request===readVersion&&wrote===writeVersion){
    const slots=result.slots.map(slot=>(visibleSlot(slot.key)?.revision??-1)>slot.revision?visibleSlot(slot.key):slot);
    emit({status:'ready',error:'',slots,byKey:Object.fromEntries(slots.map(slot=>[slot.key,slot])),unclaimed:result.unclaimed,legacyReferences:result.legacyReferences||[]});
   }
   return state;
  }catch(error){
   if(scope===scopeVersion&&request===readVersion){
    const prior=denied(error)?emptyCloud():state;
    emit({...prior,status:'error',error:error.message});
   }
   throw error;
  }
 };
 const conclusive=error=>denied(error)||/\b(?:400|404|409|423)\b|音色.*更新|音色操作回执冲突|样音.*(?:不存在|归类|删除)|无效|revision conflict/i.test(error?.message||'');
 const store={
  snapshot:()=>state,load,
  subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);},
  invalidate(){scopeVersion++;readVersion++;emit(emptyCloud());},
  async update(key,{operation,candidateId,identity,expectedRevision=visibleSlot(key)?.revision??0}){
   const scope=scopeVersion;
   const request={projectId,key,operation,expectedRevision,operationId:crypto.randomUUID(),
    ...(candidateId?{candidateId}:{}),...(identity?{identity}:{})};
   const send=()=>api.collabUpdateVoiceSlot(request);
   try{
    const result=await send().catch(error=>{
     assertScope(scope);
     if(conclusive(error))throw error;
     return send();
    });
    assertScope(scope);
    commitSlot(result?.slot,operation==='claim'?candidateId:null);
    return result;
   }catch(error){
    if(scope===scopeVersion)await load().catch(()=>{});
    throw error;
   }
  },
  async upload(key,{source,identity,candidateId,sourceId,legacyAdopted=false}){
   const scope=scopeVersion;
   const result=await api.collabVoiceUpload({projectId,key,source,identity,candidateId,sourceId,legacyAdopted});
   assertScope(scope);
   commitSlot(result?.slot);
   return result;
  },
 };
 projects.set(scope,store);
 activeStores.add(store);
 return store;
}

function pendingSourceState(slot,row){
 const sourceIds=new Set([row.candidateId,row.sourceId,row.sample?.id,row.sample?.sourceResultId,
  row.sample?.id&&'legacy:'+row.sample.id,row.sample?.sourceResultId&&'legacy:'+row.sample.sourceResultId].filter(Boolean));
 if(slot?.tombstones?.some(item=>typeof item==='string'?sourceIds.has(item):sourceIds.has(item?.id)||sourceIds.has(item?.sourceId)))return 'deleted';
 if(slot?.candidates?.some(item=>item.id===row.candidateId||item.sourceId===row.sourceId))return 'saved';
 return 'pending';
}

function legacyIdentity(key,profile,character){
 if(character)return voiceSlotIdentity(character,profile.manual||profile.association||{});
 if(!profile.manual&&!profile.association&&!profile.confirmed&&!profile.candidates?.length)return null;
 const [name,ageStage]=key.split('::');
 return voiceSlotIdentity({name,ageStage,manual:Boolean(profile.manual)||key.startsWith('manual:')},profile.manual||profile.association||{});
}

export function getProjectVoiceStore({api,projectId,accountId,localStore,cloud}){
 if(!cloud)return localStore;
 const remote=getCloudVoiceStore({api,projectId,accountId});
 let project,localLedger,cloudSnapshot,projected;
 const snapshot=()=>{
  const local=localStore.snapshot(),cloud=remote.snapshot();
  if(local!==localLedger||cloud!==cloudSnapshot){
   localLedger=local;cloudSnapshot=cloud;projected=applyCloudVoiceProfiles(local,cloud,projectId);
  }
  return projected;
 };
 const migration=()=>{
  if(!project||remote.snapshot().status!=='ready')return [];
  const ledger=localStore.snapshot(),roster=new Map(projectVoiceRoster(project,ledger).characters.map(character=>[character.key,character]));
  const rows=[];
  for(const [key,profile] of Object.entries(ledger.voiceProfiles||{})){
   const slot=remote.snapshot().byKey[key],identity=legacyIdentity(key,profile,roster.get(key));
   const pending={...profile.cloudVoicePending};
   const samples=new Map([...(profile.candidates||[]),profile.confirmed].filter(sample=>sample?.id).map(sample=>[sample.id,sample]));
   for(const sample of samples.values()){
    if(!sample.filePath||!identity)continue;
    const sourceId=voiceCandidateSourceId(sample);
    pending[sourceId]||={sample,identity,candidateId:uuid.test(sample.id)?sample.id:'',sourceId,legacyAdopted:sample.id===profile.confirmed?.id};
   }
   const eligible=Object.values(pending).filter(row=>pendingSourceState(slot,row)==='pending'&&!(profile.deletedVoiceSources||[]).includes(row.sourceId));
   if(eligible.length)rows.push(...eligible.map(row=>({...row,key})));
   else if(!slot&&identity&&(profile.manual||profile.association))rows.push({key,identity});
  }
  return rows;
 };
 const stageAndUpload=async(key,row)=>{
  let receipt;
  await localStore.setVoiceProfile(key,profile=>{
   const pending=profile.cloudVoicePending||{};
   receipt=pending[row.sourceId]||{...row,candidateId:row.candidateId||crypto.randomUUID()};
   return {...profile,cloudVoicePending:{...pending,[row.sourceId]:receipt}};
  });
  try{
   const result=await remote.upload(key,{...receipt,source:receipt.sample});
   const status=pendingSourceState(result.slot,receipt);
   if(status==='pending')throw Error('云端登记回执缺少本条样音');
   await localStore.setVoiceProfile(key,profile=>{
    const pending={...profile.cloudVoicePending};delete pending[row.sourceId];
    return {...profile,cloudVoicePending:pending};
   });
   return status;
  }catch(error){
   throw Error('样音已保存在本机，云端入池待核对。'+error.message,{cause:error});
  }
 };
 return {
  isCloud:true,snapshot,remote,migration,
  subscribe(listener){const a=localStore.subscribe(listener),b=remote.subscribe(listener);return()=>{a();b();};},
  async load(nextProject,assets){project=nextProject;await Promise.all([localStore.load(nextProject,assets),remote.load()]);return snapshot();},
  flush:()=>localStore.flush?.(),update:(...args)=>localStore.update(...args),
  setVoiceProfile(key,reduce){return localStore.setVoiceProfile(key,local=>{
   const profile=projectProfile(local,remote.snapshot().byKey[key],projectId);
   const privateFields=privateVoiceProfile(reduce(profile));
   return {...local,...privateFields};
  });},
  async recordVoiceCandidate(character,sample,settings,allowed){
   let added=false;
   const sourceId=voiceCandidateSourceId(sample);
   const canRecord=profile=>allowed(profile)&&!Object.hasOwn(profile.cloudVoicePending||{},sourceId)&&
    pendingSourceState(remote.snapshot().byKey[character.key],{sourceId,candidateId:sample.id,sample})==='pending';
   if(!canRecord(localStore.snapshot().voiceProfiles?.[character.key]||{}))return false;
   await localStore.setVoiceProfile(character.key,profile=>{
    if(!canRecord(profile))return profile;
    added=true;return setVoiceCandidate(profile,sample,settings);
   });
   return added;
  },
  async addVoiceCandidate(character,sample){
   const sourceId=voiceCandidateSourceId(sample);
   return stageAndUpload(character.key,{sample,sourceId,candidateId:uuid.test(sample.id)?sample.id:'',identity:voiceSlotIdentity(character)});
  },
  saveVoiceIdentity(key,identity,expectedRevision){return remote.update(key,{operation:'identity',identity,expectedRevision});},
  adoptVoiceCandidate(key,candidateId,expectedRevision){return remote.update(key,{operation:'adopt',candidateId,expectedRevision});},
  deleteVoiceCandidate(key,candidateId,expectedRevision){return remote.update(key,{operation:'delete',candidateId,expectedRevision});},
  claimVoiceCandidate(key,candidateId,identity,expectedRevision){return remote.update(key,{operation:'claim',candidateId,identity,expectedRevision});},
  async migrate(nextProject,job={}){
   project=nextProject;
   await remote.load();
   let done=0;const errors=[];
   for(const row of migration()){
    if(job.cancelled)break;
    try{
     if(row.sample){if(await stageAndUpload(row.key,row)==='saved')done++;}
     else{await remote.update(row.key,{operation:'identity',identity:row.identity,expectedRevision:0});done++;}
    }catch(error){errors.push(row.identity.name+'：'+error.message);}
   }
   return {done,errors};
  }
 };
}
