const {normalizeStoryboardEpisodes}=require('./storyboard-identity.cjs');
const {episodeNumber,unitHeaders,sceneHeadingPattern}=require('./collab-episodes.cjs');
const {isDeepStrictEqual}=require('node:util');
const {createHash}=require('node:crypto');
const {originalStoryboardVersion,storyboardVersionKey,storyboardWorkspaceFields,migrateStoryboardWorkspaces,originalStoryboardSources,storyboardWorkspaceEpisode}=require('../shared/storyboard-workspaces.cjs');
const isPublication=payload=>['publish','publish-partial'].includes(payload.operation);
const workspaceForPayload=payload=>storyboardVersionKey(payload.workspaceVersionId??(isPublication(payload)&&String(payload.versionId||'').startsWith('edition:')?payload.versionId:null));
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const {applySettings,settingsFor,generationDefaults}=require('./storyboard-settings.cjs');
const {recommendedStoryboardTiming,promptTimingMetadata,validatedDurationEstimate,markStoryboardTimingStale}=require('./prompt-duration.cjs');
const {sameStoryboardTimingText}=require('../shared/storyboard-timing.cjs');
const {assertDurationEstimateWrite}=require('./storyboard-duration-compatibility.cjs');

function restoreShotTiming(shot,sources){
 const timing=recommendedStoryboardTiming(null,shot,sources);
 if(!timing)return shot;
 const metadata=promptTimingMetadata(timing),updated={...shot,...metadata,...(timing.durationEstimateSource?{durationEstimateSource:timing.durationEstimateSource}:{})};
 if(metadata.durationEstimate&&metadata.recommendedDurationSeconds===undefined)delete updated.recommendedDurationSeconds;
 return updated;
}

