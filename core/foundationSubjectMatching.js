import {foundationTextParts,isCharacterAttributeFragment} from './promptFoundation.js';

export const normalizeFoundationEvidence=text=>String(text??'').normalize('NFKC')
 .replace(/[、，]/gu,',').replace(/。/gu,'.').replace(/[【［]/gu,'[').replace(/[】］]/gu,']').replace(/\s/gu,'');
export const normalizeFoundationIdentity=text=>normalizeFoundationEvidence(text).toLowerCase()
 .replace(/q版的/gu,'q版').replace(/[\[\]·•]/gu,'');

const categories=new Set(['character','scene','prop','audio']);
const noReference=/^(?:无|没有|暂无|无须|不需要|无需)(?:$|[。.!！\s]|关键|其他|任何|手持|道具|人物|角色|场景|参考|配音|音色)/u;
const continuation=/^(?:本段|同一时段|同上|沿用上段|限制|说明|另有风声|有晨光|仅有|无其它|没有其它)/u;
const sceneDetail=/^(?:旧防盗门|墙面|墙壁|地面|天花板|顶部|走廊顶部|走廊尽头|两人所在|灯光|光线|环境|背景|室内陈设|门窗|房门|窗外|摆放|悬挂|整体色调|门框|地板|脚垫|前挡风|驾驶台|副驾驶|车座)|(?:向.+延伸|通向|通往|斑驳|铺着|亮着|可开合)/u;
const action=/^(?:正(?=在|站|坐|躺|跪|蹲|走|朝|将|用|把|拿|握|看|穿)|正在|站在|站到|站着|站于|坐在|坐到|坐着|坐于|躺在|躺着|跪在|跪着|蹲在|蹲着|立在|倚在|靠在|靠着|位于|走到|走向|走进|走来|走开|跑向|跑进|跑来|跑开|躲在|伏在|蹲下|坐下|站起|站定|仰头|搀扶|挽住|在(?=.{1,24}(?:处|边|旁|侧|前|后|下|外|内|里|中|口|方向|尽头))|站立|转身|转头|回头|抬手|抬头|低头|起身|点头|摇头|面向|朝向|望向|看向|看着|出现在|进入|离开|推开|伸手|双手|右手|左手|拿着|握着|抱着|提着|持有|身穿|身着|穿着|穿上|身披|换上|换穿|穿(?=了|得|戴|[红黑白深浅喜便常校])|戴着|佩戴|挂在|放在|搁在|摆在|置于|装在|已被|保持|由(?=.{1,12}(?:拿|持|戴|使用))|起始(?:由|在)|开着|关着|闭合|打开|关闭|说话|开口)/u;
const genericAction=/^(?:动作|状态|姿态|其余|略显|站起|站定|往前|分别|一起|朝着|面对)/u;
const audioDescriptor=/^(?:的?(?:内心(?:OS)?|心声|OS|VO|音色|声音|配音|语音|声线|男声|女声|童声|旁白|对白|轻声|低声)|年幼|幼年|成年|少年|童年|老年)/iu;
const compactAppearance=/(?:考务监督职业装|工作制服|职业装|定制西装|运动服|红嫁衣|剑道服|三视图|校服|制服|常服|喜服|便服|礼服|婚纱|便装|睡衣|西装|长袍|战甲|铠甲|道袍|古装|现代装|居家装|婚服|嫁衣|日常|受伤|重伤|轻伤|黑化|幼年|童年|全身|半身|正面|侧面|背面|近景|远景|特写)$/u;
const likelyProp=/(?:杯子?|水杯|酒杯|茶杯|文件夹|文件袋|文件|证件|书包|背包|手提包|手机|电脑|平板|笔记本|钥匙串?|窗扣|戒指|项链|手表|钱包|照片|手枪|刀|剑|雨伞|眼镜|玩偶|任命书|录音笔|摄像机|话筒|麦克风|吉他|琴袋|乐器)$/u;
const roleAlias=/^(?:助理|秘书|护士|医生|司机|保镖|管家|老师|警察)$/u;
const quantity=/(?:各|约|共)?[零〇一二两三四五六七八九十百千万半几数\d]+[ \t]*(?:串|副|枚|方|块|条|根|套|只|个|把|件|台|瓶|杯|本|具|盒|张|辆|支|包|袋|盘|束|簇|朵|片|扇|双|对|卷|捆|叠|扎|架|座|面|艘|顶|柄|颗|粒|口|滴|勺|排|组|截|节|盏)/u.source;
const leadingQuantity=new RegExp('^'+quantity+'\\s*','u');
const trailingQuantity=new RegExp('\\s*'+quantity+'$','u');

