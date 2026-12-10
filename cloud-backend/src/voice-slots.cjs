const {isDeepStrictEqual} = require('node:util');
const {validProjectObject, projectWriteError} = require('./project-media-policy.cjs');
const {createHash} = require('node:crypto');

const MAX_AUDIO_BYTES = 64 * 1024 * 1024;
const mimeByExtension = Object.freeze({mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',aac:'audio/aac',ogg:'audio/ogg',mp4:'audio/mp4',flac:'audio/flac'});
const error = (status,message) => Object.assign(Error(message),{status});
const keyValid = key => typeof key==='string' && key.length>=1 && key.length<=180 && !/[\x00-\x1f\x7f/\\]/.test(key) && !['__proto__','constructor','prototype'].includes(key);
const uuidValid = id => typeof id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
const cleanString = (value,max) => typeof value==='string' ? value.trim().slice(0,max) : '';
const safeAudioMime = filename => mimeByExtension[/\.(\w+)$/.exec(String(filename||'').toLowerCase())?.[1]];
const legacyNote = /^分镜音频 \[voice:(.+):([^:\[\]\r\n]+)\]$/u;

function voiceIdentity(identity={}) {
  if(!identity || typeof identity!=='object') throw error(400,'人物音色资料无效');
  const name=cleanString(identity.name,130);
  const characterName=cleanString(identity.characterName,130)||name;
  if(!name || /[\r\n\0]/.test(name) || /[\r\n\0]/.test(characterName)) throw error(400,'请填写人物音色名称');
  return {
    name,characterName,ageStage:['default','child','adult','elder'].includes(identity.ageStage)?identity.ageStage:'default',
    manual:identity.manual===true,description:cleanString(identity.description,1800),
    sceneIds:[...new Set((Array.isArray(identity.sceneIds)?identity.sceneIds:[]).slice(0,500).map(value=>cleanString(value,100)).filter(Boolean))],
  };
}
const emptySlot = key => ({key,revision:0,identity:null,candidates:[],adoptedId:null,state:'empty',tombstones:[],decided:false});
const sources = sample => {
 const source=sample.sourceId||'';
 const aliases=/^(?:candidate|legacy|result):(.+)$/.exec(source);
 return [sample.id,sample.sourceId,sample.mediaId,...(aliases?['legacy:'+aliases[1],'candidate:'+aliases[1],'result:'+aliases[1]]:[])].filter(Boolean);
};

function applyVoiceOperation(slot,input) {
  const {operation,candidate,candidateId,expectedRevision,legacyAdopted}=input;
  if(operation!=='candidate' && expectedRevision!==slot.revision) throw error(409,'角色音色已有更新，请核对最新状态后再试');
  const update = patch => ({...slot,...patch,revision:slot.revision+1});
  if(operation==='identity'){
    const identity=voiceIdentity(input.identity);
    return isDeepStrictEqual(identity,slot.identity)?slot:update({identity});
  }
  if(operation==='candidate'){
    if(sources(candidate).some(id=>slot.tombstones.includes(id)))return slot;
    const existing=slot.candidates.find(row=>row.id===candidate.id || row.sourceId&&row.sourceId===candidate.sourceId);
    if(existing)return slot;
    const candidates=[...slot.candidates,{...candidate,order:slot.revision+1,legacyAdopted:legacyAdopted===true}];
    const identity=slot.identity||voiceIdentity(input.identity);
    if(!legacyAdopted||slot.decided)return update({identity,candidates});
    if(slot.state==='conflict'||slot.state==='migrated')return update({identity,candidates,adoptedId:null,state:'conflict'});
    return update({identity,candidates:candidates.filter(row=>!row.historical),adoptedId:candidate.id,state:'migrated'});
  }
  const selected=slot.candidates.find(row=>row.id===candidateId);
  if(!selected)throw error(409,'该样音已不存在，请刷新音色');
  if(operation==='adopt')return update({adoptedId:selected.id,state:'confirmed',decided:true});
  if(operation!=='delete')throw error(400,'无效的音色操作');
  const candidates=slot.candidates.filter(row=>row.id!==candidateId);
  const wasAdopted=slot.adoptedId===candidateId;
  const fallback=wasAdopted?candidates.filter(row=>!row.historical||!slot.decided).sort((a,b)=>b.order-a.order||b.id.localeCompare(a.id))[0]:null;
  const adoptedId=wasAdopted?(fallback?.id||null):slot.adoptedId;
  const state=wasAdopted?(adoptedId?'confirmed':'empty'):slot.state;
  return update({candidates,adoptedId,state,decided:true,tombstones:[...new Set([...slot.tombstones,...sources(selected)])],
    ...(selected.objectKey ? {retainedObjectKeys:[...new Set([...(slot.retainedObjectKeys||[]),selected.objectKey])]} : {})});
}

function legacyVoiceProjection(projectId, stored, media, sharedProfiles={}) {
  const slots=new Map(stored.map(slot=>[slot.key,slot]));
  const groups=new Map(), unclaimed=[], legacyReferences=[];
  const provenAdoptions=new Map();
  for(const [key,profile] of Object.entries(sharedProfiles||{})){
    if(!keyValid(key))continue;
    const sample=profile?.confirmed;
    const item=sample?.mediaId&&media.find(row=>row.id===sample.mediaId&&row.project_id===projectId&&row.kind==='audio'
      && validProjectObject(row.object_path,projectId,['audio'])&&row.note==='分镜音频 [voice:'+key+':'+sample.id+']');
    if(item)provenAdoptions.set(key,{id:item.id,profile});
  }
  for(const row of media){
    if(row.kind!=='audio'||row.project_id!==projectId||!validProjectObject(row.object_path,projectId,['audio'])
      || !safeAudioMime(row.filename||row.object_path)||/^参考素材\s/.test(row.note||''))continue;
    const item={id:row.id,mediaId:row.id,projectId,kind:'audio',filename:row.filename||row.object_path.split('/').at(-1),
      mime:safeAudioMime(row.filename||row.object_path),historical:true,order:0};
    const match=legacyNote.exec(row.note||'');
    const key=match?.[1];
    if(!keyValid(key)){ unclaimed.push(item); continue; }
    item.sourceId='legacy:'+match[2];
    item.legacyReferenceId='voice:'+key+':'+match[2];
    legacyReferences.push({key,mediaId:row.id,referenceId:item.legacyReferenceId});
    const group=groups.get(key)||new Map();
    const prior=group.get(row.object_path);
    if(!prior||item.id<prior.id)group.set(row.object_path,item);
    groups.set(key,group);
  }
  for(const [key,group] of groups){
    const existing=slots.get(key);
    if(existing){
      unclaimed.push(...[...group.values()].filter(row=>!sources(row).some(id=>existing.tombstones.includes(id))));
      continue;
    }
    const candidates=[...group.values()];
    const previous=provenAdoptions.get(key);
    const exact=candidates.find(candidate=>candidate.id===previous?.id);
    if(candidates.length!==1&&!exact){unclaimed.push(...candidates);continue;}
    const [characterName,stage]=key.split('::');
    if(key.startsWith('manual:')&&!previous?.profile.manual){unclaimed.push(...candidates);continue;}
    const name=characterName+({child:' · 年幼',elder:' · 老年'}[stage]||'');
    const recovered=previous?.profile.manual||previous?.profile.association;
    slots.set(key,{...emptySlot(key),identity:voiceIdentity({name,characterName,ageStage:stage,...recovered,manual:Boolean(previous?.profile.manual)}),candidates,
      adoptedId:exact?.id||candidates[0].id,state:exact?'confirmed':'historical',decided:Boolean(exact)});
  }
  const assigned=new Set(stored.flatMap(slot=>[...slot.tombstones,...slot.candidates.map(candidate=>candidate.id)]));
  return {slots:[...slots.values()],unclaimed:unclaimed.filter(candidate=>!assigned.has(candidate.id)),legacyReferences};
}
const isReadableProject = project => {
  const status=projectWriteError(project)?.status;
  return status===undefined || status===423;
};
const operationHash = input => createHash('sha256').update(JSON.stringify(input)).digest('hex');

module.exports={voiceIdentity,MAX_AUDIO_BYTES,emptySlot,applyVoiceOperation,legacyVoiceProjection,keyValid,uuidValid,safeAudioMime,error,isReadableProject,operationHash};
