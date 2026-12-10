import {projectReferenceCandidates,generationReferenceKey} from './automaticReferences.js';
import {isProjectGenerationReference,numberedReferences,projectAudioReferences} from './generationReferences.js';
import {sameAssetImageSlot} from './assetImageSlot.js';
import {assetHasAdoptedImage} from './assetReferencePolicy.js';
import {sameStoryboardAudio,storyboardVoiceIdentity} from './storyboardAudioReferences.js';
import {readPromptFoundationIntervals} from './promptFoundation.js';
import {matchFoundationSubjects} from './foundationSubjectMatching.js';
import {applyFoundationVoiceTags,matchFoundationVoiceSubjects} from './inlineVoiceAliases.js';

const sameReference=(a,b)=>generationReferenceKey(a)===generationReferenceKey(b)||sameAssetImageSlot(a,b)||sameStoryboardAudio(a,b);
const canAdd=ref=>!ref.pendingAudio&&ref.adoptedImageReady!==false;

// Scene inventory deliberately ignores per-prompt decisions and exclusions.
// Use adopted images/voices only; an episode-wide upload is not a scene link.
export function storyboardSceneReferences({assets=[],media=[],binding,projectId,episode,scene,includeUnavailable=false,voiceView}){
 if(!/^\d+-\d+$/.test(String(scene))||Number(String(scene).split('-')[0])!==Number(episode))return [];
 const snapshot=binding?.currentSnapshot||binding?.snapshot;
 const cards=(snapshot?.cards||[]).filter(c=>c.sceneIds?.includes(scene));
 const scoped=assets.filter(a=>(!a.projectId||a.projectId===projectId)&&(!a.project_id||a.project_id===projectId)&&(a.sceneIds?.includes(scene)||cards.some(c=>c.assetId===a.id)));
 const linkedAssets=scoped.map(a=>({...a,sceneIds:[scene]}));
 const sceneMedia=media.filter(m=>m.scene&&(String(m.scene)===scene||String(m.scene)===scene.split('-')[1]));
 const candidates=projectReferenceCandidates(linkedAssets,sceneMedia,projectId,episode,scene,{assetImageSlots:true,includeEmptyAssetSlots:includeUnavailable});
 const voiceCards=(snapshot?.voiceCards||[]).filter(c=>c.sceneIds?.includes(scene));
 const adoptedVoices=projectAudioReferences(media,voiceCards.map(c=>({...c,reference:c.reference&&{...c.reference,kind:'audio',name:c.reference.name||c.name}})),projectId,[],voiceView);
 const voices=voiceCards.flatMap(card=>{
  const ref=card.reference&&adoptedVoices.find(r=>r.id===card.reference.id&&(r.adoptedVoice||r.historicalVoice));
  if(!includeUnavailable&&!ref)return [];
  return [{...card.reference,...ref,id:card.reference?.id||card.uid,kind:'audio',name:ref?.name||card.reference?.name||card.name,
   characterName:card.characterName||card.name,ageStage:card.ageStage,description:card.description,...(!ref?{pendingAudio:true}:{})}];
 });
 const inventory=candidates.filter(ref=>!voices.some(voice=>sameStoryboardAudio(ref,voice))).map(ref=>{
  const asset=ref.assetImageSlot&&linkedAssets.find(row=>row.id===ref.assetId);
  return asset&&!assetHasAdoptedImage(asset)?{...ref,adoptedImageReady:false}:ref;
 });
 return [...new Map([...inventory,...voices].filter(r=>isProjectGenerationReference(r,projectId)&&(r.assetImageSlot||r.url||r.filePath||r.objectKey||r.voiceSlotKey||r.pendingAudio)).map(r=>[generationReferenceKey(r),r])).values()];
}

function foundationMatches(value,references){
 const current=value.references||[],pool=[];
 for(const ref of [...current,...references,...(value.storyboardRemovedReferences||[])]){
  if(!pool.some(other=>sameReference(other,ref)))pool.push(ref);
 }
 return readPromptFoundationIntervals(value.prompt).flatMap(interval=>{
  const matches=interval.category==='audio'?matchFoundationVoiceSubjects(interval,pool).map(row=>({...row,card:row.matchedCards[0]||null})):matchFoundationSubjects(interval,pool);
  return matches.map(subject=>({...subject,interval}));
 });
}