function assetName(value) {
 return String(value??'').trim().split(/[\\/]/u).at(-1)
  .replace(/\.[a-z0-9]{2,5}$/iu,'').replace(/^\d+[\s._-]+/u,'')
  .replace(/^[【［\[]|[】］\]]$/gu,'').trim();
}
const indoor=value=>/(?:内外|室内外|内外景)$/u.test(value)?'both':/(?:车(?:内|外)|屋(?:内|外))$/u.test(value)?null:
 /(?:内景|室内|日内|夜内|内)$/u.test(value)?'inside':/(?:外景|室外|日外|夜外|外)$/u.test(value)?'outside':null;

function sceneName(value) {
 const direction=indoor(value);
 const base=direction?value.replace(/(?:[-_\s]+)?(?:日内外|夜内外|室内外|内外景|日内|夜内|日外|夜外|内外|内景|外景|室内|室外|内|外)$/u,''):value;
 return {base:normalizeFoundationIdentity(base||value),direction};
}

function propNames(value) {
 const token=value.replace(leadingQuantity,'').replace(trailingQuantity,'').trim();
 const possessive=/^([\p{L}\p{N}·\s]{1,16})的(\S.{0,23})$/u.exec(token);
 return possessive?{token:possessive[2].replace(leadingQuantity,'').trim(),owner:possessive[1].trim()}:{token,owner:''};
}

function describeName(value,category,candidate) {
 const full=assetName(value);
 if(!full)return null;
 const [part,...rest]=full.split(/[-_—－]/u),suffix=rest.join('-').trim();
 const whole=normalizeFoundationIdentity(full);
 if(category==='character') {
  if(!candidate.category&&!candidate.assetId&&likelyProp.test(suffix||whole.slice(whole.indexOf('的')+1))&&(suffix||whole.includes('的')))return null;
  const compact=!suffix&&compactAppearance.exec(part);
  const variant=suffix||(compact&&compact.index>=2?compact[0]:'');
  const base=normalizeFoundationIdentity(suffix?part:variant?part.slice(0,-variant.length):part);
  const keys=[whole];
  if(variant)keys.push(base,normalizeFoundationIdentity(part+variant));
  return {whole,keys:[...new Set(keys)],variant:normalizeFoundationIdentity(variant),base};
 }
 if(category==='scene') {
  const {base,direction}=sceneName(suffix?part:full);
  return {whole,base,direction:indoor(suffix)||direction};
 }
 if(category==='prop') {
  const displayBase=assetName(candidate.displayName).split(/[-_—－]/u)[0];
  const oldOrder=suffix&&(normalizeFoundationIdentity(displayBase)===normalizeFoundationIdentity(suffix)||likelyProp.test(suffix)&&!likelyProp.test(part));
  const {token,owner}=propNames(oldOrder?suffix:part);
  return {whole,base:normalizeFoundationIdentity(token),owner:normalizeFoundationIdentity(owner||(oldOrder?part:suffix))};
 }
 const base=normalizeFoundationIdentity(part.replace(/[ \t·]*(?:(?:年幼|幼年|成年|童年|少年|老年)[ \t·]*)?(?:音色|声音|配音|语音|声线|参考|男声|女声|童声|低声|轻声|对白)+$/u,''));
 return {whole,base:base||whole,keys:base&&base!==whole?[base,whole]:[whole]};
}

