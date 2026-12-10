import {isRetiredLikeProfile,LEGACY_USTORI_MESSAGE} from '../../core/likeConnector.js';
import HoverInfo from './HoverInfo.jsx';
import {promptDisplayParts,recommendedPromptDuration} from '../../core/promptDisplay.js';
import DurationEstimateBadge from './DurationEstimateBadge.jsx';
import {storyboardDurationFallback,storyboardDurationMode,storyboardDurationOptions,storyboardDurationPolicy,storyboardDurationSelection,storyboardExecutionLimit} from '../../core/storyboardTiming.js';
import {LibTVSlotSelect,useLibTVSelection} from './LibTVSlotSelect.jsx';
import {libtvScope} from '../../core/libtvSlotSelection.js';
import {withoutStoryboardBilling} from '../../core/storyboardBillingPrivacy.js';
import LibTVProjectControl from './LibTVProjectControl.jsx';
import {selectAudioReferences} from '../../core/audioReferenceSelection.js';
import {assertReadyVoiceSlots} from '../../core/projectVoiceSlots.js';
import {TemporaryReferenceManager} from '../components/TemporaryReferenceManager.jsx';
import '../temporary-references.css';
import {referencePolicy} from '../../core/promptBook.js';
import {validateCompiledBinding} from '../../core/promptArtBinding.js';
import {LibTVParameters} from './LibTVParameters.jsx';
import {libtvGenerationParams} from '../../core/libtv.js';
import {invalidateLibTVReads,useLibTVRead} from './libtvReads.js';
import {libTVError} from './libtvError.js';
import {libTVUploadProgressText} from './libtvUploadProgress.js';
import CloudAssetImage from './CloudAssetImage.jsx';
import {mediaModelChoices} from '../../core/modelChoices.js';
import React, {useState, useEffect, useLayoutEffect, useRef} from 'react';
import {createPortal} from 'react-dom';
import {Plus, X, Sparkles, Upload, RefreshCw, Download, Copy, Film, CircleAlert,Layers3,Clapperboard,Target} from 'lucide-react';
import {profileModels} from '../../core/videoCatalog.js';
import {DURATION_REQUIRING_DECLARATION,normalizeCapabilities} from '../../core/modelCapabilities.js';
import {effectiveVideoProtocol} from '../../core/videoProviderConfig.js';
import {activeMediaProfile, generationMediaProfiles, isFeituoEndpoint, videoModelCapabilities, imageModelFormats, IMAGE_FORMATS} from '../../core/canvasStore.js';
import {editStoryboardImageAliases,projectStoryboardImageAliases,storyboardPromptEditRange,visibleStoryboardReference} from '../../core/storyboardReferences.js';
import {numberedReferences, bindReferencePrompt, mediaSource, appendImportedReferences, normalizeGenerationReferences} from '../../core/generationReferences.js';
import {activePromptMention, insertPromptReference, matchingPromptReferences} from '../../core/promptMentions.js';
import {matchBasicReferences, removeGenerationReference, generationReferenceKey, selectionAfterPromptEdit} from '../../core/automaticReferences.js';

function ReferenceAudio({reference}) {
  const source = mediaSource(reference);
  const [failedSource, setFailedSource] = useState('');
  if (!source || failedSource === source) return <span className="reference-unsupported">音频不可用</span>;
  return <audio src={source} aria-label={reference.name || reference.alias} controls preload="none" onError={() => setFailedSource(source)}/>;
}

function caretPoint(textarea, caret) {
  const style=getComputedStyle(textarea);
  const mirror=document.createElement('div');
  for(const key of ['boxSizing','fontFamily','fontSize','fontWeight','fontStyle','lineHeight','letterSpacing','wordSpacing','textIndent','tabSize','paddingTop','paddingRight','paddingBottom','paddingLeft','borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth'])mirror.style[key]=style[key];
  mirror.style.width=`${textarea.offsetWidth}px`;
  mirror.style.position='absolute';
  mirror.style.visibility='hidden';
  mirror.style.whiteSpace='pre-wrap';
  mirror.style.overflowWrap='break-word';
  mirror.textContent=textarea.value.slice(0,caret);
  const marker=document.createElement('span');
  marker.textContent=textarea.value.slice(caret,caret+1)||'\u200b';
  mirror.append(marker);
  document.body.append(mirror);
  const point={x:marker.offsetLeft-textarea.scrollLeft,y:marker.offsetTop-textarea.scrollTop,lineHeight:parseFloat(style.lineHeight)||24};
  mirror.remove();
  return point;
}

