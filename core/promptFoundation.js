import {matchFoundationSubjects} from './foundationSubjectMatching.js';

export const PROMPT_DISTRIBUTION_SKILL=`【内置分发 Skill】
1. 层级固定为集→场景→提示词。场景已有清单是唯一资产身份来源。
2. 在【基础设定】或【基础信息】中，人物、场景、道具、音色各自索引对应类型。中英文分号与换行划分独立区间，括号内的分隔符保留。每个区间仅在开头识别主体，同一头部的明确并列主体分别识别。
3. 肤色、发型、年龄、服装、鞋子、动作、日夜和场景陈设是主体的属性，不能拆成卡片。区间动作或描述中提到的其他对象不能作为该区间的主体证据。
4. 按本场清单匹配主体名称、别名、内外景、所有者和具体造型。后续镜头可帮助区分实际入镜、仅声音和仅提及，多套造型无法唯一确认时保持待选。
5. 若基础设定主体找不到本场匹配，返回对应缺项，保留原有人工选择。`;

const FIELD_CATEGORY={人物:'character',场景:'scene',道具:'prop',音色:'audio'};
const characterAttribute=/^(?:人物)?(?:肤色|发色|发型|短发|长发|胡须|妆容|穿着|衣着|服装|上衣|裤子|裙子|鞋子|鞋|牛仔裤|旧胶鞋|皮肤|身材|年龄|气质|外貌|外观|体型|短黑发|长黑发|黑发|白发|偏深|略显凌乱)/u;
const appearanceNamedRole=/^(?:短黑发|长黑发|短发|长发|黑发|白发)(?:的)?(?:老者|老人|老翁|老妇|少年|少女|青年|女孩|男孩|男生|女生|男人|女人|男子|女子|小孩|孩童|骑士|保镖|医生|护士|司机|警察)(?:[甲乙丙丁]|\d+)?$/u;
export function isCharacterAttributeFragment(value) {
 const text=String(value||'').trim();
 return characterAttribute.test(text)&&!appearanceNamedRole.test(text);
}

const sceneQualifier=/^(日内外|夜内外|室内外|内外景|室内|室外|内外|日间|夜间|白天|白日|夜晚|晚上|凌晨|清晨|黎明|早晨|上午|中午|正午|午后|下午|傍晚|黄昏|深夜|午夜|拂晓|破晓|入夜|内景|外景|日内|日外|夜内|夜外|日|夜|晨|内|外)(?:[ \t]*[（(][ \t]*参考[ \t]*(?:(?:@(?:image|图片|图)[1-9]\d*[ \t]*)+|@[ \t]*)[）)])*(?:[，,、 \t]+|(?=[。.!！]|$))/u;
const sceneDeclaration=/^(内景|外景)[ \t]*为[ \t]*/u;
const interiorFor=value=>value.includes('内外')?'both':value.includes('内')?'inside':value.includes('外')?'outside':null;
function scenePrefix(text) {
 let length=0,interior=null,match;
 while((match=sceneQualifier.exec(text.slice(length)))) {
  length+=match[0].length;
  interior=interiorFor(match[1])||interior;
 }
 return {length,interior};
}
export const sceneQualifierLength=text=>scenePrefix(text).length;

// Separators inside nested parentheses do not change the declaration's scope.
export function foundationTextParts(text,separators) {
 const parts=[];
 let depth=0,start=0;
 for(let offset=0;offset<text.length;offset++) {
  const char=text[offset];
  if(char==='（'||char==='(')depth++;
  else if(char==='）'||char===')')depth=Math.max(0,depth-1);
  else if(!depth&&separators.includes(char)) {
   parts.push({text:text.slice(start,offset),start,end:offset,separator:char});
   start=offset+1;
  }
 }
 parts.push({text:text.slice(start),start,end:text.length,separator:''});
 return parts;
}

const bracketHeading=/^[ \t]*(?:【([^【】\r\n]+)】|［([^［］\r\n]+)］|\[([^\[\]\r\n]+)\])/u;
const outsideFoundation=/^(?:基础设定|基础信息|画面内容|画面描述|画面|整体视觉|整体视听|视觉|镜头描述|镜头|分镜|运镜|摄影|构图|连续台词|台词|对白|人物起止|起止状态|动作|动作内容|光影|光线|字幕|限制|生成限制|说明|风格|时长|人工指定参考|未附参考图说明)(?:[ \t]*(?:[零〇一二三四五六七八九十\d]+|[：:].*))?$/u;

export function readPromptFoundationBlock(prompt='') {
 const source=String(prompt??'');
 const marker=/[【［\[]基础(?:设定|信息)[】］\]]/u.exec(source);
 if(!marker)return null;
 const start=marker.index+marker[0].length,tail=source.slice(start);
 const heading=foundationTextParts(tail,'；;\r\n').find(part=>{
  const title=bracketHeading.exec(part.text)?.slice(1).find(Boolean);
  return title&&outsideFoundation.test(title.trim());
 });
 const end=start+(heading?Math.max(0,heading.start-1):tail.length);
 return {text:source.slice(start,end),start,end};
}
export function readPromptFoundationFields(prompt='',{includeAudio=false,allowStandalone=false}={}) {
 const block=readPromptFoundationBlock(prompt)||(allowStandalone?{text:String(prompt??''),start:0}:null);
 if(!block)return [];
 const headers=foundationTextParts(block.text,'；;\r\n').flatMap(line=>{
  const match=/^[ \t]*(人物|场景|道具|音色|声音|限制|说明|画面内容|画面|整体视觉|分镜|镜头)[ \t]*[：:]/u.exec(line.text);
  return match?[{name:match[1],start:line.start,content:line.start+match[0].length}]:[];
 });
 return headers.flatMap((field,index)=>{
  const category=FIELD_CATEGORY[field.name];
  return category&&(includeAudio||category!=='audio')?[{
   category,start:block.start+field.content,text:block.text.slice(field.content,headers[index+1]?.start??block.text.length),
  }]:[];
 });
}

export function readPromptFoundationIntervals(prompt='',{allowStandalone=false}={}) {
 return readPromptFoundationFields(prompt,{includeAudio:true,allowStandalone}).flatMap(field=>{
  const fieldEnd=field.start+field.text.length;
  return foundationTextParts(field.text,'；;\r\n').flatMap(part=>{
   const text=part.text.trimEnd(),head=text.search(/[^\s•·]/u);
   if(head<0)return [];
   const start=field.start+part.start+head,source=text.slice(head);
   const prefix=field.category==='scene'?scenePrefix(source):{length:0,interior:null};
   const declaration=field.category==='scene'?sceneDeclaration.exec(source.slice(prefix.length)):null;
   const prefixEnd=start+prefix.length+(declaration?.[0].length??0);
   return [{
    category:field.category,text:source,start,end:start+source.length,
    subjectStart:prefixEnd,prefixEnd,fieldStart:field.start,fieldEnd,
    interior:declaration?interiorFor(declaration[1]):prefix.interior,
    explicitScene:Boolean(declaration),
   }];
  });
 });
}

export function readPromptFoundation(prompt='',{withSpans=false}={}) {
 const out={character:[],scene:[],prop:[]};
 for(const interval of readPromptFoundationIntervals(prompt)) {
  if(interval.category==='audio')continue;
  const names=matchFoundationSubjects(interval).map(subject=>subject.token);
  if(names.length)out[interval.category].push({
   text:interval.text,names,...(withSpans?{start:interval.start,end:interval.end}:{}),
  });
 }
 return out;
}
