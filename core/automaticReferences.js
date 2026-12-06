import {cleanStoryboardImageTags,normalizeFoundationImageTags} from './foundationImageTags.js';
import {readPromptFoundationIntervals} from './promptFoundation.js';
import {applyFoundationVoiceTags,matchFoundationVoiceSubjects} from './inlineVoiceAliases.js';
import {adoptedAssetImage} from './adoptedAssetImage.js';
import {foundationCandidateVariants,matchFoundationSubjects} from './foundationSubjectMatching.js';
import {assetHasAdoptedImage} from './assetReferencePolicy.js';
import {numberedReferences,isProjectGenerationReference} from './generationReferences.js';
import {referenceForAssetCard} from './assetImageSlot.js';

const ALIAS=/@(image|audio|video|asset-image)\d+(?!\d)/g;
const fieldName={character:'人物',scene:'场景',prop:'道具',audio:'音色'};
const normalizeName=text=>String(text||'').normalize('NFKC').toLowerCase().replace(/q版的/g,'q版').replace(/的/g,'').replace(/[\s【】\[\]（）()·•]/g,'');
export const generationReferenceKey=ref=>`${ref.kind}:${ref.id||ref.filePath||ref.url||ref.name}`;

function localSubjectMatches(interval,pool,excluded) {
 const rows=interval.category==='audio'?matchFoundationVoiceSubjects(interval,pool,{groupUntracked:true}):matchFoundationSubjects(interval,pool);
 return rows.map(row=>{
  // Older projects may have several manually uploaded files of an identical
  // name. Real scene cards, differing outfits, and ambiguous locations stay open.
  const legacyImages=row.candidates.every(ref=>!ref.assetId&&!ref.category)
   &&new Set(row.candidates.flatMap(ref=>foundationCandidateVariants(ref,'character'))).size<=1;
  const candidates=row.matchedCards||(row.card?[row.card]:interval.category==='character'&&legacyImages?row.candidates:[]);
  return {...row,matched:candidates.filter(ref=>!excluded.has(generationReferenceKey(ref)))};
 });
}
function fingerprint(data,version='basic-v3') {
 const text=JSON.stringify(data);let a=2166136261,b=5381;
 for(let i=0;i<text.length;i++){a=Math.imul(a^text.charCodeAt(i),16777619);b=Math.imul(b,33)^text.charCodeAt(i);}
 return `${version}:${text.length}:${a>>>0}:${b>>>0}`;
}
const visibleOrder=(references,allowedKinds)=>numberedReferences(references.filter(r=>allowedKinds.includes(r.kind))).map(r=>({key:generationReferenceKey(r),alias:r.alias}));

export function selectionAfterPromptEdit(selection,{start,end,text}) {
 const move=position=>position<start?position:position>=end?position+text.length-(end-start):start;
 return {...selection,start:move(selection.start),end:move(selection.end)};
}

function replacePromptRange(prompt,start,end,text,onPromptEdit) {
 if(prompt.slice(start,end)===text)return prompt;
 onPromptEdit?.({start,end,text});
 return prompt.slice(0,start)+text+prompt.slice(end);
}
function replacePromptMatches(prompt,pattern,replacement,onPromptEdit) {
 const matches=[...prompt.matchAll(pattern)];
 for(const match of matches.reverse())prompt=replacePromptRange(prompt,match.index,match.index+match[0].length,replacement(match),onPromptEdit);
 return prompt;
}

export function remapGenerationAliases(prompt,before,after,onPromptEdit) {
 const old=new Map(before.map(r=>[r.alias,r.key])),next=new Map(after.map(r=>[r.key,r.alias]));
 let text=replacePromptMatches(String(prompt||''),ALIAS,([alias])=>old.has(alias)?next.get(old.get(alias))||'':alias,onPromptEdit);
 text=replacePromptMatches(text,/[（(]参考[ \t]*[）)]/g,()=>'',onPromptEdit);
 return replacePromptMatches(text,/[（(](参考)[ \t]+(@[^）)]+)[）)]/g,match=>`（${match[1]}${match[2]}）`,onPromptEdit);
}

