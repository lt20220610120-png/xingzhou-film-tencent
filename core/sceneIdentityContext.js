import {readPromptFoundationIntervals} from './promptFoundation.js';
import {matchFoundationSubjects} from './foundationSubjectMatching.js';
import {bindingImageId} from './adoptedAssetImage.js';

export const isNoReferenceText=text=>/^(?:无|没有|暂无|不需要|无需)[。.!！\s]*$/u.test(text)||/^(?:无|没有|暂无)(?:关键|其他|任何|手持|道具|人物|角色|场景|参考)/u.test(text)||/^(?:不需要|无需)(?:参考|道具|人物|场景)/u.test(text);
export const isNonvisualFoundationText=text=>isNoReferenceText(text)||/(?:未出镜|不出镜|不入镜|无画面|仅声音|电话音|仅提及)/u.test(text);
const sameToken=(text,token)=>text===token||text.startsWith(token)&&/^[（(，,、；;\s]/u.test(text.slice(token.length));
export const lockedIdentityOmission=(needs,match)=>needs.some(n=>n.locked&&!n.cardUid&&n.visibility==='excluded'&&n.category===match.category&&(n.start===match.start||sameToken(n.text,match.token)));
// A role abbreviation may only select one actual identity in this scene. Never
// resolve one of several costumes or two assistants by ordering/model preference.
export function foundationVisualSubjects(prompt,cards){
 const visual=cards.filter(c=>c.detailStatus!=='nonvisual');
 return readPromptFoundationIntervals(prompt).flatMap(interval=>interval.category==='audio'||isNonvisualFoundationText(interval.text)?[]:
  matchFoundationSubjects(interval,visual.filter(card=>card.category===interval.category)).map(({token,text,start,end,anchor,card,candidates})=>({
   token,text,category:interval.category,start,end,anchor,intervalStart:interval.start,intervalEnd:interval.end,
   card,cardUid:card?.uid||null,candidateUids:candidates.map(c=>c.uid),
  })));
}
export function sceneIdentities(snapshot,entry){
 const cards=snapshot.cards.filter(c=>c.sceneIds.includes(entry.sceneId)&&(!c.entryIds||c.entryIds.includes(entry.id)));
 return foundationVisualSubjects(entry.prompt,cards).map(({card,...subject})=>subject);
}
export function reconcileSceneIdentities(snapshot,entry,decision){
 let needs=[...decision.needs];
 for(const match of sceneIdentities(snapshot,entry)){
  if(!match.cardUid)continue;
  const choices=needs.filter(n=>n.cardUid===match.cardUid);
  // Human choices apply to the card; each automatic placement has its own span.
  if(choices.some(n=>n.locked))continue;
  if(lockedIdentityOmission(needs,match)){
   needs=needs.map(n=>n.cardUid===match.cardUid?{...n,visibility:'excluded',imageId:null,reason:'本条已人工确认无需参考图'}:n);
   continue;
  }
  const prior=choices.find(n=>n.start===match.start&&n.end===match.end)||choices.find(n=>n.visibility==='excluded');
  const card=snapshot.cards.find(c=>c.uid===match.cardUid);
  const next={id:prior?.id||'identity:'+match.cardUid+':'+match.start,category:match.category,cardUid:match.cardUid,text:match.text,start:match.start,end:match.end,
   visibility:'visible',reason:prior?.visibility==='visible'?prior.reason:'本条基础设定明确出现，按本场唯一身份关联',imageId:bindingImageId(card,prior),imageSelection:prior?.imageSelection||'asset'};
  needs=needs.filter(n=>n.cardUid||n.locked||n.category!==match.category||n.start!==match.start);
  if(prior)needs=needs.map(n=>n===prior?next:n);
  else needs.push(next);
 }
 return {...decision,needs};
}
