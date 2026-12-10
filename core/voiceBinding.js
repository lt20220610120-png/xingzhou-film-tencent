import {inlineVoiceAliases,voiceSettingSlots} from './inlineVoiceAliases.js';
import {numberedReferences} from './generationReferences.js';
import {explicitDialogueLines,uniqueDialogueIdentity,nonDialogueVoiceLabel} from './explicitDialogue.js';
import {sameStoryboardAudio} from './storyboardAudioReferences.js';
export const entryVoiceCards=(snapshot,entry)=>(snapshot.voiceCards||[]).filter(v=>v.sceneIds.includes(entry.sceneId)&&(!v.entryIds||v.entryIds.includes(entry.id)));
export const VOICE_BINDING_RULE='另行读取提示词全文的正常对白。图片入镜与讲话分别判断；不能因人物可见、被提及或出现姓名就附音频。排除旁白、画外音、电话画外声、心声/OS/VO。返回 speakers:[{"voiceUid":"本场音色uid","evidence":"含说话人及其正常对白的连续原文","kind":"dialogue"}]。同人物不同年龄阶段必须按本条实际年龄选择对应voiceUid，不把全部年龄音色一起关联。只选实际说话且在voiceCards的人物；尚未采用样音的人物仍须关联身份。无讲话人物为[]。文件名只是身份线索，不代表已听取音频；不确定不猜测。';
export function voiceBindingData(snapshot,entry,{identityOnly=false}={}){return {voiceCards:entryVoiceCards(snapshot,entry).map(v=>({uid:v.uid,name:v.name,characterName:v.characterName||v.name,ageStage:v.ageStage||'default',description:v.description||'',...(identityOnly?{}:{pendingAudio:Boolean(v.pendingAudio)})})),dialogueSource:entry.prompt};}
// Explicit Dxx declarations are already exact per-clip speech decisions. Keep
// those stable when a model omits a speaker; do not infer speech from cast lists.
export function declaredPromptSpeakers(snapshot,entry){
 const cards=entryVoiceCards(snapshot,entry),selected=new Map();
 for(const speech of explicitDialogueLines(entry.prompt,{prompt:true})){
  const card=uniqueDialogueIdentity(cards,speech.name);if(!card)continue;
  selected.set(card.uid,{voiceUid:card.uid,evidence:speech.evidence,kind:'dialogue'});
 }
 return [...selected.values()];
}
// Validate each model suggestion independently. Multiple Dxx lines may refer to
// one identity; an unrelated/stale uid must never discard valid image bindings.
export function reconcilePromptSpeakers(snapshot,entry,speakers){
 const selected=new Map(),issues=[];
 for(const row of Array.isArray(speakers)?speakers:[]){
  try{
   const checked=applyVoiceBinding(snapshot,entry,{},[row]).speakers[0],cards=entryVoiceCards(snapshot,entry);
   if(!explicitDialogueLines(row.evidence).some(line=>uniqueDialogueIdentity(cards,line.name)?.uid===checked.voiceUid))throw Error('音色原文与说话人身份不一致');
   selected.set(checked.voiceUid,checked);
  }
  catch(error){issues.push(error.message);}
 }
 for(const row of declaredPromptSpeakers(snapshot,entry))selected.set(row.voiceUid,row);
 return {speakers:[...selected.values()],voiceWarnings:[...new Set(issues)]};
}
export function applyVoiceBinding(snapshot,entry,decision,speakers,evidenceSource=entry.prompt){
 const cards=entryVoiceCards(snapshot,entry);
 if(!cards.length&&!speakers?.length)return {...decision,speakers:[]};
 if(!Array.isArray(speakers))throw Error('AI 未判断本条讲话人物，请重新分发');
 const seen=new Set();const selected=speakers.map(s=>{
  const card=cards.find(c=>c.uid===s?.voiceUid);if(!card||seen.has(s.voiceUid))throw Error('AI 音色不属于本场或重复');seen.add(s.voiceUid);
  if(typeof s.evidence!=='string'||!s.evidence.trim()||!String(evidenceSource||entry.prompt).includes(s.evidence))throw Error('音色关联缺少逐字原文依据');
  if(s.kind!=='dialogue'||nonDialogueVoiceLabel.test(s.evidence.split(/[：:]/)[0]))throw Error('音色关联只允许正常对白');
  return {voiceUid:s.voiceUid,evidence:s.evidence,kind:'dialogue'};
 });return {...decision,speakers:selected};
}
const playableVoice=card=>!card.pendingAudio&&Boolean(card.reference?.url||card.reference?.filePath||card.reference?.objectKey||card.reference?.projectVoiceMedia&&card.reference?.mediaId);
const waitingAudio=card=>`${card.name}${card.name.endsWith('音色')?'':'音色'}尚未生成并采用`;

export function entryVoiceBindings(snapshot,entry,speakers=[]){
 const selected=Array.isArray(speakers)?speakers.filter(s=>s?.voiceUid):[];
 const cards=entryVoiceCards(snapshot,entry),selectedUids=selected.map(s=>s.voiceUid),ordered=new Map();
 for(const slot of voiceSettingSlots(entry.prompt,cards,{selectedUids})){
  if(!ordered.has(slot.card.uid))ordered.set(slot.card.uid,slot.interval.text);
 }
 for(const speaker of selected)ordered.set(speaker.voiceUid,speaker.evidence);
 return [...ordered].flatMap(([voiceUid,evidence])=>{
  const card=cards.find(c=>c.uid===voiceUid);
  return card?[{voiceUid,evidence,pendingAudio:!playableVoice(card)}]:[];
 });
}

export function compileVoiceBinding(snapshot,entry,decision,compiled,{preview=false}={}){
 const speakers=[],issues=[];
 if(preview){
  for(const row of Array.isArray(decision?.speakers)?decision.speakers:[]){
   try {
    const checked=applyVoiceBinding(snapshot,entry,decision,[row]).speakers[0];
    if(speakers.some(speaker=>speaker.voiceUid===checked.voiceUid))throw Error('AI 音色不属于本场或重复');
    speakers.push(checked);
   }catch(error){issues.push(error.message);}
  }
 }else speakers.push(...applyVoiceBinding(snapshot,entry,decision,decision?.speakers).speakers);
 const cards=entryVoiceCards(snapshot,entry),references=[...compiled.references];
 const voiceBindings=entryVoiceBindings(snapshot,entry,speakers);
 const unresolved=voiceBindings.filter(row=>row.pendingAudio).map(row=>waitingAudio(cards.find(card=>card.uid===row.voiceUid)));
 if(unresolved.length&&!preview)throw Error(unresolved.join('；'));

 const positions=new Map();
 for(const row of voiceBindings.filter(row=>!row.pendingAudio)){
  const card=cards.find(c=>c.uid===row.voiceUid),ref={...card.reference,kind:'audio',characterName:card.characterName||card.name};
  const existing=references.findIndex(item=>sameStoryboardAudio(item,ref));
  positions.set(row.voiceUid,existing<0?references.length:existing);
  if(existing<0)references.push(ref);
 }
 const numbered=numberedReferences(references);
 const aliases=cards.map(card=>({...card,alias:numbered[positions.get(card.uid)]?.alias}));
 const prompt=inlineVoiceAliases(compiled.prompt,aliases,{selectedUids:speakers.map(s=>s.voiceUid)});
 return {...compiled,prompt,references,...(preview?{voiceBindings,pendingMedia:[...new Set([...(compiled.pendingMedia||[]),...issues,...unresolved])]}:{})};
}
