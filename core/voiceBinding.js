import {inlineVoiceAliases,voiceSettingSlots} from './inlineVoiceAliases.js';
import {numberedReferences} from './generationReferences.js';
import {explicitDialogueLines,uniqueDialogueIdentity,nonDialogueVoiceLabel} from './explicitDialogue.js';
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
  const card=cards.find(c=>c.uid===s.voiceUid);if(!card||seen.has(s.voiceUid))throw Error('AI 音色不属于本场或重复');seen.add(s.voiceUid);
  if(typeof s.evidence!=='string'||!s.evidence.trim()||!String(evidenceSource||entry.prompt).includes(s.evidence))throw Error('音色关联缺少逐字原文依据');
  if(s.kind!=='dialogue'||nonDialogueVoiceLabel.test(s.evidence.split(/[：:]/)[0]))throw Error('音色关联只允许正常对白');
  return {voiceUid:s.voiceUid,evidence:s.evidence,kind:'dialogue'};
 });return {...decision,speakers:selected};
}
export function compileVoiceBinding(snapshot,entry,decision,compiled){
 const checked=applyVoiceBinding(snapshot,entry,decision,decision?.speakers),references=[...compiled.references];
 const selected=checked.speakers.map(s=>({...entryVoiceCards(snapshot,entry).find(c=>c.uid===s.voiceUid),evidence:s.evidence}));
 for(const card of selected)if(card.pendingAudio||!card.reference?.url&&!card.reference?.filePath&&!card.reference?.objectKey)throw Error(`${card.name}音色尚未生成并采用`);
 // Explicit voice clauses are identity declarations; reuse the same card for normal/OS clauses.
 for(const slot of voiceSettingSlots(compiled.prompt,entryVoiceCards(snapshot,entry).filter(c=>!c.pendingAudio&&(c.reference?.url||c.reference?.filePath||c.reference?.objectKey))))if(!selected.some(c=>c.uid===slot.card.uid))selected.push(slot.card);
 for(const c of selected)if(!references.some(r=>r.id===c.reference.id))references.push({...c.reference,kind:'audio',characterName:c.name});
 const aliases=new Map(numberedReferences(references).map(r=>[r.id,r.alias]));
 const prompt=inlineVoiceAliases(compiled.prompt,selected.map(c=>({...c,alias:aliases.get(c.reference.id)})));
 return {...compiled,prompt,references};
}