function saveGenerationConfig(shot,update,defaults){
 if(!update||typeof update!=='object'||Array.isArray(update))return update;
 const previous=shot.generationConfig||{};
 if(!defaults||update.storyboardDefaultsRevision===defaults.revision){
  return previous.durationManuallyAdjusted===true?{...update,durationManuallyAdjusted:true}:update;
 }
 const keepManual=defaults.durationMode==='recommended'&&previous.durationManuallyAdjusted===true;
 const settings=keepManual&&defaults.manualDurationProtection==='duration-only'?generationDefaults(previous,defaults.settings):defaults.settings;
 const next={...update,...settings,storyboardDefaultsRevision:defaults.revision};
 if(keepManual){
  for(const key of ['duration','durationMode','recommendedDurationSeconds','durationAlignment']){
   if(Object.hasOwn(previous,key))next[key]=previous[key];else delete next[key];
  }
  next.durationManuallyAdjusted=true;
 }else{
  delete next.durationManuallyAdjusted;
  if(defaults.durationMode!=='recommended')delete next.durationAlignment;
 }
 return next;
}
function mergeDirectorEpisodes(current=[],incoming=[]) {
 const originals=(Array.isArray(current)?current:[]).filter(ep=>ep&&typeof ep==='object');
 current=normalizeStoryboardEpisodes(originals).map((ep,index)=>ep.collabOnly?structuredClone(originals[index]):ep);
 incoming=normalizeStoryboardEpisodes(incoming);
 const usedEpisodes=new Set(),projectDefaults=current.find(ep=>ep.storyboardDefaultSettings?.global)?.storyboardDefaultSettings?.global;
 // Older collaboration copies omitted IDs that still exist in the director
 // source. Match a unique episode identity before adding a second copy.
 const identityCache=new Map();
 const legacyKey=ep=>{if(!identityCache.has(ep))identityCache.set(ep,normalizeStoryboardEpisodes([{...ep,id:undefined,prompts:[]}])[0].id);return identityCache.get(ep);};
 const merged=incoming.map(ep=>{
  let old=current.find(e=>e.id===ep.id&&!usedEpisodes.has(e));
  if(!old){const number=episodeNumber(ep);if(number)old=current.find(e=>e.collabOnly&&episodeNumber(e)===number&&!usedEpisodes.has(e));}
  if(!old){const key=legacyKey(ep),matches=current.filter(e=>!usedEpisodes.has(e)&&legacyKey(e)===key);
   if(matches.length===1&&incoming.filter(e=>legacyKey(e)===key).length===1)old=matches[0];
  }
  if(old?.collabOnly){usedEpisodes.add(old);return old;}
  old=old||{};usedEpisodes.add(old);
  if(!old.storyboardDefaultSettings&&projectDefaults)old={...old,storyboardDefaultSettings:{global:projectDefaults,scenes:{}}};
  // Director drafts remain available to the review page. The storyboard has
  // its own published working copy, initialized once for older projects.
  old=migrateStoryboardWorkspaces(old);
  const oldSources=originalStoryboardSources(old),nextSources=originalStoryboardSources(ep);
  const existingStoryboard=old.storyboardPrompts||(oldSources.length?structuredClone(oldSources):null);
  const timingSources=[...nextSources,...oldSources];
  const storyboardPrompts=existingStoryboard?.map(shot=>restoreShotTiming(shot,timingSources));
  const editions=[...(old.collaborationEditions||[])],legacy=(ep.promptEditions||[]).find(row=>String(row.id).startsWith('original:'))?.id||'legacy';
  const oldEdition=old.promptEditionId||legacy,nextEdition=ep.promptEditionId||legacy;
  if(oldEdition!==nextEdition){
   const saved=editions.find(row=>row.id===nextEdition)?.work;
   const archived={id:oldEdition,work:{prompts:old.prompts||[],deletedPromptIds:old.deletedPromptIds||[],shotCounters:old.shotCounters||{}}};
   const index=editions.findIndex(row=>row.id===oldEdition);if(index>=0)editions[index]=archived;else editions.push(archived);
   old={...old,prompts:saved?.prompts||[],deletedPromptIds:saved?.deletedPromptIds||[],shotCounters:saved?.shotCounters||{}};
  }
  const deleted=new Set([...(old.deletedPromptIds||[]),...(ep.deletedPromptIds||[])]);
  const prompts=(ep.prompts||[]).filter(source=>!deleted.has(source.id)&&!deleted.has('source-label:'+source.label)).map(source=>{
   let previous=(old.prompts||[]).find(p=>p.id===source.id);
   if(!previous&&source.label){const candidates=(old.prompts||[]).filter(p=>!p.manual&&p.label===source.label);
    if(candidates.length===1&&(ep.prompts||[]).filter(p=>p.label===source.label).length===1)previous=candidates[0];
   }
   if(!previous)return {...source,sourceContent:source.content||'',generationConfig:undefined,manual:false};
   if(old.storyboardWorkspacePolicy==='published')return {...source,sourceContent:source.content||'',generationConfig:undefined,manual:false};
   const baseline=previous.sourceContent ?? previous.content;
   const edited=previous.content!==baseline;
   return {...source,id:previous.id,content:edited?previous.content:source.content,sourceContent:source.content||'',generationConfig:previous.generationConfig,
    ...(edited&&source.content!==previous.content?{sourceConflict:source.content}:{}),manual:false};
  });
  // Preserve manually created shots, and retain removed source shots rather than deleting work/results.
  for(const previous of old.prompts||[])if(old.storyboardWorkspacePolicy!=='published'&&!prompts.some(p=>p.id===previous.id)){
    const kept={...previous,...(!previous.manual?{sourceRemoved:true}:{})};
    if(kept.manual&&prompts.some(p=>p.label===kept.label)){
      const scene=kept.label.split('-').slice(0,2).join('-');
      kept.label=scene+'-'+(1+Math.max(0,...prompts.filter(p=>p.label?.startsWith(scene+'-')).map(p=>Number(p.label.split('-')[2])||0)));
    }
    prompts.push(kept);
  }
  const combined={...old,...ep,prompts,collaborationEditions:editions.filter(row=>row.id!==nextEdition)};
  const storyboardEditions=Object.fromEntries(Object.entries(old.storyboardEditions||{}).map(([key,workspace])=>{
   const source=storyboardWorkspaceEpisode(combined,key).prompts;
   return [key,{...workspace,storyboardPrompts:(workspace.storyboardPrompts||[]).map(shot=>restoreShotTiming(shot,source))}];
  }));
  return {...old,...ep,...(old.storyboardEditions||Object.hasOwn(ep,'storyboardEditions')?{storyboardEditions}:{}),...(editions.length?{collaborationEditions:editions.filter(row=>row.id!==nextEdition)}:{}),...(old.collabOnly?{title:old.title,content:old.content,episodeNumber:old.episodeNumber,number:old.number,collabOnly:true,origin:old.origin}:{}),id:old.id||ep.id,prompts,storyboardPrompts:storyboardPrompts||structuredClone(ep.promptEditionId&&!ep.promptEditionId.startsWith('original:')?nextSources:prompts),deletedPromptIds:[...deleted],shotCounters:{...ep.shotCounters,...old.shotCounters}};
 });
 for(const ep of current)if(!usedEpisodes.has(ep)){
  const before=ep.collabOnly?merged.findIndex(item=>episodeNumber(item)>episodeNumber(ep)):-1;
  if(before<0)merged.push(ep);else merged.splice(before,0,ep);
 }
 return merged;
}
function patchShot(episodes,payload,{protectLegacyDuration=false}={}) {
 const version=workspaceForPayload(payload);
 const original=normalizeStoryboardEpisodes(episodes).map(migrateStoryboardWorkspaces);
 if(version===originalStoryboardVersion){
  if(!payload.workspaceVersionId)return patchShotInWorkspace(original,payload,version,protectLegacyDuration);
  const legacy=original.map(ep=>storyboardWorkspaceEpisode(ep,version));
  const next=patchShotInWorkspace(legacy,payload,version,protectLegacyDuration);
  return next.map((result,index)=>({...result,prompts:original[index].prompts}));
 }
 const views=original.map(ep=>storyboardWorkspaceEpisode(ep,version));
 const next=patchShotInWorkspace(views,{...payload,...(isPublication(payload)||payload.operation==='settings'?{}:{editPolicy:'direct'})},version,protectLegacyDuration);
 return original.map((ep,index)=>{
  const view=views[index],result=next[index];
  if(storyboardWorkspaceFields.every(field=>isDeepStrictEqual(view[field],result[field])))return ep;
  const workspace=Object.fromEntries(storyboardWorkspaceFields.filter(field=>Object.hasOwn(result,field)).map(field=>[field,result[field]]));
  return {...ep,storyboardEditions:{...ep.storyboardEditions,[version]:workspace}};
 });
}

