import {cancelArtModelJob} from '../../core/artModelQueue.js';
import {getVoiceGenerationQueue} from '../../core/voiceGenerationQueue.js';
import {AudioLines,Plus} from 'lucide-react';
import {existingVoiceSelection} from '../../core/voiceSelection.js';
import AddCharacterVoiceDialog from './AddCharacterVoiceDialog.jsx';
import DeleteConfirm from './DeleteConfirm.jsx';
import React,{useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {analysisEpisodes} from '../../core/collabEpisodes.js';
import {getArtReviewStore} from '../../core/artReviewPersistence.js';
import {projectVoiceRoster,episodeVoiceRoster,voiceStageLabels} from '../../core/characterVoices.js';
import {readProjectVoices} from '../../core/voiceAnalysisRunner.js';
import {cloudVoiceSample,getProjectVoiceStore,voiceSlotIdentity} from '../../core/cloudVoiceProfiles.js';
import {characterVoiceFilename} from '../../core/storyboardAudioReferences.js';
import {voiceGenerationSettings,generateCharacterVoice,adoptCharacterVoice,completeVoiceCard,runVoiceBatch,removeCharacterVoice,recoverCharacterVoiceResults,voiceDeletionPreview,addLocalVoiceCandidates} from '../../core/voiceReview.js';
import {mediaSource} from '../../core/generationReferences.js';
import {ModelSelect,useWindowModel} from './ModelSelect.jsx';
import {AUDIO_LANGUAGES} from './AudioWorkbench.jsx';
import {notifyBindingSaved} from './useScenePromptLinks.js';
import './project-voices.css';

function VoiceCard({character,profile={},profiles,defaultId,store,api,disabled,execute,scenes,onLocate,episodeNumber,enqueue,generationStatus,canGenerate,busy,onNotice,projectId}){
 const effective=voiceGenerationSettings(character,profile,profiles.find(p=>p.id===(profile.draft?.profileId||defaultId))||profiles[0]);
 const [fields,setFields]=useState(effective),dirty=useRef(new Set());
 useEffect(()=>{setFields(old=>Object.fromEntries(Object.entries(effective).map(([k,v])=>[k,dirty.current.has(k)?old[k]:v])));},[profile.draft,character.quote,character.instructions,character.language,defaultId,profiles]);
 const change=(key,value)=>{dirty.current.add(key);setFields(p=>({...p,[key]:value}));};
 const save=(key,value)=>store.setVoiceProfile(character.key,p=>({...p,draft:{...p.draft,[key]:value}})).then(()=>dirty.current.delete(key));
 const selected=profiles.find(p=>p.id===fields.profileId);
 const action=fn=>execute(async job=>{await store.setVoiceProfile(character.key,p=>({...p,draft:{...p.draft,...fields}}));dirty.current.clear();await fn(job);});
 const upload=()=>action(async job=>{
  const files=api.mediaImportFiles?await api.mediaImportFiles('audio'):[await api.mediaImportFile('audio')].filter(Boolean);
  if(job.cancelled)return;
  const samples=files.map(file=>({...file,id:crypto.randomUUID(),filename:file.filename||file.name,name:character.name+'音色'}));
  if(!store.addVoiceCandidate){
   await addLocalVoiceCandidates({character,store,api,projectId,samples,settings:fields,shouldKeep:()=>!job.cancelled});
   return;
  }
  const failed=[];
  for(const sample of samples){
   try{await store.addVoiceCandidate(character,sample,fields);}
   catch(error){failed.push((sample.filename||'样音')+'：'+error.message);}
  }
  if(failed.length)throw Error(failed.join('；'));
 });
 const [edit,setEdit]=useState(false),[identity,setIdentity]=useState(null),[identityRevision,setIdentityRevision]=useState(0);
 const [deleting,setDeleting]=useState(null),[deleteError,setDeleteError]=useState('');
 const editFields=()=>({name:profile.manual?.name||profile.association?.name||character.name.replace(/ · (年幼|成年|老年)$/,''),
  characterName:character.characterName,description:character.description,ageStage:character.ageStage,sceneIds:character.allSpeakingSceneIds||character.speakingSceneIds||[]});
 const openEdit=()=>{setIdentity(profile.identityDraft||editFields());setIdentityRevision(profile.revision??0);setEdit(true);};
 const persistIdentity=value=>store.setVoiceProfile(character.key,profile=>({...profile,identityDraft:value}));
 const saveIdentity=()=>execute(async()=>{
  if(!identity.name.trim()||!identity.characterName.trim())throw Error('请填写卡片名称和人物名称');
  const updated=voiceSlotIdentity(character,identity);
  if(store.saveVoiceIdentity){
   const latest=store.snapshot().voiceProfiles?.[character.key]?.revision??0;
   if(latest!==identityRevision){
    setIdentityRevision(latest);
    throw Error('人物资料已有更新，请核对本机编辑内容后再次保存');
   }
   await store.saveVoiceIdentity(character.key,updated,identityRevision);
   await persistIdentity(null);
  }else{
   await store.setVoiceProfile(character.key,p=>({...p,identityDraft:null,...(p.manual?{manual:{...p.manual,...updated}}:{association:updated})}));
  }
  setEdit(false);
 });
 const cancelEdit=()=>execute(async()=>{await persistIdentity(null);setEdit(false);});
 const previewDelete=id=>{setDeleteError('');setDeleting(voiceDeletionPreview(profile,id));};
 const confirmDelete=()=>execute(async()=>{
  const latest=store.snapshot().voiceProfiles?.[character.key];
  try{
   const preview=voiceDeletionPreview(latest,deleting.candidate.id);
   if(preview.revision!==deleting.revision||preview.replacement?.id!==deleting.replacement?.id){
    setDeleting(preview);
    setDeleteError('样音池已有更新，请核对删除后的结果并再次确认。');
    return false;
   }
   const result=await removeCharacterVoice({character,store,id:deleting.candidate.id,expectedRevision:deleting.revision});
   setDeleting(null);
   if(result?.cleanupWarning)onNotice(result.cleanupWarning);
  }catch(error){setDeleteError(error.message);return false;}
 });
 const exportSample=(sample,name)=>execute(()=>api.mediaExportFile({...sample,kind:'audio',
  ...(name?{filename:characterVoiceFilename(name,sample.filename,sample.filePath)}:{})}),{readOnly:true});
 const provisional=profile.voiceState==='historical',conflict=profile.voiceState==='conflict';
 const voiceState=profile.confirmed&&!provisional?'confirmed':profile.candidates?.length?'candidate':'empty';
 const voiceStateText=conflict?'采用冲突':provisional?'历史可用，待确认':profile.confirmed?'已采用音色':profile.candidates?.length?'待采用音色':'未生成音色';
 const deleteAfter=deleting?.adopted&&deleting.replacement?'将自动改采样音 '+deleting.replacementNumber+'。':
  deleting?.replacement?'当前采用样音保持不变。':'角色音色将留空。';
 return <article className={`project-voice-card is-${voiceState}`} id={'voice-card-'+character.key} tabIndex={-1}>
  <header>
   <div className="voice-card-heading">
    <h3>{character.name}</h3>
    <span className="voice-ep-chip">{episodeNumber?`第 ${episodeNumber} 集`:character.episodes.length+' 集'}</span>
    <span className={`voice-status-badge is-${voiceState}`}>{voiceStateText}</span>
   </div>
   <div className="project-voice-actions"><button className="ghost" disabled={disabled} onClick={openEdit}>编辑人物与场景</button><button className="ghost" onClick={()=>onLocate(character.key)}>定位</button></div>
  </header>
  <details><summary>人物身份与依据 · {character.speakingSceneIds.length} 个{episodeNumber?'本集讲话':'关联'}场景</summary><p>{character.description||'尚无人物介绍，可编辑补充'}</p><p>依据：{profile.preparationEvidence||character.evidence||'以人物介绍和人工选定场景为依据'}</p><p>关联场景：{character.speakingSceneIds.join('、')||'尚无正常对白场景'}</p></details>
  {edit&&identity&&<div className="voice-identity-editor" onBlur={event=>{if(event.target.matches('input, textarea, select'))persistIdentity(identity).catch(()=>{});}}>
   <label>卡片名称<input aria-label="卡片名称" disabled={disabled} value={identity.name} onChange={e=>setIdentity({...identity,name:e.target.value})}/></label>
   <label>人物名称<input aria-label="人物名称" disabled={disabled} value={identity.characterName} onChange={e=>setIdentity({...identity,characterName:e.target.value})}/></label>
   <label>年龄阶段<select value={identity.ageStage} disabled={disabled} onChange={e=>setIdentity({...identity,ageStage:e.target.value})}>{Object.entries(voiceStageLabels).map(([id,name])=><option key={id} value={id}>{name||'默认'}</option>)}</select></label>
   <label className="voice-wide">人物介绍<textarea rows={2} aria-label="人物介绍" disabled={disabled} value={identity.description} onChange={e=>setIdentity({...identity,description:e.target.value})}/></label>
   <fieldset className="voice-wide"><legend>选择关联场景</legend><div className="voice-scene-picker">{scenes.map(scene=><label key={scene.id}><input type="checkbox" disabled={disabled} checked={identity.sceneIds.includes(scene.id)} onChange={e=>setIdentity({...identity,sceneIds:e.target.checked?[...identity.sceneIds,scene.id]:identity.sceneIds.filter(id=>id!==scene.id)})}/>{scene.id}</label>)}</div></fieldset>
   <div className="project-voice-actions"><button disabled={disabled} onClick={saveIdentity}>保存人物信息</button><button disabled={disabled} onClick={cancelEdit}>取消</button></div>
  </div>}
  {profile.sampleExpansion&&<small className="voice-sample-expansion">样音台词已在原句后续写 · 目标约3–5秒；剧本原话与依据保留</small>}<div className="voice-card-fields"><label>人物的一句话<textarea aria-label={`${character.name}一句话`} rows={2} maxLength={1000} disabled={disabled} value={fields.quote} onChange={e=>change('quote',e.target.value)} onBlur={()=>save('quote',fields.quote)}/></label><label>音色描述（选填）<textarea aria-label={`${character.name}音色描述`} rows={2} maxLength={1500} disabled={disabled} placeholder="特殊情境、情绪或声线要求；留空使用人物基础音色" value={fields.instructions} onChange={e=>change('instructions',e.target.value)} onBlur={()=>save('instructions',fields.instructions)}/></label></div>
  <div className="voice-model-actions"><ModelSelect label={`${character.name}语音模型`} displayLabel="语音模型" profiles={profiles} value={fields.profileId} disabled={disabled} onChange={id=>{change('profileId',id);save('profileId',id);}}/><label className="voice-language">语言<select aria-label={`${character.name}语言`} disabled={disabled} value={fields.language} onChange={e=>{change('language',e.target.value);save('language',e.target.value);}}>{AUDIO_LANGUAGES.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label><button className="primary" disabled={!canGenerate||['queued','running'].includes(generationStatus?.status)||!selected||!fields.quote.trim()} onClick={()=>enqueue(character,fields,selected)}>{generationStatus?.status==='queued'?'排队中…':generationStatus?.status==='running'?'生成中…':'生成语音'}</button><button className="secondary" disabled={disabled} onClick={upload}>上传本地语音</button></div>
  {generationStatus?.error&&<p className="collab-error" role="alert">{generationStatus.error}</p>}
  {profile.confirmed&&<div className="project-voice-confirmed">
   <b>{character.name}音色</b><audio key={mediaSource(profile.confirmed)} aria-label={character.name+'固定音色'} controls preload="none" src={mediaSource(profile.confirmed)}/>
   <button className="secondary" disabled={busy} onClick={()=>exportSample(profile.confirmed,character.name+'音色')}>导出语音</button>
  </div>}
  {!!profile.candidates?.length&&<details className="project-voice-results" open={!profile.confirmed||provisional}>
   <summary>生成 / 上传结果（{profile.candidates.length}）</summary>
   {[...profile.candidates].reverse().map((sample,index)=>{
    const number=profile.candidates.length-index, adopted=sample.id===profile.confirmed?.id&&!provisional;
    return <div key={sample.id}>
     <span>{'样音 '+number}</span>
     <audio key={(profile.confirmed?.id||'')+':'+mediaSource(sample)} aria-label={character.name+'样音'+number} controls preload="none" src={mediaSource(sample)}/>
     <button className="secondary" disabled={disabled||adopted} onClick={()=>execute(job=>adoptCharacterVoice({character,store,api,id:sample.id,expectedRevision:profile.revision,job}))}>{adopted?'已采用':'确定采用'}</button>
     <button disabled={busy} onClick={()=>exportSample(sample)}>导出语音</button>
     <button className="danger" aria-label={'删除'+character.name+'样音'+number} disabled={disabled} onClick={()=>previewDelete(sample.id)}>删除</button>
    </div>;
   })}
  </details>}
  {deleting&&<DeleteConfirm open title="删除样音" name={character.name+' · 样音 '+deleting.number}
   detail={(store.isCloud?'删除会影响协作项目的全部成员。':'样音将从本机项目移除。')+deleteAfter}
   busy={busy} error={deleteError} onCancel={()=>setDeleting(null)} onConfirm={confirmDelete}/>}
 </article>;
}

function UnclaimedVoice({sample,characters,store,projectId,execute,disabled}){
 const [key,setKey]=useState('');
 const related=sample.legacyReferenceId?.slice(6,sample.legacyReferenceId.lastIndexOf(':'));
 const options=related?characters.filter(character=>character.key===related):characters;
 const character=options.find(item=>item.key===key);
 const claim=()=>execute(async()=>{
  const revision=store.snapshot().voiceProfiles?.[key]?.revision??0;
  await store.claimVoiceCandidate(key,sample.id,voiceSlotIdentity(character),revision);
 });
 return <div>
  <span>{sample.filename}</span>
  <audio aria-label={'历史样音 '+sample.filename} controls preload="none" src={mediaSource(cloudVoiceSample(sample,projectId))}/>
  {!disabled&&<><select aria-label={'认领人物 '+sample.filename} value={key} onChange={event=>setKey(event.target.value)}>
   <option value="">选择人物</option>{options.map(item=><option key={item.key} value={item.key}>{item.name}</option>)}
  </select><button disabled={!character} onClick={claim}>认领</button></>}
 </div>;
}

export default function ProjectVoices({project,assets,api,state,accountId,canEdit}){
 const cloud=project.storageMode==='cloud';
 const store=useMemo(()=>getProjectVoiceStore({api,projectId:project.id,accountId,cloud,
  localStore:getArtReviewStore({api,projectId:project.id,accountId})}),[api,project.id,accountId,cloud]);
 const ledger=useSyncExternalStore(store.subscribe,store.snapshot);
 const [loadedStore,setLoadedStore]=useState(null),[loadError,setLoadError]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[all,setAll]=useState(false),[filter,setFilter]=useState('all'),[search,setSearch]=useState(''),[episodeScope,setEpisodeScope]=useState('all');
 const [adding,setAdding]=useState(false),manualKey=useRef(null);
 const cloudState=store.remote?.snapshot(),loaded=loadedStore===store&&(!cloud||cloudState.status==='ready');
 const [modelId,setModelId,model]=useWindowModel('voice-reading:'+accountId,state.apiProfiles||[],state.activeApiId);const job=useRef(null),alive=useRef(true),nav=useRef(null);
 const generationQueue=useMemo(()=>getVoiceGenerationQueue(api,accountId,project.id),[api,accountId,project.id]);
 const generation=useSyncExternalStore(generationQueue.subscribe,generationQueue.snapshot);
 const generating=Object.values(generation.items).some(i=>['queued','running'].includes(i.status));
 const concurrencyScope='xz-voice-concurrency:'+accountId+':'+project.id;
 const readConcurrency=()=>{try{const value=localStorage.getItem(concurrencyScope);return value&&Number.isSafeInteger(Number(value))&&Number(value)>0?value:'3';}catch{return '3';}};
 const [concurrencySelection,setConcurrencySelection]=useState(()=>({scope:concurrencyScope,value:readConcurrency()}));
 const concurrency=concurrencySelection.scope===concurrencyScope?concurrencySelection.value:readConcurrency(),validConcurrency=Number.isSafeInteger(Number(concurrency))&&Number(concurrency)>0;
 const changeConcurrency=value=>{setConcurrencySelection({scope:concurrencyScope,value});if(Number.isSafeInteger(Number(value))&&Number(value)>0)try{localStorage.setItem(concurrencyScope,value);}catch{}};
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;if(job.current)cancelArtModelJob(api,job.current);};},[store,api]);
 useEffect(()=>{
  let current=true;
  store.load(project,assets).then(async()=>{
   if(!current)return;
   setLoadedStore(store);setLoadError('');
   if(canEdit)await recoverCharacterVoiceResults({characters:projectVoiceRoster(project,store.snapshot()).characters,store,api,projectId:project.id,accountId});
  }).catch(error=>{if(current)setLoadError(error.message);});
  return()=>{current=false;};
 },[store,project,assets,api,canEdit,accountId]);
 useEffect(()=>{if(validConcurrency)generationQueue.setLimit(Number(concurrency));},[generationQueue,concurrency,validConcurrency]);
 const enqueue=(character,fields,selected,batch=false)=>{
  if(!canEdit||!loaded||!validConcurrency)return;
  const settings=structuredClone(fields),speaker=structuredClone(character),model=structuredClone(selected);
  const context=(api.audioGenerationContext?api.audioGenerationContext():Promise.resolve({accountId})).catch(error=>({error}));
  return generationQueue.enqueue(character.key,async current=>{
   const captured=await context;if(captured.error)throw captured.error;const now=api.audioGenerationContext?await api.audioGenerationContext():captured;
   if(captured.accountId!==accountId||now.accountId!==accountId||captured.dataScope!==now.dataScope){generationQueue.stop();throw Error('账号或资料目录已变化，音色排队任务已停止');}
   if(batch){
    if(store.remote)await store.remote.load();
    const currentProfile=store.snapshot().voiceProfiles?.[speaker.key];
    if(currentProfile?.confirmed||currentProfile?.candidates?.length)return;
   }
   await store.setVoiceProfile(speaker.key,p=>({...p,draft:{...p.draft,...settings}}));
   await generateCharacterVoice({character:speaker,store,api,selected:model,job:current,keepResult:()=>true,target:{projectId:project.id,...captured,accountId}});
   notifyBindingSaved(project.id,accountId,null);
  }).catch(error=>{if(/账号|资料目录|权限|锁定|project_access_denied/.test(error.message))generationQueue.stop();});
 };

 const voiceEpisodes=analysisEpisodes(project.episodes),episodeNumber=voiceEpisodes.some(ep=>String(ep.episodeNumber)===episodeScope)?Number(episodeScope):null;
 const scopeCards=current=>episodeNumber?episodeVoiceRoster(project,current,episodeNumber):projectVoiceRoster(project,current).characters.filter(c=>all||c.major||current.voiceProfiles?.[c.key]?.cloudVoiceSlot);
 const roster=projectVoiceRoster(project,ledger),eligible=scopeCards(ledger),profiles=useMemo(()=>(state.mediaProfiles||[]).filter(p=>p.kind==='audio'),[state.mediaProfiles]);
 const matchesFilter=(c,id)=>{const p=ledger.voiceProfiles?.[c.key]||{};return id==='all'||id==='ungenerated'&&!p.candidates?.length&&!p.confirmed||id==='unadopted'&&Boolean(p.candidates?.length)&&!p.confirmed;};
 const filterCounts=Object.fromEntries(['all','ungenerated','unadopted'].map(id=>[id,eligible.filter(c=>matchesFilter(c,id)).length]));
 const characters=eligible.filter(c=>(!search||`${c.name} ${c.characterName} ${c.description}`.toLowerCase().includes(search.toLowerCase()))&&matchesFilter(c,filter));
 const automatic=roster.characters.filter(c=>!c.manual),majorCards=automatic.filter(c=>c.major),shortCards=automatic.filter(c=>!c.major),peopleCount=cards=>new Set(cards.map(c=>c.characterName)).size,manualCount=roster.characters.length-automatic.length;
 const scenes=Object.values(ledger.episodes||{}).filter(r=>(project.episodes||[]).some(e=>e.content===r.sourceContent)).flatMap(r=>r.scenes||[]);
 const changed=()=>notifyBindingSaved(project.id,accountId,null);
 const execute=async(fn,{readOnly=false}={})=>{if(job.current||!canEdit&&!readOnly)return;const current={cancelled:false,taskIds:[]};job.current=current;setBusy(true);setError('');setNotice('');try{await store.flush?.();const changedProject=await fn(current)!==false;if(!current.cancelled&&!readOnly&&changedProject)changed();}catch(e){if(alive.current&&!current.cancelled)setError(e.message);}finally{if(job.current===current)job.current=null;if(alive.current)setBusy(false);}};
 const locate=key=>{document.getElementById('voice-card-'+key)?.scrollIntoView({behavior:'smooth',block:'center'});document.getElementById('voice-card-'+key)?.focus({preventScroll:true});};
 const read=()=>execute(async current=>{const result=await readProjectVoices({project,store,api,profile:model,job:current,targetEpisodeNumbers:episodeNumber?[episodeNumber]:undefined,onProgress:()=>alive.current&&setNotice(current.notice)});const cards=scopeCards(store.snapshot());const failures=(result?.errors||[]).map(e=>typeof e==='string'?e:e.message||String(e));let done=0;for(const c of cards){if(current.cancelled)break;try{await completeVoiceCard({character:c,store,api,model,project,job:current});if(!current.cancelled)done++;}catch(e){failures.push(c.name+'：'+e.message);}}if(!current.cancelled){setNotice(failures.length?`补全结束：${done} 张音色卡片已就绪，${failures.length} 项问题待处理；音色描述保留选填`:'人物信息与短句已补全，样音目标约3–5秒；音色描述保留选填');if(failures.length)setError(failures.join('；'));}});
 const batch=mode=>{
  if(mode==='generate'){
   for(const c of scopeCards(store.snapshot())){const p=store.snapshot().voiceProfiles?.[c.key]||{};if(p.confirmed||p.candidates?.length)continue;const selected=p.draft?.profileId?profiles.find(m=>m.id===p.draft.profileId):profiles.find(m=>m.id===state.activeAudioApiId)||profiles[0];if(selected)void enqueue(c,voiceGenerationSettings(c,p,selected),selected,true);}
   return;
  }
  const initial=store.snapshot();
  return execute(async current=>{
   const result=await runVoiceBatch({characters:scopeCards(initial),getProfile:key=>initial.voiceProfiles?.[key],mode:'adopt',concurrency:1,job:current,
    adopt:(c,id,expectedRevision)=>adoptCharacterVoice({character:c,store,api,id,expectedRevision,job:current})});
   if(!current.cancelled){setNotice('已采用 '+result.done+' 张音色卡片');if(result.errors.length)setError(result.errors.join('；'));}
  });
 };

 const reveal=(key,includeShort=false)=>{manualKey.current=null;setAdding(false);setSearch('');setFilter('all');if(includeShort)setAll(true);setEpisodeScope('all');setTimeout(()=>locate(key),50);};
 const selectExisting=key=>execute(async()=>{const selected=existingVoiceSelection(project,store.snapshot(),key,state.activeAudioApiId||profiles[0]?.id||'');await store.setVoiceProfile(key,p=>existingVoiceSelection(project,{...store.snapshot(),voiceProfiles:{...store.snapshot().voiceProfiles,[key]:p}},key,selected.profile.draft.profileId).profile);reveal(key,!selected.character.major);});
 const addManual=identity=>execute(async()=>{
  if(!identity.name||!identity.characterName)throw Error('请填写卡片名称和人物名称');
  const key=manualKey.current||='manual:'+crypto.randomUUID(),draft={profileId:state.activeAudioApiId||profiles[0]?.id||'',language:'Chinese'};
  if(store.saveVoiceIdentity){
   await store.saveVoiceIdentity(key,voiceSlotIdentity({...identity,manual:true},identity),0);
   await store.setVoiceProfile(key,p=>({...p,draft}));
  }else await store.setVoiceProfile(key,()=>({manual:identity,draft}));
  reveal(key);
 });
 const disabled=!canEdit||!loaded||busy;
 const migration=store.migration?.()||[];
 const migrate=()=>execute(async current=>{
  const result=await store.migrate(project,current);
  if(current.cancelled)return;
  setNotice('已迁移 '+result.done+' 项');
  if(result.errors.length)setError(result.errors.join('；'));
 });
 return <section className="project-voices" aria-label="音色核实"><header><div><h2>{episodeNumber?`第 ${episodeNumber} 集人物音色`:'人物音色'}</h2><small aria-label="人物音色统计">{episodeNumber?`本集有对白 ${peopleCount(eligible)} 人物 / ${eligible.length} 张音色卡片 · 已采用 ${eligible.filter(c=>ledger.voiceProfiles?.[c.key]?.confirmed).length} 张`:<> 出场 ≥3 集：{peopleCount(majorCards)} 人物 / {majorCards.length} 音色卡片 · 不足3集：{peopleCount(shortCards)} 人物 / {shortCards.length} 张 · 手动 {manualCount} 张 · {roster.complete?'全剧对白已读取':`对白已读取 ${roster.read}/${roster.total} 集`}</>}</small></div><div className="voice-header-actions">
   <div className="voice-episode-scope"><label>查看范围<select aria-label="音色分集筛选" value={episodeNumber?String(episodeNumber):'all'} onChange={e=>setEpisodeScope(e.target.value)}><option value="all">全剧音色</option>{voiceEpisodes.map(ep=><option key={ep.episodeNumber} value={ep.episodeNumber}>第 {ep.episodeNumber} 集 · {ep.title||'剧本'}</option>)}</select></label></div>
   <button className="primary voice-add-button" disabled={disabled} onClick={()=>setAdding(true)}><Plus size={16} aria-hidden="true"/><AudioLines size={17} aria-hidden="true"/>添加人物音色</button>
  </div></header>
  <div className="voice-review-toolbar" role="toolbar" aria-label="人物音色操作">
   <div className="voice-toolbar-row voice-toolbar-primary">
    <div className="voice-status-filters">{[['all','全部'],['ungenerated','未生成音色'],['unadopted','未采用音色']].map(([id,name])=><button key={id} className={filter===id?'active':''} aria-pressed={filter===id} onClick={()=>setFilter(id)}>{name}（{filterCounts[id]}）</button>)}</div>
    <label className="project-voice-filter"><input type="checkbox" checked={all||Boolean(episodeNumber)} disabled={Boolean(episodeNumber)} onChange={e=>setAll(e.target.checked)}/>含不足3集人物</label>
    <div className="voice-batch-group">
     <label className="voice-concurrency">并发<input type="number" min="1" step="1" aria-label="人物音色生成并发数" aria-invalid={!validConcurrency} title="正整数，按服务器承载能力设置" disabled={disabled} value={concurrency} onChange={e=>changeConcurrency(e.target.value)}/></label>
     <button className="secondary" disabled={disabled||!validConcurrency||!profiles.length||!eligible.length} onClick={()=>batch('generate')}>{episodeNumber?'生成本集人物音色':'一键生成所有人物音色'}</button>
     <button className="secondary" disabled={disabled||!eligible.length} onClick={()=>batch('adopt')}>{episodeNumber?'采用本集人物音色':'一键确定采用'}</button>
    </div>
   </div>
   <div className="voice-toolbar-row voice-toolbar-secondary">
    <div className="voice-reading-actions">{migration.length>0&&<button className="secondary" disabled={disabled} onClick={migrate}>迁移本机音色（{migration.length}）</button>}<ModelSelect profiles={state.apiProfiles||[]} value={modelId} onChange={setModelId} label="信息补全模型" disabled={busy}/><button className="secondary" disabled={disabled||!model} onClick={read}>一键补全</button><button className="secondary" disabled={disabled} onClick={()=>execute(async()=>{const count=await recoverCharacterVoiceResults({characters:roster.characters,store,api,projectId:project.id,accountId,allowLegacy:true});setNotice(count?'已找回 '+count+' 条语音'+(cloud?'，可从本机迁移':''):'没有可匹配的已有语音');})}>找回已有语音</button></div>
    {(busy||generating)&&<button className="ghost voice-stop" onClick={()=>{generationQueue.stop();if(job.current){cancelArtModelJob(api,job.current);setNotice('已停止排队任务，正在生成的音频完成后会保留');}}}>停止</button>}
   </div>
  </div>
  <div className="voice-locator-row"><button aria-label="向左浏览人物" onClick={()=>nav.current?.scrollBy({left:-320,behavior:'smooth'})}>‹</button><nav ref={nav} aria-label="按出场集数快速定位人物">{characters.map(c=><button key={c.key} onClick={()=>locate(c.key)} title={`${c.name} · ${ledger.voiceProfiles?.[c.key]?.confirmed?'已采用':'待配置'}`}>{c.name}<small>{c.episodes.length}集</small></button>)}</nav><button aria-label="向右浏览人物" onClick={()=>nav.current?.scrollBy({left:320,behavior:'smooth'})}>›</button><input type="search" aria-label="搜索人物音色" placeholder="搜索人物 / 音色" value={search} onChange={e=>setSearch(e.target.value)}/></div>
  <p className="voice-visible-count" aria-label="当前显示音色卡片数">当前显示 {characters.length} 张音色卡片</p>
  {roster.identityError&&<p className="collab-error" role="alert">{roster.identityError}</p>}{(loadError||cloudState?.error)&&<p className="collab-error" role="alert">{loadError||cloudState.error}</p>}{error&&<p className="collab-error" role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {!!cloudState?.unclaimed.length&&<details className="project-voice-card project-voice-results">
   <summary>待认领历史样音（{cloudState.unclaimed.length}）</summary>
   {cloudState.unclaimed.map(sample=><UnclaimedVoice key={sample.id} sample={sample} characters={roster.characters} store={store} projectId={project.id} execute={execute} disabled={disabled}/>)}
  </details>}
  {!characters.length&&<p className="project-voice-empty">没有符合条件的人物，可调整筛选、补全信息或添加人物音色。</p>}
  {adding&&<AddCharacterVoiceDialog characters={roster.characters} profiles={ledger.voiceProfiles||{}} scenes={scenes} disabled={disabled} pending={busy} error={error} onClose={()=>{manualKey.current=null;setAdding(false);setError('');}} onSelect={selectExisting} onManual={addManual}/>}
  <div className="project-voice-grid">{characters.map(c=><VoiceCard key={`${project.id}:${accountId}:${c.key}`} character={c} episodeNumber={episodeNumber} profile={ledger.voiceProfiles?.[c.key]} profiles={profiles} defaultId={state.activeAudioApiId} store={store} api={api} disabled={disabled||['queued','running'].includes(generation.items[c.key]?.status)} execute={execute} enqueue={enqueue} generationStatus={generation.items[c.key]} canGenerate={canEdit&&loaded&&validConcurrency} scenes={scenes} onLocate={locate} busy={busy} onNotice={setNotice} projectId={project.id}/>)}</div>
 </section>;
}