function candidateNames(candidate,category) {
 const actual=categories.has(candidate.category)?candidate.category:candidate.kind==='audio'?'audio':null;
 if(actual&&actual!==category||candidate.kind&&candidate.kind!==(category==='audio'?'audio':'image')||candidate.detailStatus==='nonvisual')return [];
 const names=[candidate.name,candidate.displayName,...(Array.isArray(candidate.nameAliases)?candidate.nameAliases:[])];
 if(category==='audio')names.push(candidate.characterName);
 if(!candidate.category||!names.some(Boolean))names.push(candidate.filename);
 const profiles=names.map(name=>describeName(name,category,candidate)).filter(Boolean);
 // A plain display name still represents the actual card's wardrobe or direction.
 const primary=profiles[0];
 return profiles.map(profile=>category==='character'?{
  ...profile,variant:profile.variant||primary?.variant||'',
 }:category==='scene'?{
  ...profile,direction:profile.direction||primary?.direction||null,
 }:category==='prop'?{
  ...profile,owner:profile.owner||primary?.owner||'',
 }:profile);
}

export function foundationCandidateVariants(candidate,category) {
 return [...new Set(candidateNames(candidate,category).map(profile=>profile.variant).filter(Boolean))];
}

// Map each normalized character back to the position just after its source character.
function nameOffsets(text) {
 const ends=[];
 let key='',offset=0;
 for(const char of text) {
  offset+=char.length;
  const normalized=normalizeFoundationIdentity(char);
  if(char==='的'&&key.endsWith('q版'))continue;
  key+=normalized;
  for(let index=0;index<normalized.length;index++)ends.push(offset);
 }
 if(/^[【［\[]/u.test(text)) {
  for(let index=0;index<ends.length;index++) {
   if(/[】］\]]/u.test(text[ends[index]]||''))ends[index]++;
  }
 }
 return {key,ends};
}

function actionOffset(text) {
 for(let index=2;index<text.length;index++)if(action.test(text.slice(index)))return index;
 return text.length;
}
const wordBoundary=/^[\s，,、。.!！?？：:（(@]/u;
function namedOffsets(raw,category,profile) {
 const {key,ends}=nameOffsets(raw);
 return profile.keys.flatMap(name=>{
  if(!name||!key.startsWith(name))return [];
  const end=ends[name.length-1];
  const rest=raw.slice(end);
  if(/^\s+(?:的|妈妈|爸爸|阿姨|叔叔|姑姑|哥哥|姐姐|弟弟|妹妹|丈夫|妻子)/u.test(rest))return [];
  if(rest&&!wordBoundary.test(rest)&&!action.test(rest)&&!(category==='audio'&&audioDescriptor.test(rest)))return [];
  // An explicitly displayed person-name suffix such as “音色” is descriptive.
  const baseIsName=category==='audio'&&profile.base&&name!==profile.base&&name.startsWith(profile.base)&&audioDescriptor.test(name.slice(profile.base.length));
  if(baseIsName)return [];
  return [{end,exact:category==='audio'||name===profile.whole,base:profile.base,name,variant:profile.variant}];
 });
}

function chooseNamedHead(raw,category,profiles) {
 const matches=profiles.flatMap(({card,names})=>names.flatMap(profile=>namedOffsets(raw,category,profile).map(match=>({...match,card}))));
 const end=Math.max(0,...matches.map(match=>match.end));
 return {end,matches:matches.filter(match=>match.end===end)};
}

function wardrobeEvidence(context,variant) {
 if(!variant)return false;
 const source=context.replace(/[（(]\s*参考[^）)]*[）)]/gu,'').replace(/[（）()]/gu,',');
 return source.split(/[，,、]/u).some(piece=>{
  const text=normalizeFoundationIdentity(piece).replace(/^[：:]/u,'');
  if(text===variant)return true;
  const description=/^(?:起始|当前|此时|此刻)?(?:正)?(?:身穿|身着|穿着|穿了|穿上|换穿|换上|穿戴|穿|身披|披着|戴着|戴|造型为|装束为|服装为|衣着为|衣着|服装|妆造)[：:]?(.*)$/u.exec(text)?.[1];
  if(description)return !/^(?:未|没|不|脱掉|拿着)/u.test(description)&&description.includes(variant);
  return /^(?:受伤|重伤|轻伤|黑化|幼年|童年)/u.test(variant)&&text.startsWith(variant);
 });
}