const PromptTextarea=React.forwardRef(function PromptTextarea({id,prompt,onPromptChange,references,disabled},forwardedRef) {
  const textareaRef=useRef(null),highlightRef=useRef(null);
  const [composing,setComposing]=useState(false),composingRef=useRef(false);
  useLayoutEffect(()=>{const textarea=textareaRef.current,layer=highlightRef.current;if(!textarea||!layer)return;const fit=()=>{const computed=getComputedStyle(textarea);for(const key of ['fontFamily','fontSize','fontWeight','fontStyle','lineHeight','letterSpacing','wordSpacing','textIndent','tabSize','paddingTop','paddingRight','paddingBottom','paddingLeft','wordBreak','overflowWrap','textAlign'])layer.style[key]=computed[key];Object.assign(layer.style,{left:textarea.offsetLeft+textarea.clientLeft+'px',top:textarea.offsetTop+textarea.clientTop+'px',width:textarea.clientWidth+'px',height:textarea.clientHeight+'px'});layer.scrollTop=textarea.scrollTop;layer.scrollLeft=textarea.scrollLeft;};const observer=new ResizeObserver(fit);observer.observe(textarea);fit();window.addEventListener('resize',fit);return()=>{observer.disconnect();window.removeEventListener('resize',fit);};},[]);
  const selectionRef=useRef({start:String(prompt||'').length,end:String(prompt||'').length});
  const suppressRef=useRef(null);
  const optionRefs=useRef([]);
  const [mention,setMention]=useState(null);
  const [activeIndex,setActiveIndex]=useState(0);
  const [position,setPosition]=useState({left:4,top:4});
  const matches=mention?matchingPromptReferences(references,mention.query,{numbered:true}):[];

  const syncSelection=(textarea,nextText=textarea.value)=>{
    const start=textarea.selectionStart,end=textarea.selectionEnd;
    selectionRef.current={start,end};
    if(disabled||composingRef.current){setMention(null);return;}
    if(suppressRef.current?.text===nextText&&suppressRef.current?.caret===start&&start===end){setMention(null);return;}
    suppressRef.current=null;
    const found=activePromptMention(nextText,start,end);
    if(!found){setMention(null);return;}
    const point=caretPoint(textarea,start);
    const roomBelow=window.innerHeight-textarea.getBoundingClientRect().top-point.y;
    setPosition({left:Math.max(4,Math.min(point.x,textarea.clientWidth-294)),top:Math.max(4,roomBelow<250?point.y-235:point.y+point.lineHeight+4)});
    setMention(found);
    setActiveIndex(0);
  };

  const insertAlias=alias=>{
    const textarea=textareaRef.current;
    const selection=textarea&&document.activeElement===textarea?{start:textarea.selectionStart,end:textarea.selectionEnd}:selectionRef.current;
    const result=insertPromptReference(prompt,selection.start,selection.end,alias);
    suppressRef.current={text:result.text,caret:result.caret};
    selectionRef.current={start:result.caret,end:result.caret};
    setMention(null);
    onPromptChange(result.text);
    requestAnimationFrame(()=>{
      textarea?.focus({preventScroll:true});
      textarea?.setSelectionRange(result.caret,result.caret);
    });
  };
  React.useImperativeHandle(forwardedRef,()=>({insertAlias,isComposing:()=>composingRef.current,
    captureSelection:()=>{
      const textarea=textareaRef.current;
      return textarea&&document.activeElement===textarea?{start:textarea.selectionStart,end:textarea.selectionEnd,scrollTop:textarea.scrollTop,scrollLeft:textarea.scrollLeft}:null;
    },
    restoreSelection:selection=>{
      const textarea=textareaRef.current;
      if(!selection||document.activeElement!==textarea)return;
      textarea.setSelectionRange(selection.start,selection.end);
      textarea.scrollTop=selection.scrollTop;textarea.scrollLeft=selection.scrollLeft;
      selectionRef.current={start:selection.start,end:selection.end};
    }
  }));
  useEffect(()=>{optionRefs.current[activeIndex]?.scrollIntoView({block:'nearest'});},[activeIndex,mention?.query]);

  const onKeyDown=e=>{
    if(composingRef.current||e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
    if(!mention)return;
    if(e.key==='Escape'){e.preventDefault();setMention(null);suppressRef.current={text:prompt,caret:e.currentTarget.selectionStart};return;}
    if(!matches.length)return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();
      setActiveIndex(i=>(i+(e.key==='ArrowDown'?1:-1)+matches.length)%matches.length);
    }else if(e.key==='Enter'||e.key==='Tab'){
      e.preventDefault();
      insertAlias(matches[activeIndex]?.alias||matches[0].alias);
    }
  };

  return <div className={`generation-textarea-wrap prompt-highlight-editor${composing?' is-composing':''}`}>
    <div ref={highlightRef} className="prompt-highlight-layer" aria-hidden="true">{promptDisplayParts(prompt,references).map((part,index)=>part.reference?<mark key={index} className="prompt-reference-token">{part.text}</mark>:<React.Fragment key={index}>{part.text}</React.Fragment>)}{String(prompt||'').endsWith('\n')?' ' : null}</div>
    <textarea ref={textareaRef} id={id} aria-label="提示词" placeholder="描述画面、动作、镜头与声音；输入 @ 选择素材，或点击下方素材编号…" value={prompt||''} onChange={e=>{onPromptChange(e.target.value);syncSelection(e.target,e.target.value);}} onClick={e=>syncSelection(e.currentTarget)} onSelect={e=>syncSelection(e.currentTarget)} onKeyUp={e=>{if(!['Escape','ArrowDown','ArrowUp','Enter','Tab'].includes(e.key))syncSelection(e.currentTarget);}} onCompositionStart={()=>{composingRef.current=true;setComposing(true);setMention(null);}} onCompositionEnd={e=>{composingRef.current=false;setComposing(false);syncSelection(e.currentTarget);}} onScroll={e=>{if(highlightRef.current){highlightRef.current.scrollTop=e.currentTarget.scrollTop;highlightRef.current.scrollLeft=e.currentTarget.scrollLeft;}if(mention)syncSelection(e.currentTarget);}} onKeyDown={onKeyDown} disabled={disabled}/>
    {mention&&references.length>0&&<div className="generation-mention-menu" role="listbox" aria-label="选择参考素材" style={position}>
      {matches.length?matches.map((ref,index)=><button key={`${ref.kind}-${ref.alias}-${index}`} ref={node=>{optionRefs.current[index]=node;}} role="option" aria-selected={index===activeIndex} className={index===activeIndex?'active':''} onMouseDown={e=>e.preventDefault()} onClick={()=>insertAlias(ref.alias)}><span className="generation-mention-kind">{{image:'图',audio:'音',video:'视'}[ref.kind]}</span><strong>{ref.alias}</strong><span className="generation-mention-name" title={ref.name}>{ref.name}</span></button>):<div className="generation-mention-empty">没有匹配的素材</div>}
    </div>}
  </div>;
});

