import {storyboardVoiceIdentity,characterVoiceFilename} from './storyboardAudioReferences.js';

export function voiceSlotDisplayName(slot,fallback='') {
 const name=slot?.identity?.name||fallback||slot?.key||'人物';
 const stage={child:'年幼',adult:'成年',elder:'老年'}[slot?.identity?.ageStage];
 return name+(stage&&!name.endsWith(' · '+stage)?' · '+stage:'')+'音色';
}

export function localVoiceSlotView(ledger) {
 const profiles=ledger?.voiceProfiles||{};
 return {local:true,slots:Object.entries(profiles).map(([key,row])=>({
  key,identity:row.association||row.manual||{name:characterVoiceFilename(key).split('::')[0]},
  candidates:(row.candidates||[]).filter(candidate=>candidate.filePath||candidate.url).map(candidate=>({...candidate,mediaId:candidate.id})),
  adoptedId:row.confirmed?.id,
 }))};
}

export function voiceSlotKey(ref,projectId,view) {
 if(ref?.kind!=='audio'||projectId&&[ref.projectId,ref.project_id].some(id=>id&&id!==projectId))return '';
 if(typeof ref.voiceSlotKey==='string'&&ref.voiceSlotKey)return ref.voiceSlotKey;
 const identity=storyboardVoiceIdentity(ref);
 if(view?.local&&identity){
  const key=identity.slice(6,identity.lastIndexOf(':'));
  if(view.slots.some(slot=>slot.key===key))return key;
 }
 const candidates=view?.legacyReferences||[];
 return candidates.find(item=>item.referenceId===identity&&identity||item.mediaId===ref.mediaId||item.mediaId===ref.id)?.key||'';
}

export function portableVoiceSlots(references,projectId,view) {
 return (references||[]).map(ref=>{
  const key=voiceSlotKey(ref,projectId,view);
  if(!key)return ref;
  const {mediaId,objectKey,objectPath,object_path,url,filePath,localPath,voiceReferenceId,projectVoiceMedia,voiceSlotReady,voiceSlotState,...saved}=ref;
  return {...saved,kind:'audio',id:'voice-slot:'+key,voiceSlotKey:key,projectId:projectId||ref.projectId};
 });
}

export function portableVoiceSlotValue(value,projectId,view) {
 const references=portableVoiceSlots(value.references,projectId,view);
 const removed=value.storyboardRemovedReferences;
 const baseline=value.storyboardReferenceBaseline;
 const normalizedKey=key=>{
  if(typeof key!=='string'||!key.startsWith('audio:voice:'))return key;
  const stable=voiceSlotKey({kind:'audio',id:key.slice(6)},projectId,view);
  return stable?'audio:voice-slot:'+stable:key;
 };
 return {...value,references,
  ...(removed?{storyboardRemovedReferences:portableVoiceSlots(removed,projectId,view)}:{}),
  ...(baseline?.references?{storyboardReferenceBaseline:{...baseline,references:portableVoiceSlots(baseline.references,projectId,view)}}:{}),
  ...(Array.isArray(value.autoReferenceExclusions)?{autoReferenceExclusions:[...new Set(value.autoReferenceExclusions.map(normalizedKey))]}:{}),
  ...(Array.isArray(value.autoReferenceOrder)?{autoReferenceOrder:value.autoReferenceOrder.map(row=>({...row,key:normalizedKey(row.key)}))}:{}),
 };
}
export function projectCurrentVoiceSlots(references,projectId,view) {
 const slots=new Map((view?.slots||[]).map(item=>[item.key,item]));
 return portableVoiceSlots(references,projectId,view).map(ref=>{
  const key=voiceSlotKey(ref,projectId,view);
  if(!key)return ref;
  const slot=slots.get(key);
  const candidate=slot?.candidates.find(row=>row.id===slot.adoptedId);
  const name=slot?.identity?.name?voiceSlotDisplayName(slot):ref.name||key+'音色';
  return {...ref,name,filename:characterVoiceFilename(name,candidate?.filename),voiceSlotReady:Boolean(candidate),
   voiceSlotState:slot?.state||'empty',...(candidate?{mediaId:candidate.mediaId||candidate.id,projectVoiceMedia:!view?.local,kind:'audio',mime:candidate.mime,
    ...(candidate.filePath?{filePath:candidate.filePath}:view?.local&&candidate.url?{url:candidate.url}:{})}:{})};
 });
}

export function assertReadyVoiceSlots(references) {
 const empty=(references||[]).filter(ref=>ref.voiceSlotKey&&ref.voiceSlotReady!==true);
 if(empty.length)throw Object.assign(Error('请先在「音色」上传并采用：'+[...new Set(empty.map(ref=>ref.name||ref.voiceSlotKey))].join('、')),{code:'VOICE_SLOT_EMPTY'});
}