export function removeGenerationReference(value,key,{allowedKinds=['image','audio','video']}={}) {
 const references=(value.references||[]).filter(r=>generationReferenceKey(r)!==key);
 const before=value.autoReferenceOrder||visibleOrder(value.references||[],allowedKinds),after=visibleOrder(references,allowedKinds);
 return {...value,references,prompt:remapGenerationAliases(value.prompt,before,after),autoReferenceOrder:after,autoReferenceSignature:null,autoReferenceExclusions:[...new Set([...(value.autoReferenceExclusions||[]),key])]};
}

// Persist the signature and identities in each draft. A description edit or a
// manually erased tag is left alone; new names/media/models trigger a new match.
export function matchBasicReferences(value,candidates=value.references||[],{allowedKinds=['image','audio','video'],onPromptEdit}={}) {
 if(value.referenceBindingMode==='confirmed'||value.referenceBindingMode==='pending')return value;
 const originalPrompt=String(value.prompt||''),intervals=readPromptFoundationIntervals(originalPrompt);
 if(!intervals.length&&!value.autoReferenceOrder)return value;
 const swaps=new Map();
 const mappedReferences=(value.references||[]).map(ref=>{
  if(!ref.autoAssetImage||!ref.assetId||ref.kind!=='image')return ref;
  const adopted=candidates.find(c=>c.assetId===ref.assetId&&c.assetAdopted===true&&c.kind==='image');
  if(!adopted||generationReferenceKey(adopted)===generationReferenceKey(ref))return ref;
  swaps.set(generationReferenceKey(ref),generationReferenceKey(adopted));
  return {...adopted,autoAssetImage:true};
 });
 const references=[...new Map(mappedReferences.map(ref=>[generationReferenceKey(ref),ref])).values()];
 const candidateKeys=new Set(candidates.map(generationReferenceKey));
 const pool=[...new Map([...candidates,...references.filter(ref=>!candidateKeys.has(generationReferenceKey(ref)))].map(ref=>[generationReferenceKey(ref),ref])).values()];
 const excluded=new Set(value.autoReferenceExclusions||[]);
 const existingKeys=new Set(references.map(generationReferenceKey));
 const selectable=pool.filter(ref=>{
  if(!allowedKinds.includes(ref.kind))return false;
  if(existingKeys.has(generationReferenceKey(ref)))return true;
  if(ref.assetAdopted===false)return false;
  return !(ref.kind==='image'&&ref.assetId&&references.some(old=>old.assetId===ref.assetId&&old.kind==='image'&&!old.autoAssetImage));
 });
 const intervalsMatched=intervals.map(interval=>localSubjectMatches(interval,selectable,excluded));
 const subjectNames=intervals.flatMap((interval,index)=>intervalsMatched[index].map(row=>[fieldName[interval.category],normalizeName(row.token)]));
 const signature=(refs,version)=>fingerprint([subjectNames,pool.map(r=>[generationReferenceKey(r),r.name,r.filename,r.category,r.assetAdopted]),refs.map(generationReferenceKey),[...excluded].sort(),allowedKinds],version);
 if(value.autoReferenceSignature===signature(references))return cleanStoryboardImageTags(value,{onPromptEdit});
 // Repair cached empty placeholders once on upgrade, without recreating tags
 // the user deliberately erased or changing their existing manual references.
 if([signature(references,'basic-v1'),signature(references,'basic-v2')].includes(value.autoReferenceSignature)&&!intervalsMatched.flat().some(subject=>/^[ \t]*[（(]参考[ \t]*@[ \t]*[）)]/.test(originalPrompt.slice(subject.end))))return {...value,autoReferenceSignature:signature(references)};
 const matches=new Set(intervalsMatched.flatMap(rows=>rows.flatMap(row=>row.matched.map(generationReferenceKey))));
 for(const ref of selectable) {
  const key=generationReferenceKey(ref);
  if(!matches.has(key)||existingKeys.has(key))continue;
  references.push(ref.kind==='image'&&ref.assetId?{...ref,autoAssetImage:true}:ref);
  existingKeys.add(key);
 }
 const after=visibleOrder(references,allowedKinds),aliases=new Map(after.map(row=>[row.key,row.alias]));
 const priorOrder=value.autoReferenceOrder||visibleOrder(value.references||[],allowedKinds);
 const before=[...priorOrder,...visibleOrder(value.references||[],allowedKinds).filter(row=>!priorOrder.some(old=>old.alias===row.alias))].map(row=>({...row,key:swaps.get(row.key)||row.key}));
 let prompt=remapGenerationAliases(originalPrompt,before,after,onPromptEdit);
 // Re-read the same declarations once after aliases have changed their offsets.
 const imageEdits=[],voicePlacements=[];
 for(const interval of readPromptFoundationIntervals(prompt)) {
  for(const subject of localSubjectMatches(interval,selectable,excluded)) {
   const found=subject.matched.map(ref=>aliases.get(generationReferenceKey(ref))).filter(Boolean);
   if(!found.length)continue;
   if(interval.category==='audio'){voicePlacements.push({interval,anchor:subject.anchor,aliases:found});continue;}
   const rest=prompt.slice(subject.anchor,interval.end);
   const group=/^[ \t]*[（(]参考[ \t]*((?:@(?:image|图片|图)\d+[ \t]*)+|@)[）)]/u.exec(rest);
   const direct=!group&&/^(?:[ \t]*@image\d+)+/u.exec(rest);
   const existing=(group?.[1]||direct?.[0]||'').match(/@(?:image|图片|图)\d+/gu)||[];
   const elsewhere=new Set((interval.text.match(/@(?:image|图片|图)\d+/gu)||[]).map(alias=>alias.replace(/@(?:图片|图)/u,'@image')));
   const absent=found.filter(alias=>!elsewhere.has(alias));
   if(!absent.length)continue;
   const tag='（参考'+[...new Set([...existing,...absent])].join(' ')+'）';
   imageEdits.push({start:subject.anchor,end:subject.anchor+(group?.[0].length||direct?.[0].length||0),text:tag});
  }
 }
 // Apply both media kinds on the original offsets from the same read.
 const edits=[...imageEdits];
 applyFoundationVoiceTags(prompt,voicePlacements,{onPromptEdit:edit=>edits.push(edit)});
 for(const {start,end,text} of edits.sort((left,right)=>right.start-left.start))prompt=replacePromptRange(prompt,start,end,text,onPromptEdit);
 prompt=normalizeFoundationImageTags(prompt,references,{onPromptEdit});
 return {...value,prompt,references,autoReferenceOrder:after,autoReferenceSignature:signature(references)};
}
export function projectReferenceCandidates(assets,media,projectId,episode,scene,{assetImageSlots=false,includeEmptyAssetSlots=false}={}) {
 const belongs=asset=>scene&&asset.reviewedSceneIds?.includes(scene)?asset.sceneIds?.includes(scene):scene&&Array.isArray(asset.sceneIds)?asset.sceneIds.includes(scene)||asset.legacySceneIds?.includes(scene)||asset.legacyEpisodes?.includes(Number(episode)):!asset.episodes?.length||asset.episodes.some(n=>Number(n)===Number(episode));
 const scoped=(assets||[]).filter(belongs);
 return [
  ...(assetImageSlots?scoped.filter(a=>assetHasAdoptedImage(a)||includeEmptyAssetSlots&&scene&&(a.sceneIds?.includes(scene)||a.legacySceneIds?.includes(scene))).map(a=>referenceForAssetCard(a,projectId)).filter(r=>r.assetImageSlot):scoped.flatMap(a=>(a.images?.length?a.images:(a.image_url?[{id:a.id,url:a.image_url}]:[])).filter(i=>i.url).map(i=>({id:i.id,imageId:i.id===a.id?'legacy':i.id,projectId,assetId:a.id,url:i.url,kind:'image',name:a.name,displayName:a.displayName,nameAliases:a.nameAliases,filename:i.filename,category:a.category,assetAdopted:!a.images?.length||i.id===adoptedAssetImage(a)?.id})))),
  ...(media||[]).filter(m=>isProjectGenerationReference(m,projectId)&&Number(m.episode)===Number(episode)&&(!scene||!m.scene||String(m.scene)===String(scene)||String(m.scene)===String(scene).split('-').at(-1))).map(m=>({...m,name:m.filename||m.name||m.note||'参考素材'})),
 ];
}