function LibTVSchemaStatus({read,available,disabled}){
 if(!read.error&&!read.refreshing)return null;
 return <small role="status" aria-busy={read.refreshing}>
  {read.refreshing?'正在刷新模型参数…':`${available?'模型参数暂未刷新':'模型参数暂不可读取'} · ${libTVError(read.error)}`}
  {' '}<button className="ghost" type="button" disabled={disabled||read.refreshing} onClick={()=>void read.refresh().catch(()=>{})}>重试</button>
 </small>;
}

export function GenerationComposer({state,api,accountId='',kind='video',value,onChange,onSubmit,disabled=false,onPick,children,episodeReferences=false,onImportingChange,referenceCandidates,referenceViewport=false,preserveReferenceTags=false,onAssetSlotEmpty,referenceActionTarget=null,settingsOnly=false,onApplySettings,onApplySceneSettings,onApplyEpisodeSettings,bindingNoticeTarget=null,timing,onSettingsResolved,onReestimate,estimating=false,promptHeadingAccessory,libtvAccount}) {
  const [busy,setBusy]=useState(false), [importing,setImporting]=useState(false), [error,setError]=useState('');
 const [progress,setProgress]=useState(null),[cancelling,setCancelling]=useState(false);
 const operation=useRef(null),unsubscribeProgress=useRef(null);
  const lock=useRef(false);
  const promptId=React.useId(),promptEditorRef=useRef(null);
  const referencePanelRef=useRef(null),controlsRef=useRef(null);
  const baseProfiles=generationMediaProfiles(state,kind);
  const selectedProfile=value.profileId?baseProfiles.find(p=>p.id===value.profileId):activeMediaProfile(state,kind);
  const selection=useLibTVSelection(api,state,selectedProfile,JSON.stringify([accountId,kind,value.shotId||value.storyboardPublicationId||'']),false,libtvAccount);
  const scope=selection.enabled?libtvScope(selection.slot):{};
  const accountReady=!libtvAccount||!selection.enabled||Boolean(scope.libtvIdentity&&selection.slot.quota?.state!=='disconnected');
  const profiles=generationMediaProfiles(selection.state,kind);
  const profile=profiles.find(p=>p.id===selectedProfile?.id);
  const choices=mediaModelChoices(selection.state,kind);
  const feituo=isFeituoEndpoint(profile?.endpoint);
  const fnko=profile?.provider==='fnko'||/^https:\/\/fanke2026\.xyz(?:\/|$)/.test(profile?.endpoint||'');
  const autodl=!!profile&&effectiveVideoProtocol(profile)==='autodl';
  const available=profile?profileModels(profile,kind):[{id:'',name:'请先配置 API'}];
  const missingModel=(selection.enabled||profile?.provider==='likeai')&&Boolean(value.model||profile?.model)&&!available.some(m=>m.id===(value.model||profile?.model));
  const configuredModel=(missingModel?null:available.find(m=>m.id===value.model) || available.find(m=>m.id===profile?.model) || available[0])||{id:'',name:'请选择当前连接可用的型号'};
 const libtv=profile?.provider==='libtv',ownerKey=profile?.libtvOwnerKey;
 const schema=useLibTVRead(api,'schema',[accountId,ownerKey,scope.libtvSlotId,scope.libtvIdentity,kind,configuredModel.id],
  refresh=>api.libtvModelSchema({...scope,model:configuredModel.id,kind,...(refresh?{refresh:true}:{})}),Boolean(libtv&&accountReady&&configuredModel.id&&api.libtvModelSchema));
 const model=libtv&&schema.value?schema.value:configuredModel;
 const schemaLoading=libtv&&Boolean(configuredModel.id)&&(schema.refreshing||!model.schema&&!schema.error);
 useEffect(()=>()=>{
  unsubscribeProgress.current?.();unsubscribeProgress.current=null;
 },[]);
  const rawCaps=kind==='video'?{...videoModelCapabilities(model.id,{}),...model}:feituo||libtv||fnko?model:{ratios:imageModelFormats(profile).map(x=>x.value),resolutions:[]};
  const caps={...rawCaps,ratios:rawCaps.ratios?.length?rawCaps.ratios:IMAGE_FORMATS.map(f=>f.value)};
  const resolutions=caps.resolutions?.length ? caps.resolutions : ['固定'];
  const declaredResolution=kind!=='video'||!!model.resolutions?.length;
  const resolution=declaredResolution?(resolutions.includes(value.resolution) ? value.resolution : resolutions[0]):value.resolution||'720p';
  const durationPolicy=storyboardDurationPolicy(model,caps,resolution);
  const cardTiming=referenceViewport||value.durationMode==='recommended'?timing||value:{};
  const executionLimit=storyboardExecutionLimit(cardTiming);
  const durations=storyboardDurationOptions(durationPolicy).filter(seconds=>seconds<=executionLimit);
  const declaredDuration=durationPolicy.supportedDurations!==null;
  const durationMin=durationPolicy.durationRange?.min??1;
  const durationMax=Math.min(executionLimit,durationPolicy.durationRange?.max??DURATION_REQUIRING_DECLARATION-1);
  const fallbackDuration=storyboardDurationFallback(value.duration,durationPolicy,profile&&effectiveVideoProtocol(profile));
  const durationSelection=kind==='video'?storyboardDurationSelection({value,timing:cardTiming,policy:durationPolicy,fallback:fallbackDuration}):{duration:fallbackDuration};
  const {duration,recommended:recommendedDuration}=durationSelection;
  const manualDuration=referenceViewport&&storyboardDurationMode(value)==='uniform'?value.duration:undefined;
  const chooseManualDuration=referenceViewport&&storyboardDurationMode(value)==='recommended'&&Boolean(durationSelection.issue);
  const ratio=caps.ratios.includes(value.ratio)?value.ratio:caps.ratios[0];
  const resolvedSettings=JSON.stringify({...(scope.libtvSlotId?{libtvScope:scope}:{}),profileId:libtv&&(!model.id||!accountReady||selection.loading||libtvAccount&&!model.schema)?'':profile?.id,model:model.id,ratio,duration,resolution,libtvMode:value.libtvMode||'auto',libtvParams:value.libtvParams||{},...(libtv?{libtvSubmissionMode:value.libtvSubmissionMode==='canvas'?'canvas':'auto'}:{}),...durationPolicy});
  useEffect(()=>{if(settingsOnly)onSettingsResolved?.(JSON.parse(resolvedSettings));},[settingsOnly,resolvedSettings,onSettingsResolved]);
  const nineyWan=kind==='video'&&!!profile&&effectiveVideoProtocol(profile)==='niney'&&/^官转wan/i.test(model.id);
  const allRefs=normalizeGenerationReferences(value.references || []);
  const readyRefs=allRefs.filter(visibleStoryboardReference);
  const limits=kind==='video'?referencePolicy(feituo,caps):null;
  const limitKey=k=>k==='image'?'maxImages':k==='audio'?'maxAudios':'maxVideos';
  const audioSelected=kind==='video'?selectAudioReferences({...value,references:readyRefs},caps):value;
  const refs=limits&&!libtv?(audioSelected.references||[]).filter(r=>limits[limitKey(r.kind)]!==0):(audioSelected.references||[]);
  const imageProjection=referenceViewport?projectStoryboardImageAliases(value.prompt,allRefs,refs):null;
  const shownPrompt=imageProjection?.prompt??value.prompt??'';
  const allowedKinds=libtv?(kind==='image'?['image']:['image','audio','video']):['image','audio','video'].filter(k=>!limits||limits[limitKey(k)]!==0);
  const autoOptions=referenceViewport?{allowedKinds:['image','audio','video']}:{allowedKinds:[...new Set([...allowedKinds,'audio'])]};
  const candidates=referenceCandidates||allRefs;
  useEffect(()=>{
    if(disabled)return;
    const timer=setTimeout(()=>{
      if(promptEditorRef.current?.isComposing())return;
      let selection=promptEditorRef.current?.captureSelection();
      const onPromptEdit=edit=>{if(selection&&!imageProjection)selection=selectionAfterPromptEdit(selection,edit);};
      let next=kind==='video'&&!preserveReferenceTags?matchBasicReferences(value,candidates,{...autoOptions,onPromptEdit}):value;
      if(!next.profileId&&profile&&!preserveReferenceTags)next={...next,profileId:profile.id,model:next.model||profile.model};
      if(selection&&imageProjection&&next.prompt!==value.prompt){
        const nextRefs=next.references||[];
        const nextPrompt=projectStoryboardImageAliases(next.prompt,nextRefs,nextRefs.filter(ref=>visibleStoryboardReference(ref)&&allowedKinds.includes(ref.kind))).prompt;
        selection=selectionAfterPromptEdit(selection,storyboardPromptEditRange(shownPrompt,nextPrompt));
      }
      if(next!==value){onChange(next);if(selection)requestAnimationFrame(()=>promptEditorRef.current?.restoreSelection(selection));}
    },350);
    return()=>clearTimeout(timer);
  },[value,referenceCandidates,kind,profile?.id,allowedKinds.join(','),disabled,preserveReferenceTags]);
  const hiddenCount=readyRefs.length-refs.length;
  const displayedReferences=numberedReferences(refs);
  const referenceIssue=limits?Object.entries({image:'图片',video:'视频',audio:'音频'}).map(([k,label])=>{
    const count=refs.filter(r=>r.kind===k).length,max=limits[limitKey(k)];
    return max!=null&&count>max?`${label}共 ${count} 个，当前模型最多 ${max} 个，请移除多余参考。`:'';
  }).filter(Boolean).join(' '):'';
  const change=patch=>onChange(normalizeGenerationReferences({...value,...patch}));
  const setDuration=seconds=>change({duration:seconds,durationMode:'uniform',...(referenceViewport?{durationManuallyAdjusted:true}:{}),durationAlignment:undefined});
  const latest=useRef({value,caps,feituo});latest.current={value,caps,feituo};
  const importLock=useRef(false);
  const importFile=async mediaKind=>{
    if(importLock.current)return;
    importLock.current=true;setImporting(true);onImportingChange?.(true);setError('');
    try {
      const selected=api.mediaImportFiles ? await api.mediaImportFiles(mediaKind) : [await api.mediaImportFile(mediaKind)].filter(Boolean);
      if(!selected?.length)return;
      const current=latest.current;
      const references=appendImportedReferences(current.value.references||[],selected,mediaKind,current.feituo?current.caps:{});
      onChange({...current.value,references});
  }catch(e){setError(libtv?libTVError(e):e.message);}finally{importLock.current=false;setImporting(false);onImportingChange?.(false);}
  };
 const cancelPreparation=async()=>{
  const operationId=operation.current;
  if(!operationId||cancelling)return;
  setCancelling(true);
  try{if(!await api.libtvCancelGeneration({operationId}))setCancelling(false);}
  catch(reason){setCancelling(false);setError(libTVError(reason,'暂时无法取消准备，请查看当前任务状态。'));}
 };
  const run=async()=>{
    if(lock.current)return;
  lock.current=true;setBusy(true);setError('');
  const operationId=libtv?crypto.randomUUID():null;
    try{
   if(operationId){
    operation.current=operationId;setProgress({stage:'checking'});
    unsubscribeProgress.current=api.onLibTVProgress?.(event=>{
     if(event?.operationId===operation.current&&['checking','uploading','creating','waiting-send','submitting'].includes(event.stage)){
      setProgress({...event,started:true});
     }
    });
   }
      if(durationSelection.issue)throw Error(durationSelection.issue);
      if(libtv&&!accountReady)throw Error('请在连接设置核对 LibTV 账号与空间。');
      if(isRetiredLikeProfile(profile))throw Error(LEGACY_USTORI_MESSAGE);
      if(profile?.provider==='likeai'&&missingModel)throw Error('当前 UStori 画布已无所选型号，请刷新连接后重新选择。');
      if(!libtv&&profile?.provider!=='likeai'&&profile?.provider!=='codexLocalImage'&&!profile?.apiKey&&!(kind==='video'&&profile?.videoProtocol==='custom'&&profile?.videoAdapter?.authMode==='none'))throw new Error('请先在 API 接口设置中填写 API Key');
      const input=normalizeGenerationReferences(kind==='video'&&!preserveReferenceTags?matchBasicReferences(value,candidates,autoOptions):value);
      validateCompiledBinding(input,[...new Set([...allowedKinds,'audio'])]);
      if(referenceViewport)assertReadyVoiceSlots(input.references);
      const selectedInput=kind==='video'?selectAudioReferences(input,caps):input;
      const submitRefs=(selectedInput.references||[]).filter(r=>allowedKinds.includes(r.kind));
      const hasAssetSlots=referenceViewport&&input.references?.some(ref=>ref.assetImageSlot);
      if(limits&&!hasAssetSlots)for(const k of allowedKinds){if(limits[limitKey(k)]!=null&&submitRefs.filter(r=>r.kind===k).length>limits[limitKey(k)])throw new Error(`当前模型的${{image:'图片',audio:'音频',video:'视频'}[k]}参考超出上限，请移除多余素材。`);}
      if(model.protocol==='metadata-content'&&submitRefs.some(r=>r.filePath&&!r.url))throw new Error('当前官转模型要求公网素材链接。请改选支持本地素材的模型，或从项目素材库选用已上传的素材。');
      const candidateRefs=(input.references||[]).filter(r=>r.kind==='audio'||allowedKinds.includes(r.kind));
      const boundPrompt=referenceViewport?projectStoryboardImageAliases(input.prompt,input.references||[],candidateRefs).prompt:input.prompt;
      const prompt=bindReferencePrompt(boundPrompt,candidateRefs);
      if(libtv&&!hasAssetSlots)libtvGenerationParams(model,{...selectedInput,kind,prompt:selectedInput.prompt,ratio,duration,resolution,references:submitRefs});
   const submission=libtvAccount?{...withoutStoryboardBilling(input)}:input;
   if(libtvAccount)delete submission.libtvOperationId;
   const claim=operationId&&api.libtvCaptureReferenceUpload?await api.libtvCaptureReferenceUpload({operationId}):null;
   await onSubmit({...submission,...(operationId?{libtvOperationId:operationId}:{}),...(claim?{libtvReferenceUploadTicket:claim.ticket}:{}),...(referenceViewport?{storyboardVisibleImageIds:displayedReferences.filter(ref=>ref.kind==='image').map(ref=>ref.id)}:{}),provider:profile.provider,...(libtv||!libtvAccount?{libtvOwnerKey:profile.libtvOwnerKey}:{}),...scope,likeBindingId:profile.likeBindingId,likeOwnerKey:profile.likeOwnerKey,prompt,originalPrompt:input.prompt,profileId:profile.id,kind,model:model.id,endpoint:profile.endpoint,apiKey:profile.apiKey,videoProtocol:profile.videoProtocol||'auto',videoAdapter:profile.videoAdapter,modelCapabilities:normalizeCapabilities(model.capabilities||model),ratio,duration,resolution:resolution==='固定'?undefined:resolution,size:kind==='image'?imageModelFormats(profile).find(x=>x.value===ratio)?.size:undefined,references:candidateRefs});
   if(libtv)invalidateLibTVReads(api,{group:'projects',preserve:true});
  }catch(e){setError(libtv?libTVError(e):String(e.message).replace(/^Error invoking remote method '[^']+': Error: /,''));}
  finally{
   unsubscribeProgress.current?.();unsubscribeProgress.current=null;
   lock.current=false;operation.current=null;setBusy(false);setProgress(null);setCancelling(false);
  }
  };
 const preparationMessage=cancelling?'正在取消准备…':{
  checking:'正在核验账号和模型参数…',
  uploading:libTVUploadProgressText(progress||{}),
  creating:'正在创建 LibTV 画布节点…',
  'waiting-send':'等待发送',
  submitting:value.libtvSubmissionMode==='canvas'?'正在保存到 LibTV 画布…':'正在向 LibTV 提交生成…',
 }[progress?.stage];
  const slotSelect=<LibTVSlotSelect selection={!accountReady&&selection.slot?{...selection,error:selection.error||'请在连接设置核对 LibTV 账号与空间。'}:selection} disabled={disabled||busy} missingModel={missingModel}/>;
  const libtvSubmission=libtv&&kind==='video'&&<label>LibTV 提交方式<select aria-label="LibTV 提交方式" disabled={disabled||busy} value={value.libtvSubmissionMode==='canvas'?'canvas':'auto'} onChange={e=>change({libtvSubmissionMode:e.target.value})}><option value="auto">自动生成并返回结果</option><option value="canvas">上传到画布，手动生成</option></select></label>;
  if(settingsOnly)return <section className="storyboard-defaults" aria-label="分镜默认生成设置"><label>生成接口<select aria-label="默认生成接口" disabled={disabled} value={profile?.id||''} onChange={e=>change({profileId:e.target.value,model:'',duration:undefined,resolution:undefined,libtvMode:'auto',libtvParams:{},libtvSubmissionMode:'auto'})}>{!profiles.length&&<option value="">请配置视频接口</option>}{profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>模型<select aria-label="默认模型" disabled={disabled} value={JSON.stringify([profile?.id,model.id])} onChange={e=>{const chosen=choices.find(c=>c.id===e.target.value);if(chosen)change({profileId:chosen.profileId,model:chosen.model,duration:undefined,resolution:undefined,libtvMode:'auto',libtvParams:{},libtvSubmissionMode:'auto'});}}>{missingModel&&<option value={JSON.stringify([profile?.id,''])}>请选择此账号可用的模型</option>}{choices.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>{slotSelect}<label>画面比例<select aria-label="默认画面比例" disabled={disabled} value={ratio} onChange={e=>change({ratio:e.target.value})}>{caps.ratios.map(r=><option key={r}>{r}</option>)}</select></label><label>视频时长{declaredDuration?<select aria-label="默认视频时长" disabled={disabled} value={duration} onChange={e=>change({duration:Number(e.target.value),durationMode:'uniform'})}>{recommendedDuration&&!durations.includes(recommendedDuration)&&<option value={recommendedDuration} disabled>{recommendedDuration} 秒（模型不支持）</option>}{durations.map(d=><option key={d} value={d}>{d} 秒</option>)}</select>:<input aria-label="默认视频时长" disabled={disabled} type="number" min={durationMin} max={durationMax} step="1" value={duration} onChange={e=>change({duration:Number(e.target.value),durationMode:'uniform'})}/>}</label><label>分辨率{declaredResolution?<select aria-label="默认分辨率" disabled={disabled} value={resolution} onChange={e=>change({resolution:e.target.value})}>{resolutions.map(r=><option key={r}>{r}</option>)}</select>:<input aria-label="默认分辨率" disabled={disabled} value={resolution} onChange={e=>change({resolution:e.target.value})}/>}</label>{libtvSubmission}{libtv&&<LibTVParameters model={model} value={value} change={change} disabled={disabled||schemaLoading} loading={schemaLoading} ignoreReferences/>}{libtv&&<LibTVSchemaStatus read={schema} available={Boolean(model.schema)} disabled={disabled||busy}/>}<div className="storyboard-parameter-apply"><span>应用参数到</span><div>{onApplySceneSettings&&<button className="secondary" disabled={disabled||!profile||!model.id||schemaLoading||(libtv&&(!accountReady||!model.schema))} onClick={()=>onApplySceneSettings({profileId:profile.id,model:model.id,ratio,duration,resolution,libtvMode:value.libtvMode||'auto',libtvParams:value.libtvParams||{},...(libtv?{libtvSubmissionMode:value.libtvSubmissionMode==='canvas'?'canvas':'auto'}:{})})}><Target size={15}/>应用到全场景</button>}<button className="secondary" disabled={disabled||!profile||!model.id||schemaLoading||(libtv&&(!accountReady||!model.schema))||!onApplyEpisodeSettings} onClick={()=>onApplyEpisodeSettings({profileId:profile.id,model:model.id,ratio,duration,resolution,libtvMode:value.libtvMode||'auto',libtvParams:value.libtvParams||{},...(libtv?{libtvSubmissionMode:value.libtvSubmissionMode==='canvas'?'canvas':'auto'}:{})})}><Clapperboard size={15}/>应用到本集</button><button className="secondary" disabled={disabled||!profile||!model.id||schemaLoading||(libtv&&(!accountReady||!model.schema))} onClick={()=>onApplySettings({profileId:profile.id,model:model.id,ratio,duration,resolution,libtvMode:value.libtvMode||'auto',libtvParams:value.libtvParams||{},...(libtv?{libtvSubmissionMode:value.libtvSubmissionMode==='canvas'?'canvas':'auto'}:{})})}><Layers3 size={15}/>应用到全剧</button></div></div></section>;
  const notice=kind==='video'&&value.referenceBindingMode&&value.bindingIssue?<HoverInfo className="generation-binding-notice" label={`素材待处理（${value.bindingIssue.split('；').filter(Boolean).length}）`} content={<ul>{value.bindingIssue.split('；').filter(Boolean).map((issue,index)=><li key={index}>{issue}</li>)}</ul>}><CircleAlert size={14}/>素材待处理（{value.bindingIssue.split('；').filter(Boolean).length}）</HoverInfo>:null;
  const durationHint=recommendedPromptDuration(timing||value);
  return <div className="generation-composer"><div className={`generation-editor${referenceViewport?' generation-editor--reference-viewport':''}`}><div className="generation-prompt-area"><div className="generation-prompt-heading"><div className="generation-prompt-title"><label htmlFor={promptId}>画面与镜头描述</label>{promptHeadingAccessory}</div><div>{referenceViewport?<DurationEstimateBadge storyboard value={timing||value} onReestimate={onReestimate} disabled={disabled||busy} busy={estimating}/>:durationHint&&<span className="prompt-duration" title={(timing||value).durationStatus==='needs-review'?'建议时长待复核':undefined}>建议生成时长 {durationHint} 秒</span>}{bindingNoticeTarget?createPortal(notice,bindingNoticeTarget):notice}<small>{shownPrompt.length} 字</small></div></div>{kind==='video'&&!value.referenceBindingMode&&(referenceActionTarget?createPortal(<button disabled={disabled} onClick={()=>onChange(matchBasicReferences({...value,autoReferenceSignature:null,autoReferenceExclusions:[]},candidates,autoOptions))}>重新匹配素材</button>,referenceActionTarget):<div className="generation-auto-reference-note"><button disabled={disabled} onClick={()=>onChange(matchBasicReferences({...value,autoReferenceSignature:null,autoReferenceExclusions:[]},candidates,autoOptions))}>重新匹配素材</button></div>)}{kind==='video'&&profile&&['niney','autodl'].includes(effectiveVideoProtocol(profile))&&<div className="generation-reference-manager"><TemporaryReferenceManager api={api}/></div>}{nineyWan&&refs.some(r=>r.kind==='video')&&<p className="generation-limits">9Y Wan 视频参考需填写每段 1–15 秒，所有参考视频合计不超过15秒，参考加生成时长不超过30秒。</p>}{hiddenCount>0&&<HoverInfo className="generation-model-notice" label={`${hiddenCount} 项参考本次不发送`} content={`当前模型不支持或超出容量的 ${hiddenCount} 项参考本次不发送；素材仍保留，切换模型后恢复。`}><CircleAlert size={14}/>{hiddenCount} 项参考本次不发送</HoverInfo>}{episodeReferences&&model.protocol==='metadata-content'&&refs.some(r=>r.filePath&&!r.url)&&<p className="generation-limits">此官转模型要求公网素材链接；本地文件请使用支持本地素材的模型。</p>}{referenceIssue&&<p className="collab-error" role="alert">{referenceIssue}</p>}{children}<PromptTextarea ref={promptEditorRef} id={promptId} prompt={shownPrompt} onPromptChange={prompt=>change({prompt:imageProjection?editStoryboardImageAliases(value.prompt,imageProjection,prompt):prompt})} references={displayedReferences} disabled={disabled}/><div ref={referencePanelRef} className="generation-references" role={referenceViewport?'region':undefined} aria-label={referenceViewport?'分镜参考素材':undefined} tabIndex={referenceViewport?0:undefined}>{displayedReferences.map((r,i)=><figure key={r.id || i}><div className="reference-preview">{r.kind==='image'?(r.filePath?<img src={mediaSource(r)} alt={r.name} loading="lazy" />:<CloudAssetImage retryable api={api} onAssetSlotEmpty={onAssetSlotEmpty} projectId={r.projectId} assetId={r.assetId} image={{...r,id:r.imageId||r.id,url:mediaSource(r)}} alt={r.name} />):r.kind==='video'?<video src={mediaSource(r)} controls preload="none"/>:r.kind==='audio'?<ReferenceAudio reference={r}/>:<span className="reference-unsupported">不支持的素材类型</span>}</div><button className="reference-remove" aria-label={`移除${r.name}`} disabled={disabled} onClick={()=>onChange(removeGenerationReference(value,generationReferenceKey(r),autoOptions))}><X size={12}/></button><HoverInfo className="reference-alias" label={`${r.alias} · ${r.displayName||r.name||'参考素材'}`} content={r.displayName||r.name||r.alias} buttonProps={{disabled,onMouseDown:e=>e.preventDefault(),onClick:()=>promptEditorRef.current?.insertAlias(r.alias)}}>{r.alias}</HoverInfo>{nineyWan&&r.kind==='video'&&<label className="reference-duration">素材时长<input aria-label={`${r.name}素材时长`} type="number" min="1" max="15" step="0.1" disabled={disabled} value={r.duration??''} onChange={e=>change({references:allRefs.map(item=>generationReferenceKey(item)===generationReferenceKey(r)?{...item,duration:e.target.value===''?undefined:Number(e.target.value)}:item)})}/><span>秒</span></label>}{model.protocol==='metadata-content'&&r.kind==='image'&&<select aria-label="图片用途" value={r.role||'reference_image'} onChange={e=>change({references:allRefs.map(item=>generationReferenceKey(item)===generationReferenceKey(r)?{...item,role:e.target.value}:item)})}><option value="reference_image">参考图</option><option value="first_frame">首帧</option><option value="last_frame">尾帧</option></select>}</figure>)}{!episodeReferences&&<button className="collab-add-ref" aria-label="添加参考素材" disabled={disabled||importing} onClick={()=>onPick?onPick():importFile('image')}><Plus/></button>}</div></div><div ref={controlsRef} className="generation-controls"><label>生成接口<select aria-label="生成接口" value={profile?.id||''} onChange={e=>change({profileId:e.target.value,model:'',duration:manualDuration,resolution:undefined,libtvMode:'auto',libtvParams:{},libtvSubmissionMode:'auto'})}>{!profiles.length&&<option>请先配置 API</option>}{profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>模型<select aria-label="模型" value={JSON.stringify([profile?.id,model.id])} onChange={e=>{const chosen=choices.find(p=>p.id===e.target.value);if(chosen)change({profileId:chosen.profileId,model:chosen.model,duration:manualDuration,resolution:undefined,libtvMode:'auto',libtvParams:{},libtvSubmissionMode:'auto'});}}>{!profile&&<option value={JSON.stringify([undefined,model.id])}>请选择已配置模型</option>}{missingModel&&<option value={JSON.stringify([profile?.id,''])}>请选择此账号可用的模型</option>}{choices.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>{slotSelect}<div className="generation-param-grid"><label>画面比例<select aria-label="比例" value={ratio} onChange={e=>change({ratio:e.target.value})}>{caps.ratios.map(r=><option key={r}>{r}</option>)}</select></label>{kind==='video'&&<label>视频时长{!declaredDuration?<input aria-label="时长" type="number" min={durationMin} max={durationMax} step="1" value={duration??''} onChange={e=>setDuration(Number(e.target.value))}/>:<select aria-label="时长" value={chooseManualDuration?'':duration??''} onChange={e=>setDuration(+e.target.value)}>{chooseManualDuration?<option value="" disabled>选择手调时长</option>:duration===undefined?<option value="" disabled>选择时长</option>:durationSelection.issue&&!durations.includes(duration)&&<option value={duration} disabled>{duration} 秒（模型不支持）</option>}{durations.map(d=><option key={d} value={d}>{d} 秒</option>)}</select>}</label>}{(kind==='video'||fnko)&&<label>分辨率{!declaredResolution?<input aria-label="分辨率" value={resolution} onChange={e=>change({resolution:e.target.value})}/>:<select aria-label="分辨率" value={resolution} onChange={e=>change({resolution:e.target.value})}>{resolutions.map(r=><option key={r}>{r}</option>)}</select>}</label>}</div>{autodl&&<label>随机种子（可选）<input aria-label="随机种子" type="number" step="1" value={value.seed??''} onChange={e=>change({seed:e.target.value===''?undefined:Number(e.target.value)})} placeholder="留空由上游随机选择"/></label>}{feituo&&<small className="generation-limits">图片 {caps.maxImages ?? '未声明'} 张 · 视频 {caps.maxVideos} 个 · 音频 {caps.maxAudios} 个<br/>{model.price}<br/>以平台实际结算为准</small>}{libtv&&accountReady&&(!selection.enabled||selection.slot)&&<LibTVProjectControl key={JSON.stringify([accountId,ownerKey,scope.libtvSlotId,scope.libtvIdentity])} api={api} accountId={accountId} ownerKey={ownerKey} scope={scope} disabled={disabled||busy}/>} {libtvSubmission}{libtv&&<LibTVParameters model={model} value={referenceViewport ? {...value,references:refs} : value} change={change} disabled={disabled||schemaLoading} loading={schemaLoading}/>} {libtv&&<LibTVSchemaStatus read={schema} available={Boolean(model.schema)} disabled={disabled||busy}/>}<div className="generation-upload-buttons">{['image',...(kind==='video'?['audio','video']:[])].map(k=><button key={k} disabled={disabled || importing || (!episodeReferences && feituo && caps[k==='image'?'maxImages':k==='audio'?'maxAudios':'maxVideos']===0)} onClick={()=>onPick?onPick(k):importFile(k)}><Upload size={14}/>{k==='image'?'参考图片':k==='audio'?'参考音频':'参考视频'}</button>)}</div>{estimating&&<small role="status">正在估时…</small>}{durationSelection.aligned&&<small role="status">按模型档位设为 {duration} 秒</small>}{durationSelection.issue&&<small role="status" className="storyboard-timing-warning">{durationSelection.issue}</small>}<button className="primary" disabled={disabled||busy||estimating||Boolean(durationSelection.issue)||!shownPrompt.trim()||!profile||schemaLoading||(libtv&&(!accountReady||!model.schema))} onClick={run}><Sparkles size={16}/>{busy?(libtv?'处理中…':'正在提交…'):kind==='video'?(libtv&&value.libtvSubmissionMode==='canvas'?'上传到 LibTV 画布':'生成视频'):'生成图片'}</button>{progress&&<div className="libtv-preparation-status"><small aria-live="polite">{preparationMessage}</small>{progress.started&&progress.cancellable!==false&&progress.stage!=='submitting'&&api.libtvCancelGeneration&&<button type="button" className="ghost" disabled={cancelling} onClick={()=>void cancelPreparation()}>取消准备</button>}</div>}{error&&<p className="collab-error" role="alert">{error}</p>}</div></div></div>;
}

export { GenerationResults } from './GenerationResults.jsx';