function sceneScore(raw,interior,profile) {
 const key=normalizeFoundationIdentity(raw),source=sceneName(raw);
 const direction=source.direction||interior;
 if(direction&&direction!=='both'&&profile.direction&&profile.direction!=='both'&&profile.direction!==direction)return 0;
 const modifier=direction&&direction!=='both'&&profile.direction===direction?1:0;
 if(key===profile.whole||source.base===profile.base)return 100+modifier;
 if(Math.min(source.base.length,profile.base.length)>=2&&(source.base.endsWith(profile.base)||profile.base.endsWith(source.base)))return 50+modifier;
 return 0;
}

function propScore(raw,profile,contextOwner='') {
 const clean=raw.replace(leadingQuantity,'').replace(trailingQuantity,'').trim();
 const {token,owner}=propNames(raw),ownerKey=normalizeFoundationIdentity(owner||contextOwner);
 if(ownerKey&&profile.owner&&profile.owner!==ownerKey)return 0;
 if(normalizeFoundationIdentity(token)===profile.base&&ownerKey&&ownerKey===profile.owner)return 120;
 if(normalizeFoundationIdentity(clean)===profile.whole)return 100;
 if(normalizeFoundationIdentity(token)===profile.base)return 80;
 return 0;
}

function describedPropOwner(context) {
 const text=context.replace(/^[ \t]*(?:[（(]\s*参考[^）)]*[）)][ \t]*)*/u,'');
 const attached=/^\s*[（(]\s*([\p{L}\p{N}·]{1,16}?)(?:持有|所持|手持|佩戴|使用|拿着|右手|左手)/u.exec(text);
 const clause=/^[，,]\s*(?:起始由|现由|由)\s*([\p{L}\p{N}·]{1,16}?)(?:持有|手持|佩戴|使用|拿着|右手|左手)/u.exec(text);
 return attached?.[1]||clause?.[1]||'';
}
function scoreCards(profiles,score) {
 const scores=profiles.map(({card,names})=>({card,score:Math.max(0,...names.map(score))}));
 const best=Math.max(0,...scores.map(row=>row.score));
 return best?scores.filter(row=>row.score===best).map(row=>row.card):[];
}