function patchShotInWorkspace(episodes,payload,version,protectLegacyDuration) {
 const next=structuredClone(episodes);
 if(payload.operation==='settings')return applySettings(next,payload,{protectLegacyDuration});
 const ep=next.find(e=>isPublication(payload)?episodeNumber(e)===Number(payload.episodeNumber):e.id===String(payload.episodeId));
 if(!ep)throw Object.assign(new Error('分集已变更，请刷新后重试'),{status:409});
 if(isPublication(payload)){
  const scenes=payload.sceneIds,prompts=payload.prompts;
  if(!payload.publicationId||!Array.isArray(scenes)||!scenes.length||!Array.isArray(prompts)||!prompts.length||new Set(prompts.map(p=>p.id)).size!==prompts.length||new Set(prompts.map(p=>p.label)).size!==prompts.length||scenes.some(id=>!new RegExp('^'+episodeNumber(ep)+'-\\d+$').test(id))||prompts.some(p=>!p.id||typeof p.content!=='string'||!/^\d+-\d+-\d+$/.test(p.label)||!scenes.includes(p.label.split('-').slice(0,2).join('-')))||scenes.some(id=>!prompts.some(p=>p.label.startsWith(id+'-'))))throw Object.assign(Error('发布的提示词或场景无效'),{status:400});
  const partial=payload.operation==='publish-partial';
  const previous=ep.storyboardPrompts||ep.prompts||[];
  const current=partial?(ep.storyboardPrompts||previous.filter(shot=>shot.manual||shot.storyboardPublicationId)):previous;
  if(partial){
   const matching=(shot,prompt)=>shot.sourcePromptId===prompt.id||shot.id===prompt.id||shot.label===prompt.label;
   const deleted=new Set(ep.storyboardDeletedPromptIds||[]);
   if(prompts.some(prompt=>deleted.has(prompt.id)||deleted.has('source-label:'+prompt.label)||current.some(shot=>matching(shot,prompt)&&shot.sourcePromptId&&shot.sourcePromptId!==prompt.id)))
    throw Object.assign(Error('已保存的分镜身份或删除记录已变化，请先核对'),{status:409});
   const sameBinding=(shot,prompt)=>shot.sourceContent===prompt.content&&
    ['bindingCompiledPrompt','bindingExpectedReferences','bindingAssetIds'].every(key=>equal(shot.generationConfig?.[key]??null,prompt.generationConfig?.[key]??null));
   const retained=current.filter(shot=>shot.manual||shot.edited_at||!prompts.some(prompt=>matching(shot,prompt)&&!sameBinding(shot,prompt)));
   const incoming=prompts.filter(prompt=>!retained.some(shot=>matching(shot,prompt)));
   const merged=incoming.length?patchShotInWorkspace(next,{...payload,operation:'publish',sceneIds:[...new Set(incoming.map(p=>p.label.split('-').slice(0,2).join('-')))],prompts:incoming},version,protectLegacyDuration):next;
   const target=merged.find(e=>episodeNumber(e)===Number(payload.episodeNumber));
   const updated=(target.storyboardPrompts||[]).filter(shot=>incoming.some(prompt=>matching(shot,prompt)));
   target.storyboardPrompts=[...retained,...updated].sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true}));
   if(new Set(target.storyboardPrompts.map(shot=>shot.id)).size!==target.storyboardPrompts.length||
      new Set(target.storyboardPrompts.map(shot=>shot.label)).size!==target.storyboardPrompts.length)
     throw Object.assign(Error('分镜身份重复，请先核对'),{status:409});
   target.storyboardWorkspacePolicy='published';
   // Partial publication never clears tombstones or changes a hand-edited sibling.
   target.deletedPromptIds=ep.deletedPromptIds;
   return merged;
  }
  if(prompts.every(p=>previous.some(s=>s.sourcePromptId===p.id&&s.storyboardPublicationId===payload.publicationId&&s.sourceContent===p.content)))return next;
  const retained=previous.filter(p=>!scenes.includes(String(p.label).split('-').slice(0,2).join('-')));
  const rows=prompts.map(p=>{const old=previous.find(s=>s.sourcePromptId===p.id||s.id===p.id)||previous.find(s=>s.label===p.label);
   const id=old?.id||(version===originalStoryboardVersion?p.id:'sbv:'+createHash('sha256').update(JSON.stringify([version,ep.id,p.id])).digest('hex'));
   const defaults=settingsFor(ep,p.label,id),timed=restoreShotTiming({...p,sourcePromptId:p.id,sourceContent:p.content},version===originalStoryboardVersion?originalStoryboardSources(ep):ep.prompts);return {id,...(version!==originalStoryboardVersion||payload.workspaceVersionId?{storyboardVersionId:version}:{}),sourcePromptId:p.id,label:p.label,content:p.generationConfig?.bindingCompiledPrompt||p.content,sourceContent:p.content,...promptTimingMetadata(timed),storyboardPublicationId:payload.publicationId,generationConfig:{...defaults?.settings,...(defaults?{storyboardDefaultsRevision:defaults.revision}:{}),...old?.generationConfig,...p.generationConfig,autoReferenceExclusions:[],autoReferenceSignature:null,storyboardRemovedReferences:[],storyboardReferenceBaseline:undefined,referenceBindingMode:'storyboard',bindingIssue:'',storyboardPublicationId:payload.publicationId},manual:false};});
  if(rows.some(p=>retained.some(s=>s.id===p.id)))throw Object.assign(Error('发布的分镜编号重复'),{status:400});
  ep.storyboardPrompts=[...retained,...rows].sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true}));
  ep.storyboardWorkspacePolicy='published';
  ep.deletedPromptIds=(ep.deletedPromptIds||[]).filter(id=>!prompts.some(p=>p.id===id||'source-label:'+p.label===id));
  return next;
 }
 if(payload.editPolicy==='direct'&&!ep.storyboardPrompts)ep.storyboardPrompts=structuredClone(ep.prompts||[]);
 if(!ep.storyboardPrompts&&payload.promptEditionId!==undefined&&payload.promptEditionId!==(ep.promptEditionId||'legacy'))throw Object.assign(new Error('提示词版本已切换，草稿已保留；请刷新后核对版本'),{status:409});
 const sourceWork={prompts:ep.prompts,deletedPromptIds:ep.deletedPromptIds,shotCounters:ep.shotCounters};
 const separate=payload.editPolicy==='direct'&&ep.storyboardPrompts;
 const finish=()=>{if(separate){ep.storyboardPrompts=ep.prompts;ep.storyboardDeletedPromptIds=ep.deletedPromptIds;ep.storyboardShotCounters=ep.shotCounters;Object.assign(ep,sourceWork);ep.storyboardWorkspacePolicy='published';}return next;};
 if(separate){
  const published=ep.storyboardPrompts;
  const target=published.find(s=>s.id===payload.shotId);
  if(target&&payload.operation!=='create'&&target.storyboardPublicationId!==(payload.storyboardPublicationId||undefined))throw Object.assign(Error('清单已发布新版本，请刷新项目'),{status:409});
  ep.prompts=published;
  ep.deletedPromptIds=ep.storyboardDeletedPromptIds||[];
  ep.shotCounters=ep.storyboardShotCounters||{};
 }
 ep.prompts=ep.prompts||[];
 if(payload.operation==='create'){
  if(!String(payload.shotId||'').trim())throw Object.assign(new Error('分镜编号缺失，请重新创建'),{status:400});
  if(!/^\d+-\d+$/.test(payload.scene||''))throw Object.assign(new Error('场景编号不合法'),{status:400});
  const number=episodeNumber(ep);
  const scriptScenes=[...String(ep.content||'').matchAll(new RegExp(sceneHeadingPattern,'gm'))].map(m=>`${Number(m[1])}-${Number(m[3])}`);
  const scenes=new Set(scriptScenes.length?scriptScenes:ep.prompts.map(p=>String(p.label||'').match(/^(\d+-\d+)-\d+$/)?.[1]).filter(Boolean));
  const hasNumberEvidence=scriptScenes.length||unitHeaders(ep.title).length||unitHeaders(ep.content).length||['episodeNumber','number','episode','episode_number'].some(key=>ep[key]!==undefined&&ep[key]!==null&&ep[key]!=='');
  if((hasNumberEvidence&&!number)||(number&&Number(payload.scene.split('-')[0])!==number)||(scenes.size&&!scenes.has(payload.scene)))
    throw Object.assign(new Error('场景不属于当前分集，请刷新核对'),{status:400});
  if(ep.prompts.some(p=>p.id===payload.shotId))return finish();
  const max=Math.max(0,ep.shotCounters?.[payload.scene]||0,...ep.prompts.filter(p=>p.label?.startsWith(payload.scene+'-')).map(p=>Number(p.label.split('-')[2])||0));
  ep.shotCounters={...ep.shotCounters,[payload.scene]:max+1};
  const defaults=settingsFor(ep,payload.scene+'-'+(max+1),payload.shotId);
  ep.prompts.push({id:payload.shotId,label:`${payload.scene}-${max+1}`,content:'',manual:true,...(defaults?{generationConfig:{...defaults.settings,storyboardDefaultsRevision:defaults.revision}}:{})});
 }else if(payload.operation==='delete'){
  const shot=ep.prompts.find(p=>p.id===payload.shotId);
  if(!shot){if((ep.deletedPromptIds||[]).includes(payload.shotId))return finish();throw Object.assign(new Error('分镜已变更，请刷新核对'),{status:409});}
  for(const key of ['content','generationConfig'])if(!equal(shot[key]??null,payload.base?.[key]??null))throw Object.assign(new Error('此分镜已被协作者修改，请刷新核对后再删除'),{status:409});
  const scene=shot.label.split('-').slice(0,2).join('-'),number=Number(shot.label.split('-')[2])||0;
  ep.shotCounters={...ep.shotCounters,[scene]:Math.max(ep.shotCounters?.[scene]||0,number)};
  ep.deletedPromptIds=[...new Set([...(ep.deletedPromptIds||[]),shot.id,...(!shot.manual?['source-label:'+shot.label]:[])])];
  ep.prompts=ep.prompts.filter(p=>p.id!==shot.id);
 }else{
  const shot=ep.prompts.find(p=>p.id===payload.shotId);if(!shot)throw Object.assign(new Error('分镜已变更'),{status:409});
  const updates=payload.updates||{},previousContent=shot.content,previousConfig=shot.generationConfig,hasEstimate=Object.hasOwn(updates,'durationEstimate');
  let estimate;
  if(hasEstimate){
   if(protectLegacyDuration){
    assertDurationEstimateWrite(shot.durationEstimate,updates.durationEstimate);
    assertDurationEstimateWrite(recommendedStoryboardTiming(null,shot,separate?sourceWork.prompts:undefined)?.durationEstimate,updates.durationEstimate);
   }
   estimate=validatedDurationEstimate(updates.durationEstimate);
   if(payload.editPolicy!=='direct'||!estimate||estimate.status==='needs-review'||(Object.hasOwn(updates,'content')&&(typeof updates.content!=='string'||!updates.content.trim())))throw Object.assign(Error('估时结果无效，请再次核对'),{status:400});
   if(!isDeepStrictEqual(shot.durationEstimate??null,payload.base?.durationEstimate??null)||shot.content!==payload.base?.content){
    if(!isDeepStrictEqual(shot.durationEstimate,estimate)||shot.content!==(updates.content??payload.base?.content))throw Object.assign(Error('分镜正文或估时已被其他协作者修改，请刷新后重估'),{status:409});
   }
  }
  for(const key of ['content','generationConfig'])if(key in updates){
   if((payload.requireExactBase===true||payload.editPolicy!=='direct')&&!equal(shot[key]??null,payload.base?.[key]??null)&&!equal(shot[key],payload.updates[key]))throw Object.assign(new Error('这条分镜已被其他协作者修改，草稿已保留；请刷新并核对云端内容后保存'),{status:409});
   const defaults=key==='generationConfig'&&payload.editPolicy==='direct'?settingsFor(ep,shot.label,shot.id):null;
   shot[key]=key==='generationConfig'?saveGenerationConfig(shot,updates[key],defaults):updates[key];
  }
  if(estimate){
   delete shot.recommendedDurationSeconds;
   Object.assign(shot,promptTimingMetadata({durationEstimate:estimate,durationEstimatedAt:new Date().toISOString()}),{durationEstimateSource:'storyboard',durationStatus:estimate.status});
  }else if(Object.hasOwn(updates,'content')&&!sameStoryboardTimingText(previousContent,previousConfig,shot.content,shot.generationConfig)){
   Object.assign(shot,markStoryboardTimingStale({...shot,content:previousContent}),{content:updates.content});
   if(shot.durationEstimate?.status==='needs-review')delete shot.recommendedDurationSeconds;
  }
  shot.edited_at=new Date().toISOString();
  delete shot.sourceConflict;
 }
 return finish();
}
module.exports={mergeDirectorEpisodes,patchShot,workspaceForPayload};
