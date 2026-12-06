import {readPromptFoundationFields,sceneQualifierLength} from './promptFoundation.js';

const imageTag = /[（(][ \t]*参考[ \t]*((?:@(?:image|图片|图)[1-9]\d*[ \t]*)+)[）)]/g;
const imageAlias = /@(?:image|图片|图)([1-9]\d*)/g;
const stem = name => String(name || '').trim().replace(/^[【\[]|[】\]]$/g,'');
const namesFor = ref => [ref?.name,ref?.displayName,...(ref?.nameAliases||[])].flatMap(name=>{
 const text=stem(name);
 return [text,text.split(/[-_]/)[0]].filter(Boolean);
});

function visualSegments(prompt) {
 return readPromptFoundationFields(prompt).flatMap(field=>{
  // A delimiter inside a parenthetical aside is not a subject separator.
  const parts=[...field.text.matchAll(/(?:[（(][^）)]*[）)]|[^；;\r\n])+?(?=[；;\r\n]|$)/g)];
  return parts.map(part=>{
   const start=field.start+part.index,text=part[0];
   const indent=text.match(/^\s*/)[0].length;
   const prefixEnd=field.category==='scene'?indent+sceneQualifierLength(text.slice(indent)):0;
   return {category:field.category,start,end:start+text.length,text,prefixEnd};
  });
 });
}

function subjectHeads(segment) {
 const chars=segment.text.replace(imageTag,tag=>' '.repeat(tag.length));
 let offset=chars.match(/^\s*/)[0].length;
 if(segment.category==='scene') {
  offset=Math.max(offset,segment.prefixEnd);
  offset+=chars.slice(offset).match(/^(?:内景|外景)为/)?.[0].length||0;
 }
 const head=chars.slice(offset).split(/[，,。.!！：:（(]/,1)[0];
 const heads=[...head.matchAll(/[^、]+/g)].flatMap(match=>{
  const text=match[0].trim();
  if(!text)return [];
  const start=segment.start+offset+match.index+match[0].indexOf(text);
  return [{start,end:start+text.length,text}];
 });
 if(segment.category==='scene')for(const match of chars.matchAll(/[，,][ \t]*(?:内景|外景)为([^，,。!?！？]+)/g)){
  const text=match[1].trim();
  const start=segment.start+match.index+match[0].indexOf(text);
  if(text&&heads.every(head=>head.start!==start))heads.push({start,end:start+text.length,text});
 }
 return heads;
}

function anchorFor(heads, ref, span) {
 if(span) {
  const exact=heads.find(head=>span.start>=head.start&&span.end<=head.end);
  if(exact)return exact.end;
 }
 const names=namesFor(ref);
 const matching=heads.filter(head=>names.some(name=>head.text===name||head.text.startsWith(name)));
 if(matching.length===1)return matching[0].end;
 if(heads.length===1&&(!span||span.start<heads[0].end&&span.end>heads[0].start))return heads[0].end;
}

// The binding already chose the media. These offsets only decide where its
// printed label goes; they never choose, drop or reorder a reference.
export function foundationImageAnchors(prompt) {
 const segments=visualSegments(prompt);
 return (span,ref,category)=>{
  const segment=segments.find(row=>row.category===category&&span.start>=row.start&&span.end<=row.end);
  // Older confirmed ranges can contain just the time or interior/exterior word.
  const onPrefix=segment&&span.end<=segment.start+segment.prefixEnd;
  return segment&&anchorFor(subjectHeads(segment),ref,onPrefix?undefined:span);
 };
}

export function normalizeFoundationImageTags(prompt='', references=[], {relocate=false,onPromptEdit}={}) {
 if(!prompt.includes('参考'))return prompt;
 const images=references.filter(ref=>ref.kind==='image');
 const edits=[];
 for(const segment of visualSegments(prompt)){
  const tags=[...segment.text.matchAll(imageTag)];
  if(!tags.length)continue;
  const heads=relocate||segment.prefixEnd?subjectHeads(segment):[];
  const seen=new Set(),groups=new Map(),sources=new Map();
  for(const tag of tags){
   const start=segment.start+tag.index;
   const end=start+tag[0].length;
   const original=[...tag[1].matchAll(imageAlias)].map(([alias])=>alias);
   const key=original.join(' ');
   if(!sources.has(key))sources.set(key,tag[0]);
   edits.push({start,end,text:'',source:tag[0],original});
   for(const [alias,number] of tag[1].matchAll(imageAlias)){
    if(seen.has(number))continue;
    seen.add(number);
    const anchored=heads.some(head=>head.end===start);
    const move=relocate||tag.index<segment.prefixEnd;
    const offset=move&&!anchored ? anchorFor(heads,images[Number(number)-1]) ?? start : start;
    if(!groups.has(offset))groups.set(offset,[]);
    groups.get(offset).push(alias);
   }
  }
  for(const [start,aliases] of groups){
   const edit=edits.find(row=>row.start===start);
   const text=sources.get(aliases.join(' '))??'（参考'+aliases.join(' ')+'）';
   if(edit)edit.text=aliases.join(' ')===edit.original.join(' ')?edit.source:text;
   else edits.push({start,end:start,text});
  }
 }
 for(const edit of edits.sort((a,b)=>b.start-a.start)){
  if(prompt.slice(edit.start,edit.end)===edit.text)continue;
  onPromptEdit?.(edit);
  prompt=prompt.slice(0,edit.start)+edit.text+prompt.slice(edit.end);
 }
 return prompt;
}

export function cleanStoryboardImageTags(value, options) {
 const compiled=value.prompt===value.bindingCompiledPrompt;
 const prompt=normalizeFoundationImageTags(value.prompt,value.references,options);
 if(prompt===(value.prompt??''))return value;
 return {...value,prompt,...(compiled?{bindingCompiledPrompt:prompt}:{})};
}