function exclusionCheck(value){
 const excluded=new Set(value.autoReferenceExclusions||[]);
 const removed=value.storyboardRemovedReferences||[];
 const voiceRole=ref=>ref.voiceSlotKey?'voice:'+ref.voiceSlotKey:storyboardVoiceIdentity(ref).split(':').slice(0,-1).join(':');
 const removedVoiceRoles=new Set([
  ...removed.map(voiceRole),
  ...[...excluded].filter(key=>key.startsWith('audio:voice:')).map(key=>voiceRole({id:key.slice('audio:'.length)})),
 ].filter(Boolean));
 return ref=>excluded.has(generationReferenceKey(ref))||Boolean(ref.assetId&&excluded.has('image:'+ref.assetId))
  ||removedVoiceRoles.has(voiceRole(ref))||removed.some(old=>sameReference(old,ref));
}

const materialNames={character:'人物卡',scene:'场景卡',prop:'道具',audio:'音色'};
export function storyboardFoundationIssues(value,references){
 const excluded=exclusionCheck(value);
 const issues=foundationMatches(value,references).flatMap(({interval,card,candidates,text,token})=>{
  const name=token||text,label=materialNames[interval.category];
  if(card&&excluded(card)||!card&&candidates.length&&candidates.every(excluded))return [];
  if(!card)return [candidates.length?`${label}待选：${name}`:`缺少${label}：${name}`];
  if(card.pendingAudio)return [`${name}已关联音色身份，暂无可发送样音`];
  if(card.adoptedImageReady===false)return [`${name}尚未采用图片`];
  return [];
 });
 return [...new Set(issues)];
}

function fillReferences(value,references,{scene}={}){
 const current=value.references||[],matches=foundationMatches(value,references),excluded=exclusionCheck(value);
 const additions=scene?references:matches.map(row=>row.card).filter(Boolean);
 const combined=[...current];
 for(const ref of additions){
  if(canAdd(ref)&&!excluded(ref)&&!combined.some(old=>sameReference(old,ref)))combined.push(ref);
 }
 const numbered=numberedReferences(combined);
 const tags=[],voices=[];
 for(const {interval,card,anchor} of matches){
  if(!card)continue;
  const ref=numbered.find(row=>sameReference(row,card));
  if(!ref)continue;
  if(interval.category==='audio'){
   voices.push({interval,anchor,aliases:[ref.alias]});
   continue;
  }
  // Keep the user's reference at an occupied subject position. Keep a tag
  // elsewhere in the same visual interval if it already names this reference.
  const next=value.prompt.slice(anchor,interval.end);
  const attached=/^[ \t]*(?:[（(]参考[ \t]*)?@(?:image|图片|图)[1-9]\d*(?!\d)/.test(next);
  const alias=ref.alias.replace(/^@image/,'@(?:image|图片|图)');
  const existing=new RegExp(`${alias}(?!\\d)`).test(interval.text);
  if(!attached&&!existing){
   const placeholder=next.match(/^[（(]参考[ \t]*@[ \t]*[）)]/)?.[0]||'';
   tags.push({anchor,end:anchor+placeholder.length,text:`（参考${ref.alias}）`});
  }
 }
 // Visual labels and audio labels occupy disjoint fields. Apply voice edits
 // with original offsets first, then translate visual offsets through them.
 const voiceEdits=[];
 let prompt=applyFoundationVoiceTags(value.prompt,voices,{onPromptEdit:edit=>voiceEdits.push(edit)});
 for(const {anchor,end,text} of tags.sort((a,b)=>b.anchor-a.anchor)){
  const shift=voiceEdits.reduce((offset,edit)=>edit.end<=offset?offset+edit.text.length-(edit.end-edit.start):offset,anchor)-anchor;
  prompt=prompt.slice(0,anchor+shift)+text+prompt.slice(end+shift);
 }
 if(prompt===(value.prompt||'')&&combined.length===current.length)return value;
 return {...value,prompt,references:combined,referenceBindingMode:'storyboard',bindingIssue:'',...(scene?{storyboardSceneImport:scene}:{}),
  autoReferenceOrder:numbered.map(ref=>({key:generationReferenceKey(ref),alias:ref.alias})),autoReferenceSignature:null};
}

export const importStoryboardSceneReferences=(value,references,scene)=>fillReferences(value,references,{scene});
export const fillStoryboardFoundationReferences=(value,references)=>fillReferences(value,references);