function candidateHead(source,offset,category,profiles,interior) {
 let raw=source.slice(offset).match(/^[^，,、；;：:。.!！?？（(@\r\n]+/u)?.[0].trimEnd()||'';
 if(!raw)return null;
 if(category==='prop'&&!scoreCards(profiles,profile=>propScore(raw,profile)).length) {
  const conjunction=raw.slice(1).search(/[与及](?=\S)/u);
  if(conjunction>=0)raw=raw.slice(0,conjunction+1).trimEnd();
 }
 const named=category==='character'||category==='audio'?chooseNamedHead(raw,category,profiles):{end:0,matches:[]};
 const end=named.end||actionOffset(raw);
 const text=raw.slice(0,end).trimEnd();
 const stripped=text.replace(/^[【［\[]|[】］\]]$/gu,'');
 if(!stripped||noReference.test(stripped)||continuation.test(stripped)||action.test(stripped)||genericAction.test(stripped))return null;
 let token=category==='prop'?propNames(stripped).token:stripped;
 if(category==='audio')token=token.replace(/(?:内心(?:OS)?|心声|OS|VO|音色|声音|配音|语音|声线|男声|女声|童声)$/iu,'').trimEnd();
 if(category==='character'&&!named.end&&isCharacterAttributeFragment(token))return null;
 if(!token)return null;
 const cardMatches=category==='scene'?scoreCards(profiles,profile=>sceneScore(text,interior,profile)):
  category==='prop'?scoreCards(profiles,profile=>propScore(stripped,profile,describedPropOwner(source.slice(offset+text.length)))):[...new Set(named.matches.map(match=>match.card))];
 if(category==='scene'&&!cardMatches.length&&sceneDetail.test(token))return null;
 if(category==='character'&&!named.end&&roleAlias.test(token)) {
  const key=normalizeFoundationIdentity(token);
  cardMatches.push(...profiles.filter(({names})=>names.some(name=>name.base.endsWith(key))).map(({card})=>card));
 }
 return {token,text,start:offset,end:offset+text.length,rawEnd:offset+raw.length,matches:named.matches,cardMatches};
}

function nextSeparator(source,start,category) {
 let offset=start;
 while(offset<source.length) {
  if(/[ \t]/u.test(source[offset])){offset++;continue;}
  if(!/[（(]/u.test(source[offset]))break;
  let depth=0,closed=false;
  for(;offset<source.length;offset++) {
   if(/[（(]/u.test(source[offset]))depth++;
   else if(/[）)]/u.test(source[offset])&&--depth===0){offset++;closed=true;break;}
  }
  if(!closed)return null;
 }
 const char=source[offset];
 if(!/[、，,]/u.test(char||'')&&!(category==='prop'&&/[与及]/u.test(char||'')))return null;
 return {char,offset:offset+1+(source.slice(offset+1).match(/^\s*/u)?.[0].length||0)};
}

function lexicalHeads(interval,profiles) {
 const {text,category,start,subjectStart,interior}=interval;
 const first=candidateHead(text,subjectStart-start,category,profiles,interior);
 if(!first)return [];
 const heads=[first];
 if(category==='scene') {
  if(interval.explicitScene)for(const part of foundationTextParts(text,'，,')) {
   const marker=/^\s*(内景|外景)[ \t]*为[ \t]*/u.exec(part.text);
   if(!marker)continue;
   const offset=part.start+marker[0].length;
   const head=candidateHead(text,offset,category,profiles,marker[1]==='内景'?'inside':'outside');
   if(head&&head.start!==first.start)heads.push(head);
  }
  return heads;
 }
 let previous=first;
 while(previous.end===previous.rawEnd) {
  const separator=nextSeparator(text,previous.end,category);
  if(!separator)break;
  const next=candidateHead(text,separator.offset,category,profiles,interior);
  if(!next)break;
  // A legacy comma can join consecutive complete roster names. An action or
  // description containing another name is never another head.
  if(/[，,]/u.test(separator.char)&&(!previous.cardMatches.length||!next.cardMatches.length||next.end!==next.rawEnd))break;
  heads.push(next);
  previous=next;
 }
 return heads;
}

export function matchFoundationSubjects(interval,candidates=[]) {
 const {category,text,start}=interval;
 const profiles=candidates.flatMap(card=>{
  const names=candidateNames(card,category);
  return names.length?[{card,names}]:[];
 });
 const heads=lexicalHeads(interval,profiles);
 return heads.map((head,index)=>{
  let matches=head.cardMatches;
  if(category==='character'&&matches.length>1) {
   const context=text.slice(head.end,heads[index+1]?.start??text.length);
   const full=head.matches.filter(match=>match.exact&&match.name!==match.base);
   const selected=full.length?full:head.matches.filter(match=>wardrobeEvidence(context,match.variant));
   if(selected.length)matches=[...new Set(selected.map(match=>match.card))];
  }
  const end=start+head.end;
  return {
   text:head.text,token:head.token,start:start+head.start,end,anchor:end,
   card:matches.length===1?matches[0]:null,candidates:matches,
  };
 });
}
