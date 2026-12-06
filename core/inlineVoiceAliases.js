import {matchFoundationSubjects} from './foundationSubjectMatching.js';
import {readPromptFoundationBlock,readPromptFoundationIntervals} from './promptFoundation.js';
import {sameStoryboardAudio,storyboardVoiceIdentity} from './storyboardAudioReferences.js';

const escape=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const audioAlias=/@(?:audio|音频)([1-9]\d*)(?!\w)/gi;
const audioTag=/[（(][ \t]*参考[ \t]*((?:(?:@(?:audio|音频)[1-9]\d*[ \t]*)+|@[ \t]*))[）)]/gi;
const audioAliases=text=>[...String(text||'').matchAll(audioAlias)].map(([,index])=>'@audio'+index);
const ageHints={
 child:/年幼|幼年|童年|儿童|孩童|男童|女童|未成年|少年|少女/u,
 adult:/成年|中年|青年/u,
 elder:/老年|老迈|年迈|高龄|耄耋/u
};
const ageHint=(card,text)=>{
 const stage=card.ageStage;
 if(!stage)return false;
 const cues=stage==='default'?ageHints.adult:ageHints[stage];
 return cues?cues.test(text):text.includes(stage);
};
const voiceName=card=>String(card.characterName||card.name||'').replace(/^[【\[]|[】\]]$/g,'').trim();

// Use the same head matcher as visual bindings. Stage and medium identity are
// additional qualifiers of the same speaker, never independent subject names.
export function matchFoundationVoiceSubjects(interval,cards,{selectedUids=[],groupUntracked=false}={}){
 const audio=cards.filter(card=>(!card.kind||card.kind==='audio')&&(!card.category||card.category==='audio'));
 return matchFoundationSubjects(interval,audio).map(match=>{
  let choices=match.card?[match.card]:match.candidates;
  if(choices.length>1){
   const stages=choices.filter(card=>ageHint(card,interval.text));
   if(stages.length)choices=stages;
  }
  if(choices.length>1){
   const selected=choices.filter(card=>selectedUids.includes(card.uid));
   if(selected.length)choices=selected;
  }
  const unique=choices.filter((card,index)=>!choices.slice(0,index).some(prior=>card.kind==='audio'&&prior.kind==='audio'&&sameStoryboardAudio(card,prior)));
  const untracked=groupUntracked&&unique.every(card=>card.kind==='audio'&&!card.ageStage&&!card.adoptedVoice&&!storyboardVoiceIdentity(card));
  return {...match,matchedCards:unique.length===1||untracked?unique:[]};
 });
}

export function voiceSettingSlots(prompt,cards,{legacy=true,selectedUids=[]}={}){
 return readPromptFoundationIntervals(prompt,{allowStandalone:legacy}).filter(interval=>interval.category==='audio').flatMap(interval=>
  matchFoundationVoiceSubjects(interval,cards,{selectedUids}).flatMap(match=>match.matchedCards.map(card=>({...match,interval,card}))));
}

export function applyFoundationVoiceTags(prompt,placements,{onPromptEdit}={}){
 const grouped=new Map();
 for(const {interval,anchor,aliases} of placements){
  if(!aliases.length)continue;
  const key=interval.start+':'+interval.end;
  if(!grouped.has(key))grouped.set(key,{interval,heads:new Map()});
  const heads=grouped.get(key).heads;
  heads.set(anchor,[...new Set([...(heads.get(anchor)||[]),...aliases])]);
 }
 const edits=[];
 for(const {interval,heads} of grouped.values()){
  const tags=new Map([...String(prompt).slice(interval.start,interval.end).matchAll(audioTag)].map(tag=>{
   const start=interval.start+tag.index;
   return [start,{start,end:start+tag[0].length,aliases:audioAliases(tag[1])}];
  }));
  const destinations=new Map(),reserved=new Set();
  for(const [anchor,aliases] of heads){
   const existing=[...tags.values()].find(tag=>tag.start>=anchor&&/^[ \t]*$/.test(prompt.slice(anchor,tag.start)));
   const direct=audioAliases(/^[ \t]*((?:@(?:audio|音频)[1-9]\d*(?!\w)[ \t]*)+)/i.exec(prompt.slice(anchor,interval.end))?.[1]);
   if(direct.length||existing?.aliases.some(alias=>!aliases.includes(alias))){
    for(const alias of direct.length?direct:existing.aliases)reserved.add(alias);
    continue;
   }
   for(const alias of aliases)if(!destinations.has(alias))destinations.set(alias,anchor);
  }
  for(const alias of reserved)destinations.delete(alias);
  if(!destinations.size)continue;
  const replacements=new Map();
  for(const tag of tags.values()){
   const retained=tag.aliases.filter(alias=>!destinations.has(alias));
   if(retained.length!==tag.aliases.length||!tag.aliases.length&&(heads.has(tag.start)||heads.size===1))replacements.set(tag.start,retained);
  }
  for(const [alias,anchor] of destinations){
   if(!replacements.has(anchor))replacements.set(anchor,[]);
   replacements.get(anchor).push(alias);
  }
  for(const [start,aliases] of replacements){
   const tag=tags.get(start),end=tag?.end??start;
   if(tag?.aliases.length&&tag.aliases.join(' ')===aliases.join(' '))continue;
   const text=aliases.length?'（参考'+aliases.join(' ')+'）':'';
   if(prompt.slice(start,end)!==text)edits.push({start,end,text});
  }
 }
 for(const edit of edits.sort((a,b)=>b.start-a.start)){
  onPromptEdit?.(edit);
  prompt=prompt.slice(0,edit.start)+edit.text+prompt.slice(edit.end);
 }
 return prompt;
}

export function inlineVoiceAliases(prompt,cards,{onPromptEdit,legacy=true,selectedUids=[]}={}){
 let text=String(prompt||'');
 const slots=voiceSettingSlots(text,cards,{legacy,selectedUids});
 text=applyFoundationVoiceTags(text,slots.map(slot=>({...slot,aliases:audioAliases(slot.card.alias)})),{onPromptEdit});
 if(!legacy)return text;

 // Preserve older prompts that identify their dialogue speaker directly and
 // have no matching voice clause. Foundation rows are never this fallback.
 const block=readPromptFoundationBlock(text),matched=new Set(slots.map(slot=>slot.card)),edits=[];
 const withAudio=cards.filter(card=>audioAliases(card.alias).length);
 for(const card of withAudio){
  const name=voiceName(card),aliases=audioAliases(card.alias);
  if(matched.has(card)||!name||withAudio.some(other=>other!==card&&voiceName(other)===name))continue;
  const pattern=new RegExp('(^|[\\n。！？])('+escape(name)+')(?=[：:])','gm');
  const match=[...text.matchAll(pattern)].find(row=>!block||row.index<block.start||row.index>=block.end);
  if(match){
   const offset=match.index+match[0].length;
   edits.push({start:offset,end:offset,text:'（参考'+aliases.join(' ')+'）'});
  }
 }
 for(const edit of edits.sort((a,b)=>b.start-a.start)){
  onPromptEdit?.(edit);
  text=text.slice(0,edit.start)+edit.text+text.slice(edit.end);
 }
 return text;
}
