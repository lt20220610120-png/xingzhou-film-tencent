import {readPromptFoundationIntervals} from './promptFoundation.js';
import {matchFoundationSubjects} from './foundationSubjectMatching.js';

const imageTag=/[（(][ \t]*参考[ \t]*((?:@(?:image|图片|图)[1-9]\d*[ \t]*)+)[）)]/gu;
const imageAlias=/@(?:image|图片|图)([1-9]\d*)/gu;
const visualIntervals=prompt=>readPromptFoundationIntervals(prompt).filter(row=>row.category!=='audio');

function namedHeads(interval,ref,candidates) {
 const pool=candidates.includes(ref)?candidates:[...candidates,ref];
 return matchFoundationSubjects(interval,pool.filter(Boolean)).filter(head=>head.candidates.includes(ref));
}
const overlaps=(left,right)=>left.start<right.end&&left.end>right.start;

function fallbackHeads(interval) {
 const heads=matchFoundationSubjects(interval);
 // A historical qualifier-only tag cannot pick one place from a bare list.
 if(interval.category==='scene'&&heads.some(head=>/^[ \t]*、/u.test(interval.text.slice(head.end-interval.start))))return [];
 return heads;
}

export function foundationImageAnchors(prompt,candidates=[]) {
 const intervals=visualIntervals(prompt);
 return (span,ref,category)=>{
  const interval=intervals.find(row=>row.category===category&&span.start>=row.start&&span.end<=row.end);
  if(!interval)return;
  const named=namedHeads(interval,ref,candidates);
  const onPrefix=span.start>=interval.start&&span.end<=interval.subjectStart;
  const matching=named.filter(head=>onPrefix||overlaps(head,span));
  if(matching.length===1)return matching[0].anchor;
  if(named.length||intervals.some(other=>other!==interval&&other.category===category&&namedHeads(other,ref,candidates).length))return;
  // Confirmed legacy decisions may use a human alias absent from the card name.
  // Only an overlapping head (or a legacy scene qualifier) is a valid anchor.
  const fallback=fallbackHeads(interval).filter(head=>onPrefix||overlaps(head,span));
  if(fallback.length===1)return fallback[0].anchor;
 };
}

export function normalizeFoundationImageTags(prompt='',references=[],{relocate=false,onPromptEdit}={}) {
 if(!prompt.includes('参考'))return prompt;
 const images=references.filter(ref=>ref.kind==='image');
 const edits=[];
 for(const interval of visualIntervals(prompt)) {
  const tags=[...interval.text.matchAll(imageTag)];
  if(!tags.length)continue;
  const seen=new Set(),groups=new Map(),sources=new Map();
  for(const tag of tags) {
   const start=interval.start+tag.index,end=start+tag[0].length;
   const original=[...tag[1].matchAll(imageAlias)].map(([alias])=>alias);
   if(!sources.has(original.join(' ')))sources.set(original.join(' '),tag[0]);
   edits.push({start,end,text:'',source:tag[0],original});
   for(const [alias,number] of tag[1].matchAll(imageAlias)) {
    if(seen.has(number))continue;
    seen.add(number);
    let offset=start;
    if(relocate||start<interval.subjectStart) {
     const ref=images[Number(number)-1];
     const heads=ref?namedHeads(interval,ref,images):[];
     const matching=heads.length?heads:fallbackHeads(interval);
     if(matching.length===1)offset=matching[0].anchor;
    }
    if(!groups.has(offset))groups.set(offset,[]);
    groups.get(offset).push(alias);
   }
  }
  for(const [start,aliases] of groups) {
   const edit=edits.find(row=>row.start===start);
   const text=sources.get(aliases.join(' '))??'（参考'+aliases.join(' ')+'）';
   if(edit)edit.text=aliases.join(' ')===edit.original.join(' ')?edit.source:text;
   else edits.push({start,end:start,text});
  }
 }
 for(const edit of edits.sort((a,b)=>b.start-a.start)) {
  if(prompt.slice(edit.start,edit.end)===edit.text)continue;
  onPromptEdit?.(edit);
  prompt=prompt.slice(0,edit.start)+edit.text+prompt.slice(edit.end);
 }
 return prompt;
}

export function cleanStoryboardImageTags(value,options) {
 const compiled=value.prompt===value.bindingCompiledPrompt;
 const prompt=normalizeFoundationImageTags(value.prompt,value.references,options);
 if(prompt===(value.prompt??''))return value;
 return {...value,prompt,...(compiled?{bindingCompiledPrompt:prompt}:{})};
}
