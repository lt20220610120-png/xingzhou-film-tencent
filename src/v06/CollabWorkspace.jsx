import {recycleState} from '../../core/projectRecycle.js';
import {libtvDispatchLabel} from '../../core/libtv.js';
import {saveManualArtBackground} from '../../core/artScriptContext.js';
import {storyboardWorkspaceProject} from '../../core/storyboardWorkspaces.js';
import {confirmAction} from '../components/workspace-dialog.js';
import {mergeStoryboardSaveReceipt} from '../../core/storyboardSaveReceipt.js';
import {adoptedAssetImage} from '../../core/adoptedAssetImage.js';
import {getCloudVoiceStore,applyCloudVoiceProfiles} from '../../core/cloudVoiceProfiles.js';
import {projectVoiceCards} from '../../core/characterVoices.js';
import ProjectVoices from './ProjectVoices.jsx';
import PromptPublicationProgress from './PromptPublicationProgress.jsx';
import {publishedReviewProject} from '../../core/publishedReviewProject.js';
import {notifyBindingSaved} from './useScenePromptLinks.js';
import useProjectPromptBinding from './useProjectPromptBinding.js';
import {assetPromptUsage,assetMatchesPromptCount} from '../../core/promptAssetUsage.js';
import {loadFreshBinding,bindingSnapshot} from '../../core/promptArtBinding.js';
import {ArtExportChoiceDialog,ArtExportAudioDialog} from './ArtExportDialogs.jsx';
import {bindingVersionOptions,selectBindingVersion,promptExportImages,sceneVoiceExports} from '../../core/promptBindingVersions.js';
import {retainAssetOrder} from '../../core/stableAssetOrder.js';
import {assetRevisionJobs} from '../../core/assetRevisionJobs.js';
import ProjectCompositionControl from './ProjectCompositionControl.jsx';
import{CHARACTER_COMPOSITIONS,projectCharacterComposition,readComposedAssetPrompt as readAssetPrompt,serializeComposedAssetPrompt as serializeAssetPrompt,defaultComposedAssetPromptPrefix as defaultAssetPromptPrefix,buildComposedImagePrompt as buildImagePrompt}from'../../core/artImageComposition.js';
import {retainCostumeContinuity} from '../../core/characterWardrobePrompt.js';
import {FormattedText,FormattedEditor} from '../components/FormattedText.jsx';
import {canManageCloudProject} from '../../core/cloudRecycle.js';
import { requestAssetImage, readAssetImageRecovery, clearAssetImageRecovery, assetImageRecoverySummary, readAssetImageNotice, clearAssetImageNotice, recordAssetSaveFailure, inspectAssetReceipt, inspectBatchImageReceipts, matchingAssetImageRecovery } from '../../core/assetImageRecovery.js';
import {planAssetImageRecovery,runAssetImageRecoveryBatch,abandonAssetImageRecoveries} from '../../core/assetImageRecoveryBatch.js';
import {planArtImageBatch,planAssetCategoryBatch,pendingCharacterBaselines,requiresWardrobeBaselineImage} from '../../core/artImageBatch.js';
import CloudAssetImage from './CloudAssetImage.jsx';
import {createDirectorSync} from '../../core/cloudTraffic.js';
import { uniqueAssetImages, ungeneratedAssets, reconcileAssetSelection,visibleArtAssets,removeAssetImages } from '../../core/assetImages.js';
import {assetHasAdoptedImage,assetSkipsReferenceImage} from '../../core/assetReferencePolicy.js';
import {runContinuousArtAnalysis} from '../../core/artContinuousAnalysis.js';
import {getPromptDistributionService} from '../../core/promptDistributionService.js';
import {getArtDistributionController} from '../../core/artAnalysisPipeline.js';
import {artAnalysisRunView} from '../../core/artAnalysisStatus.js';
import {cancelArtModelJob} from '../../core/artModelQueue.js';
import AssetSceneLinks from './AssetSceneLinks.jsx';
import {getArtReviewStore,summarizeArtReview} from '../../core/artReviewPersistence.js';
import {projectPublishedReviewAssets,completedReviewPrompt} from '../../core/artReview.js';
import ArtReviewSection from './ArtReviewSection.jsx';
import EpisodeIdentityPanel from './EpisodeIdentityPanel.jsx';
import {readCollabNavigation,rememberCollabNavigation} from '../../core/collabNavigation.js';
import {createCloudCache} from '../../core/cloudCache.js';
import {useAssetImageActivity} from './useAssetImageActivity.js';
import {libtvScope,libtvSlotLabel} from '../../core/libtvSlotSelection.js';
import {LibTVSlotSelect,useProjectAssetImageModel,useProjectAssetImageRoutes} from './LibTVSlotSelect.jsx';
import {ModelSelect,useWindowModel} from './ModelSelect.jsx';
import {autoReferences} from '../../core/generationReferences.js';
import {StoryboardWorkbench} from './StoryboardWorkbench.jsx';
import {ProjectVideoPool} from './ProjectVideoPool.jsx';
import {ProjectEditing} from './ProjectEditing.jsx';
// ============================================================
// CollabWorkspace.jsx — 项目协作（云端实时协同）
// 身份：制片(producer) / 美术(artist) / 协作者(collaborator)
// 功能区：信息读取 / 美术 / 资产 / 分镜 / 邀请协作 / 数据 / 项目群
// ============================================================
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {useWorkspaceActive} from '../components/WorkspacePresence.jsx';
import {useWorkspacePolling,useWorkspaceVisible} from './useWorkspacePolling.js';
import {
  ArrowLeft, Plus, X, Users, AudioLines, FileText, Palette, Box, Clapperboard, Scissors,
  UserPlus, BarChart3, MessagesSquare, Sparkles, RefreshCw, Send,
  Image as ImageIcon, Upload, Download, Trash2, Check, Film, AtSign, Loader2, PencilLine, Save, ClipboardCheck, Info,
} from 'lucide-react';
import HoverInfo from './HoverInfo.jsx';
import {
  COLLAB_ROLES, COLLAB_SECTIONS, COLLAB_STYLES, ASSET_CATEGORIES,
  collaborationRole, sectionsForRole, parseAssetName, displayAssetName, resolveAssetReference, isCharacterWardrobeVariant, groupCharacterAssets, parseArtAnalysis,
  buildAssetRows, assetsForEpisode, episodeNumbersFromAssets,
  summarizeActivity, ensureArtEpisodeCoverage, withAssetPrefix, buildAssetGenerationJobs,
  ASSET_PROMPT_MODES, normalizeArtAssets, isSceneLightingVariant, characterBaselineAsset, wardrobeDescription, referencedWardrobeContent, usesCharacterPortraitReference,
  normalizeAssetReferenceChoice, projectAssetReferenceOptions,
} from '../../core/collabStore.js';
import { IMAGE_FORMATS, imageModelFormats, activeMediaProfile, videoModelCapabilities } from '../../core/canvasStore.js';
import { createAssetDraftStore, readableCloudError } from '../../core/collabAssetDrafts.js';
import { DeleteConfirm } from './DeleteConfirm.jsx';
import { parseDirectorScenes, inferDirectorEpisodeNumber } from '../../core/scriptImport.js';
import { analysisEpisodes, collabEpisodeNumber, inspectCollabEpisodes } from '../../core/collabEpisodes.js';
import '../art-workbench.css';
import ArtWorkflowControl from './ArtWorkflowControl.jsx';
import {artWorkflowState} from '../../core/artWorkflow.js';

const SECTION_ICONS = { info: FileText, 'art-review': ClipboardCheck, art: Palette, voices: AudioLines, assets: Box, storyboard: Clapperboard, 'video-pool': Film, editing: Scissors, invite: UserPlus, stats: BarChart3, group: MessagesSquare };
const collabAnalysisJobs = new Map();
const collabAnalysisRuns = new Map();
const analysisChanged = key => window.dispatchEvent(new CustomEvent('xingzhou-art-analysis-change',{detail:key}));
function currentAnalysisJob(key){
 const active=[...(collabAnalysisRuns.get(key)||[])].filter(job=>['running','stopping'].includes(job.status));
 if(!active.length)return collabAnalysisJobs.get(key);
 return {...active[0],status:active.some(j=>j.status==='running')?'running':'stopping',activeEpisodes:[...new Set(active.flatMap(j=>j.activeEpisodes||[]))],notice:active.map(j=>j.notice).filter(Boolean).join('；'),jobs:active};
}
const analysisJobKey = (accountId,projectId) => `${accountId||'local'}:${projectId}`;
const fmtTime = (v) => { try { return new Date(v).toLocaleString('zh-CN', { hour12: false }); } catch { return v || '—'; } };

const runAnalysis = args => runContinuousArtAnalysis(args);

const stopAnalysis = async ({projectId,api,accountId}) => {
 const key=analysisJobKey(accountId,projectId),jobs=[...(collabAnalysisRuns.get(key)||[])];
 const distribution=getArtDistributionController({api,projectId,accountId});
 for(const job of jobs){
  job.status='stopping';job.notice='正在停止分析…';
  cancelArtModelJob(api,job);distribution.stopOwned(job);
 }
 analysisChanged(key);
};

function useCollabAnalysisJob(project,api,accountId,assets=[]) {
  const projectId=project.id,key=analysisJobKey(accountId,projectId);
  const [, setVersion] = useState(0);
  const active=useWorkspaceVisible();
  useEffect(() => {
    if(!active)return;
    const update = () => setVersion((value) => value + 1);
    let cancelled=false;
    const store=getArtReviewStore({api,projectId,accountId});
    const unsubscribe=store.subscribe(update);
    const progress=event=>{if(event.detail===key)update();};
    window.addEventListener('xingzhou-art-analysis-change',progress);
    store.load(project,assets).then(ledger=>{
      if(cancelled||!ledger)return;
      const old=currentAnalysisJob(key);
      if(old?.syncing||['running','stopping'].includes(old?.status))return;
      const summary=summarizeArtReview(ledger,project);
      collabAnalysisJobs.set(key,{...old,...summary,...artAnalysisRunView(summary,ledger.analysisRun)});update();
    }).catch(error=>{if(!cancelled){collabAnalysisJobs.set(key,{status:'failed',error:error.message});update();}});
    return () => {cancelled=true;unsubscribe();window.removeEventListener('xingzhou-art-analysis-change',progress);};
  }, [active,projectId,accountId,api,project.analysis_progress]);
  return currentAnalysisJob(key);
}

async function startCollabArtAnalysis({ project, assets, genre, profile, api, refresh, targetEpisodeNumbers, force = false, mapOnly = false, focusItem, detailsOnly = false, accountId, manualBackground }) {
  const key=analysisJobKey(accountId,project.id);
  const runs=collabAnalysisRuns.get(key)||new Set();collabAnalysisRuns.set(key,runs);
  const conflict=[...runs].find(job=>['running','stopping'].includes(job.status)&&(targetEpisodeNumbers?.length?targetEpisodeNumbers.some(n=>job.activeEpisodes?.includes(n)):!job.targetEpisodeNumbers?.length));
  if(conflict)return conflict;
  if (!profile) throw new Error('请选择一个已配置的大语言模型');
  if (!profile.model?.trim()) throw new Error('当前模型配置缺少模型名称，请到「API 接口」编辑后保存模型名称');
  const allEpisodes = analysisEpisodes(project.episodes,targetEpisodeNumbers);
  if (!allEpisodes.length&&!inspectCollabEpisodes(project.episodes).error) throw new Error('没有识别到可分析的剧本分集，请先添加剧本分集');
  const scope = targetEpisodeNumbers?.length ? `第 ${targetEpisodeNumbers.join('、')} 集` : '全部分集';
  const job = { status: 'running', error: '', notice: `${scope}美术分析准备中…`, cancelled: false, taskId: '', targetEpisodeNumbers,activeEpisodes:[] };
  const retries=new Map();
  job.onModelRetry=(status,request)=>{
    if(status)retries.set(request,status);else retries.delete(request);
    const retry=[...retries.values()].at(-1);
    job.retryNotice=retry&&!job.cancelled?`自动重试 ${retry.attempt}/${retry.maxAttempts}${retry.httpStatus?` · HTTP ${retry.httpStatus}`:''}`:'';
    analysisChanged(key);
  };
  collabAnalysisJobs.set(key, job);runs.add(job);analysisChanged(key);
  try {
    const result = await runAnalysis({ project, genre, profile, api, job, manualBackground,
      targetEpisodeNumbers, existingAssets: assets, force, mapOnly, focusItem, detailsOnly, accountId,
      pipeline:true,onPublished:published=>window.dispatchEvent(new CustomEvent('xingzhou-storyboard-published',{detail:{accountId,project:published}})),onBindingSaved:data=>notifyBindingSaved(project.id,accountId,data),onProgress: () => analysisChanged(key) });
    Object.assign(job,result,artAnalysisRunView(result,result.analysisRun));job.taskId='';
  } catch (error) {
    job.taskId = '';
    const ledger=getArtReviewStore({api,projectId:project.id,accountId}).snapshot();
    const stopped=job.cancelled&&!job.pipelineFailure;
    const fallback=stopped?{status:'stopped'}:{status:'paused',error:readableCloudError(error),
      backgroundError:error.code==='ART_BACKGROUND_INCOMPLETE'?readableCloudError(error):''};
    Object.assign(job,artAnalysisRunView(summarizeArtReview(ledger,project),error.analysisRun||fallback));
  }
  runs.delete(job);collabAnalysisJobs.set(key,job);analysisChanged(key);return job;
}

export function ReviewSection(props){
 return <ArtReviewEntry {...props}/>;
}

function ArtReviewEntry(props){
 const {project,assets,api,accountId,refresh}=props;
 const job=useCollabAnalysisJob(project,api,accountId,assets);
 return <ArtReviewSection {...props} analysisJob={job} onStop={()=>stopAnalysis({projectId:project.id,api,accountId})} onAnalyze={({profile,episodeNumber,force,mapOnly,focusItem,detailsOnly,sourceProject})=>startCollabArtAnalysis({project:sourceProject||project,assets,genre:project.genre,profile,api,refresh,accountId,targetEpisodeNumbers:episodeNumber?[episodeNumber]:undefined,force,mapOnly,focusItem,detailsOnly})}/>;
}

function AnalysisSyncDetails({job}) {
  if(!job?.warnings?.length)return null;
  return <details className="collab-notice"><summary>分析说明 / 待核对（{job.warnings.length} 项，原始输出仍保留）</summary><ul>{job.warnings.map((warning,index)=><li key={index}>{warning}</li>)}</ul></details>;
}

function ManualArtBackground({value,onSave,disabled,readOnly}) {
  const [draft,setDraft]=useState(null),[saving,setSaving]=useState(false),[feedback,setFeedback]=useState('');
  const text=draft??value;
  async function save(){
    setSaving(true);setFeedback('');
    try{await onSave(text);setDraft(null);setFeedback('背景已保存');}
    catch(error){setFeedback(readableCloudError(error));}
    finally{setSaving(false);}
  }
  return <details className="art-background-recovery">
    <summary>查看／补充全剧背景</summary>
    <label>全剧背景<textarea aria-label="全剧背景" rows={4} maxLength={2400} value={text} readOnly={readOnly||disabled||saving} onChange={event=>{setDraft(event.target.value);setFeedback('');}}/></label>
    {!readOnly&&<button type="button" className="secondary" disabled={disabled||saving||!text.trim()||draft===null} onClick={()=>void save()}>保存背景</button>}
    {feedback&&<small role="status">{feedback}</small>}
  </details>;
}

function ImageLightbox({ image, alt, onClose }) {
  const [scale, setScale] = useState(1);
  const workspaceActive=useWorkspaceActive();
  const lightbox=useRef(null),closeRef=useRef(onClose);closeRef.current=onClose;
  useEffect(() => {
    setScale(1);
  }, [image]);
  useEffect(() => {
    if(!workspaceActive||!image)return;
    const node=lightbox.current;
    const closeOnEscape = (event) => { if (event.key === 'Escape') closeRef.current(); };
    const zoom=event=>{
      event.preventDefault();
      if(event.deltaY)setScale(current=>Math.min(6,Math.max(0.25,current*(event.deltaY<0?1.12:0.89))));
    };
    window.addEventListener('keydown', closeOnEscape);
    node.addEventListener('wheel',zoom,{passive:false});
    return () => {window.removeEventListener('keydown',closeOnEscape);node.removeEventListener('wheel',zoom);};
  }, [image,workspaceActive]);
  if (!image||!workspaceActive) return null;
  return createPortal(
    <div ref={lightbox} className="collab-image-lightbox" role="dialog" aria-modal="true" aria-label={`${alt || '资产图片'}大图预览`} onClick={onClose}>
      <button type="button" className="collab-image-lightbox-close" onClick={onClose} aria-label="关闭预览"><X size={22} /></button>
      <div className="collab-image-lightbox-stage" onClick={(event) => event.stopPropagation()}>
        <img src={image} alt={alt || '资产图片'} draggable={false} style={{ transform: `scale(${scale})` }} />
      </div>
      <span className="collab-image-lightbox-scale">滚轮缩放 · {Math.round(scale * 100)}%</span>
    </div>,
    document.body,
  );
}

/* ================================================================
 * 信息读取：剧本 + 画风/题材 + 分析模型 + 内置Skill分析
 * ================================================================ */
function InfoSection({ project, assets, refresh, api, state, canEdit, accountId, onOpenReview, onProjectChange }) {
  const [script, setScript] = useState(project.script || '');
  const scriptSource=useRef({projectId:project.id,value:project.script||''});
  const [selectedStyle, setSelectedStyle] = useState(project.style || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const apiProfiles = state.apiProfiles || [];
  const [modelId,setModelId,profile]=useWindowModel(`analysis:${project.id}`,apiProfiles,state.activeApiId);
  const analysisJob = useCollabAnalysisJob(project,api,accountId,assets);
  const analyzing = ['running','stopping'].includes(analysisJob?.status);
  const reviewStore=getArtReviewStore({api,projectId:project.id,accountId});
  const workflow=artWorkflowState(reviewStore.snapshot(),project);

  useEffect(() => { const previous=scriptSource.current,next=project.script||'';scriptSource.current={projectId:project.id,value:next};setScript(current=>previous.projectId!==project.id||current===previous.value?next:current); }, [project.id, project.script]);
  useEffect(() => { setSelectedStyle(project.style || ''); }, [project.id, project.style]);

  const saveInfo = async (updates) => {
    setSaving(true); setError('');
    try { await api.collabUpdateProject({ projectId: project.id, updates }); await refresh(); }
    catch (e) { setError(e.message); }
    finally { setSaving(false); }
  };

  const runAllAnalysis = async () => {
    if (analyzing) return;
    if (!selectedStyle) { setError('请先选择画风（AI真人 / 3D动漫 / 2D动漫）'); return; }
    setError(''); setNotice('');
    try {
      let analysisProject=project;
      if(script!==(project.script||'')){
        const saved=await api.collabUpdateProject({projectId:project.id,updates:{script}});
        analysisProject={...project,...(saved?.id?saved:{}),script};onProjectChange?.(analysisProject);
      }
      const result=await startCollabArtAnalysis({ project:analysisProject, assets, genre:project.genre, profile, api, refresh, accountId });
      await refresh();
      if(result.workflow?.mode==='guided'&&result.workflow.phase==='review')onOpenReview(result.workflow.episodeNumber);
    } catch (e) { setError(readableCloudError(e)); }
  };

  return (
    <div className="collab-info art-analysis-info">
      <aside className="collab-info-side" aria-label="美术分析配置">
        <header className="art-config-heading"><Palette size={20}/><div><h2>美术配置</h2></div></header>
        <div className="art-config-fields">
        <div className="collab-panel-title"><Palette size={15} /> 画风</div>
        <div className="collab-style-chips">
          {COLLAB_STYLES.map((s) => (
            <button key={s} disabled={!canEdit} aria-pressed={selectedStyle===s} className={`style-chip ${selectedStyle === s ? 'active' : ''}`}
              onClick={() => { const next = selectedStyle === s ? '' : s; setSelectedStyle(next); saveInfo({ style: next }); }}>{s}</button>
          ))}
        </div>
        <ProjectCompositionControl project={project} api={api} refresh={refresh} canEdit={canEdit} onProjectChange={onProjectChange}/>
        <div className="collab-panel-title"><Sparkles size={15} /> 分析模型</div>
        <select aria-label="分析模型" value={modelId} onChange={(e) => setModelId(e.target.value)} disabled={!canEdit || analyzing}>
          {!apiProfiles.length && <option value="">请先在 API 接口中添加模型</option>}
          {apiProfiles.map((p) => <option key={p.id} value={p.id} disabled={p.unavailable}>{p.name} · {p.model}</option>)}
        </select>
        </div>
        <div className="art-config-execution">
        {(error||analysisJob?.error)&&<div className="collab-error" role="alert">{error||analysisJob.error}</div>}
        <ManualArtBackground key={project.id} value={reviewStore.snapshot().scriptContext?.genre||project.genre||''} disabled={analyzing||saving} readOnly={!canEdit}
          onSave={async text=>{
            if(!canEdit||analyzing)throw Error('请停止当前分析后保存背景');
            await reviewStore.load(project,assets);
            await saveManualArtBackground({project,store:reviewStore,text});
          }}/>
        <ArtWorkflowControl workflow={workflow} onChange={mode=>reviewStore.setWorkflow(mode)} disabled={!canEdit||analyzing} onOpenReview={onOpenReview}/>
        <div className="collab-analysis-actions">
          <button className="primary collab-analyze-btn" onClick={()=>void runAllAnalysis()} disabled={!canEdit || analyzing || !profile || !analysisJob?.backgroundError&&workflow.mode==='guided'&&workflow.phase!=='generate'}>
            {analyzing ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />} {analyzing ? '分析中…' : analysisJob?.backgroundError?'重试背景分析':workflow.mode==='guided'?workflow.phase==='generate'?`生成第 ${workflow.episodeNumber} 集`:workflow.phase==='review'?`等待核实第 ${workflow.episodeNumber} 集`:'全剧已完成':'分析 / 继续未完成'}
          </button>
          {analyzing && <button className="danger" onClick={() => stopAnalysis({ projectId: project.id, api, accountId })}><X size={16} /> 停止分析</button>}
        </div>
        <button className="secondary art-export-button" onClick={onOpenReview}><ClipboardCheck size={15}/>打开清单核实</button>
        <button className="secondary art-export-button" onClick={async()=>{try{const store=getArtReviewStore({api,projectId:project.id,accountId});await store.load(project,assets);const content=Object.values(store.snapshot().episodes).map(r=>r.inventory||r.rawOutput).filter(Boolean).join('\n\n');if(!content){setNotice('暂无已保存的分析结果');return;}await api.saveTxt({name:project.name+'-已保存美术清单',content});}catch(e){setError(e.message);}}}><Download size={15}/>导出已保存清单</button>
        </div>
        <div className="art-config-status" aria-live="polite">
        <AnalysisSyncDetails job={analysisJob}/>
        {(notice || analysisJob?.notice || analysisJob?.retryNotice) && <div className="collab-notice" role="status">{analysisJob?.retryNotice || (analyzing&&analysisJob?.stageNotice) || notice || analysisJob?.notice}</div>}
        {analysisJob?.error&&analysisJob?.errors?.length>1&&<details className="collab-notice"><summary>其他分析问题（{analysisJob.errors.length-1}）</summary><ul>{analysisJob.errors.slice(1).map(message=><li key={message}>{message}</li>)}</ul></details>}
        </div>
      </aside>
      <section className="collab-info-script">
        <div className="collab-panel-title">
          <FileText size={16} /> 完整剧本<span className="art-script-edit-status">{!canEdit?'只读':script===(project.script||'')?'已保存':'有未保存修改'}</span>
          <button className="ghost collab-save-script" disabled={!canEdit || saving || script === (project.script || '')} onClick={() => saveInfo({ script })}>
            <Save size={14} /> {saving ? '保存中…' : '保存剧本'}
          </button>
        </div>
        <textarea aria-label="完整剧本" value={script} readOnly={!canEdit} onChange={(e) => setScript(e.target.value)} placeholder="这里展示项目的完整剧本，可直接修改后保存。" />
      </section>
    </div>
  );
}

function AppendCollabEpisodeDialog({ project, api, onClose, onAppended }) {
  const workspaceActive=useWorkspaceActive();
  const episodeInspection = inspectCollabEpisodes(project.episodes);
  const suggestedNumber = Math.max(0,...episodeInspection.episodes.map(episode=>episode.episodeNumber)) + 1;
  const [episodeNumber, setEpisodeNumber] = useState(suggestedNumber);
  const [title, setTitle] = useState(`第 ${suggestedNumber} 集`);
  const [content, setContent] = useState('');
  const [sourceName, setSourceName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(episodeInspection.error);
  const dialogRef = useRef(null);
  useEffect(() => { if(workspaceActive)dialogRef.current?.querySelector('textarea')?.focus(); }, [workspaceActive]);
  const importScript = async () => {
    setError('');
    try {
      const imported = await api.importFullScript?.();
      if (!imported?.content) return;
      const text = String(imported.content).replaceAll(String.fromCharCode(13, 10), '\n').replaceAll(String.fromCharCode(13), '\n').trim();
      const lines = text.split('\n');
      if (/^\s*(?:第[零〇一二两三四五六七八九十百千万\d]+集|Episode\s+\d+|EP\s*\d+)/i.test(lines[0]) && lines.slice(1).join('\n').trim()) {
        setTitle(lines[0].trim()); setContent(lines.slice(1).join('\n').trim());
      } else setContent(text);
      setSourceName(imported.fileName || '已导入剧本文件');
    } catch (e) { setError(`导入失败：${readableCloudError(e)}`); }
  };
  const submit = async () => {
    const number = Number(episodeNumber);
    if (!Number.isInteger(number) || number < 1) { setError('集数必须是大于 0 的整数'); return; }
    if (!content.trim()) { setError('请填写或导入本集剧本内容'); return; }
    if (episodeInspection.error) { setError(episodeInspection.error); return; }
    try { collabEpisodeNumber({ episodeNumber: number, title, content }); }
    catch (identityError) { setError(identityError.message); return; }
    setBusy(true); setError('');
    try {
      const saved = await api.collabAppendEpisode({
        projectId: project.id,
        episodeNumber: number,
        title: title.trim() || `第 ${number} 集`,
        content: content.trim(),
      });
      onAppended(saved, number); onClose();
    } catch (e) { setError(readableCloudError(e)); }
    finally { setBusy(false); }
  };
  if(!workspaceActive)return null;
  return createPortal(
    <div className="veil collab-append-episode-veil" onMouseDown={(event) => !busy && event.target === event.currentTarget && onClose()}>
      <div ref={dialogRef} className="modal collab-append-episode-modal" role="dialog" aria-modal="true" aria-labelledby="append-collab-episode-title">
        <header><div><span className="eyebrow">协作项目单向追加</span><h2 id="append-collab-episode-title">添加集数 / 剧本</h2></div><button className="ghost" onClick={onClose} disabled={busy} aria-label="关闭"><X size={18}/></button></header>
        <p className="collab-isolation-note">只追加到当前协作项目的总剧本与分集；不会更新导演工作台，也不会建立反向绑定。</p>
        <div className="collab-append-episode-fields"><label>集数<input type="number" min="1" step="1" value={episodeNumber} disabled={busy} onChange={(event) => { const value = event.target.value; setEpisodeNumber(value); if (!title.trim() || /^第\s*\d+\s*集$/.test(title)) setTitle(`第 ${value} 集`); }} /></label><label>标题<input value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} placeholder={`第 ${suggestedNumber} 集`} /></label></div>
        <label className="collab-append-script-field"><span>本集剧本</span><textarea value={content} disabled={busy} onChange={(event) => setContent(event.target.value)} placeholder="粘贴后续单集剧本，或从 TXT / Markdown / DOCX 导入。" /></label>
        <div className="collab-append-import"><button type="button" className="secondary" disabled={busy} onClick={importScript}><Upload size={14}/> 导入剧本文件</button>{sourceName && <small>{sourceName}</small>}<span>{content.length} 字</span></div>
        {error && <div className="collab-error" role="alert">{error}</div>}
        <footer><button className="ghost" onClick={onClose} disabled={busy}>取消</button><button className="primary" onClick={submit} disabled={busy || !content.trim()}>{busy ? '追加中…' : `添加第 ${episodeNumber || '—'} 集`}</button></footer>
      </div>
    </div>, document.body,
  );
}

function ForceEpisodeAnalysisDialog({ episodeNumber, onCancel, onConfirm }) {
  if(!useWorkspaceActive())return null;
  return createPortal(
    <div className="veil collab-force-analysis-veil" role="presentation">
      <div className="modal collab-force-analysis-modal" role="alertdialog" aria-modal="true" aria-labelledby="force-analysis-title">
        <Sparkles size={30}/><h2 id="force-analysis-title">重新生成第 {episodeNumber} 集美术</h2>
        <p>这会再次调用模型并产生费用。旧结果、已编辑资产和旧图片都不会删除；新结果仍只合并到当前协作项目。</p>
        <div className="modal-actions"><button className="ghost" onClick={onCancel}>取消</button><button className="primary danger" onClick={onConfirm}>确认付费重跑本集</button></div>
      </div>
    </div>, document.body,
  );
}

/* ================================================================
 * 生图框（美术/资产共用）：模型 + 画幅 + @参考 + 生成/上传
 * ================================================================ */
const imageConcurrencyOptions = [1,2,3,4,6,8,12,16,24,0].map(n=><option key={n} value={n}>{n?`${n} 张`:'不限并发'}</option>);
function AssetImageBatchProgress({batches,activity,canEdit,api,restart,recheck}) {
  const [restarting,setRestarting]=useState(null),[restartError,setRestartError]=useState('');
  if(!batches.length)return null;
  return <div className="asset-image-batch-progress" aria-label="项目生图进度">
    {batches.map(batch=><div className="asset-image-batch-progress-row" data-running={batch.running} key={batch.id}>
      <div className="asset-image-batch-status" role="status"><b>{batch.label}</b>{batch.channel&&<small>{batch.channel}</small>}<span>已处理 {batch.completed}/{batch.total} · 未完成 {batch.failed+batch.remaining}{batch.remaining?`（${batch.remaining} 项未开始）`:''}{batch.stopping?' · 正在保存':batch.running?' · 生成中':''}</span></div>
      {canEdit&&batch.running&&<button className="secondary" type="button" disabled={batch.stopping} onClick={()=>activity.stop(batch.id)}>停止后续生成</button>}
      {!batch.running&&<button type="button" className="ghost asset-image-batch-dismiss" aria-label={`关闭${batch.label}记录`} title="关闭记录" onClick={()=>activity.dismiss(batch.id)}><X size={15}/></button>}
      {batch.error&&<div className="collab-error" role="alert">{batch.error}</div>}
      {!!batch.failures.length&&<details><summary>查看失败详情（{batch.failed}）</summary><ul>{canEdit&&batch.failures.some(row=>row.libtvTaskId)&&<li><button type="button" className="secondary" disabled={restarting!==null} onClick={async()=>{
        setRestarting(batch.id);setRestartError('');
        const rows=batch.failures.filter(row=>row.libtvTaskId),errors=[];
        try{
          for(let i=0;i<rows.length;i+=3)await Promise.all(rows.slice(i,i+3).map(async row=>{
            try{if(await recheck(row.asset,row.libtvTaskId))activity.recoveredOriginal(row.asset.id,row.libtvTaskId);}
            catch(error){errors.push(row.name+' · '+readableCloudError(error));}
          }));
          setRestartError(errors.length?errors.slice(0,3).join('；'):'');
        }finally{setRestarting(null);}
      }}>{restarting===batch.id?'正在核验原任务…':'一键重查所有原任务'}</button></li>}{batch.failures.map((row,index)=><li key={index}>{row.name} · {row.remoteStatus==='awaiting-confirmation'?'官网待确认 · ':''}{readableCloudError(row.error)}
        {row.libtvCanvasUrl&&<>{canEdit&&(row.libtvIdleVerified||row.libtvIdleVerified===undefined&&row.remoteStatus==='awaiting-confirmation')&&<button type="button" className="ghost" disabled={restarting!==null} onClick={async()=>{
          setRestarting(row.asset.id);setRestartError('');
          try{if(await restart(row.asset))activity.recoveredOriginal(row.asset.id,row.libtvTaskId);}catch(error){setRestartError(readableCloudError(error));}finally{setRestarting(null);}
        }}>启动原节点</button>}{row.libtvCanvasUrl&&<button type="button" className="ghost" onClick={()=>api.openExternal(row.libtvCanvasUrl)}>打开原画布</button>}</>}
      </li>)}</ul></details>}
    </div>)}
    {restartError&&<p role="alert" className="collab-error">{restartError}</p>}
    {batches.some(batch=>!batch.running)&&<button type="button" className="ghost asset-image-batch-clear" onClick={()=>activity.dismiss()}>清理已结束</button>}
  </div>;
}
const assetReferenceKey = (projectId, assetId, accountId) => `xz-asset-reference:${accountId||'local'}:${projectId}:${assetId}`;
const requiresCharacterReference = (asset, assets) => asset?.category === 'character'
  && isCharacterWardrobeVariant(asset, assets);
const requiresAssetImageReference = (asset, assets) => requiresWardrobeBaselineImage(asset, assets) || isSceneLightingVariant(asset, assets);
const missingAssetImageReferenceMessage = asset => asset?.category==='scene'
  ? '这是场景时间版本，请先生成或选择场景基准参考图；也可在参考选项中明确选择“不引用参考”。'
  : '这是人物差异造型，请先生成或选择人物基准参考图；也可在参考选项中明确选择“不引用参考”。';
const readAssetReferenceChoice = (projectId, assetId, accountId) => {
  try { return localStorage.getItem(assetReferenceKey(projectId, assetId,accountId)); } catch { return null; }
};
const assetLocalReferenceKey = (accountId, projectId, assetId) => `xz-asset-local-reference:${accountId||'local'}:${projectId}:${assetId}`;
const readAssetLocalReference = (accountId, projectId, assetId) => {
  try { const value=JSON.parse(localStorage.getItem(assetLocalReferenceKey(accountId,projectId,assetId))||'null');return value?.kind==='image'&&typeof value.filePath==='string'&&value.filePath?value:null; } catch { return null; }
};
const resolveAssetImageReference = (asset, assets, choice, projectId, accountId) => {
  if(choice!=='__local__')return resolveAssetReference(asset,assets,choice);
  const localReference=readAssetLocalReference(accountId,projectId,asset.id);
  return localReference?{id:'__local__',name:localReference.name||'本机参考图',category:'reference',image_url:`xzmedia://local/${encodeURIComponent(localReference.filePath)}`,localReference}:null;
};
const assetImageReferences = refAsset => refAsset?.localReference?[refAsset.localReference]:refAsset?autoReferences(`@${refAsset.name}`,[refAsset]):[];

const attachImageToAsset = (asset,image) => ({
  ...asset, images:uniqueAssetImages([...(asset.images||[]),image]), image_url:image.url, adoptedImageId:image.id, noReferenceImage:false,
});

function startWorkspaceImageBatch({activity,jobs,api,project,assets,accountId,episode,profile,size,concurrency,draftStore,onAttached,label}) {
  const choices=new Map(jobs.map(({asset})=>[asset.id,readAssetReferenceChoice(project.id,asset.id,accountId)]));
  const channel=[profile.name,profile.model,profile.provider==='libtv'&&libtvSlotLabel(profile)].filter(Boolean).join(' · ');
  return activity.start(jobs,{label,channel,concurrency:concurrency||Infinity,onAttached,generate:async (asset,{referenceImage,referenceId,guard,dispatchGuard})=>{
    const draft=draftStore.read(project.id,asset.id);
    if(draft){
      await draftStore.save(api,project.id,asset.id,draft.content);
      dispatchGuard();
      asset={...asset,description:draft.content};
    }
    const liveAssets=referenceImage?assets.map(row=>row.id===referenceId?attachImageToAsset(row,referenceImage):row):assets;
    const choice=choices.get(asset.id);
    const refAsset=resolveAssetImageReference(asset,liveAssets,choice,project.id,accountId||'local');
    if(!matchingAssetImageRecovery(readAssetImageRecovery(project.id,asset.id,accountId),profile)&&requiresAssetImageReference(asset,liveAssets)&&!refAsset&&choice!=='')throw new Error(missingAssetImageReferenceMessage(asset));
    return saveGeneratedAssetImage({api,project,asset,accountId,episode,guard,beforeDispatch:dispatchGuard,respectReferencePreference:true,batchChannel:true,profile,size,
      prompt:buildImagePrompt(asset,refAsset,project.style,projectCharacterComposition(project),project),references:assetImageReferences(refAsset)});
  }});
}

async function saveGeneratedAssetImage({api,project,asset,accountId,episode,guard,beforeDispatch=guard,profile,prompt,size,references,recoveryOnly,respectReferencePreference,batchChannel,startOriginal,profiles}) {
  guard();
  const generated=await requestAssetImage(api,project.id,asset.id,{
    profileId:profile.profileId||profile.id,protocol:profile.protocol,provider:profile.provider,libtvOwnerKey:profile.libtvOwnerKey,...(profile?.provider==='libtv'?libtvScope(profile):{}),
    endpoint:profile.endpoint,apiKey:profile.apiKey,model:profile.model,prompt,size,references,
  },{accountId,beforeDispatch,recoveryOnly,respectReferencePreference,batchChannel,startOriginal,profiles});
  guard();
  if(!generated?.filePath)throw new Error('接口没有返回可保存的图片结果');
  let attached;
  try {
    attached=await api.collabAttachGeneratedAssetImage({projectId:project.id,assetId:asset.id,episode:asset.first_episode||episode||0,filePath:generated.filePath,accountId});
  } catch(error) {
    recordAssetSaveFailure(project.id,asset.id,accountId,error);
    throw error;
  }
  guard();
  if(!attached?.url)throw new Error('图片已下载，保存尚未完成，可继续保存原图');
  clearAssetImageRecovery(project.id,asset.id,accountId);
  return attached;
}

function AssetImageBox({ project, asset, assets, api, state, refresh, canEdit, generating = false, onGenerateImage, beforeGenerate, accountId, refId, setRefId, refAsset, imageRoutes }) {
  const workspaceActive=useWorkspaceActive();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selectedImageId, setSelectedImageId] = useState('');
  const [previewImage, setPreviewImage] = useState('');
  const [localImages, setLocalImages] = useState([]);
  const [showPrompt, setShowPrompt] = useState(false);
  const [renewedImages, setRenewedImages] = useState({});
  const recordRenewedImage = updated => setRenewedImages(current => ({...current, [updated.id]: updated}));
  useEffect(() => { setSelectedImageId(''); setPreviewImage(''); setLocalImages([]); setRenewedImages({}); }, [asset.id]);
  const {profiles:imageProfiles,id:profileId,choose:setProfileId,profile,recoveryProfile,selection:imageSelection}=useProjectAssetImageModel(api,state,imageRoutes,asset.id);
  const formats = imageModelFormats(profile);
  const [preferredSize, setSize] = useState(IMAGE_FORMATS[0].size);
  const size = formats.some(f=>f.size===preferredSize)?preferredSize:formats[0].size;
  const mates = useMemo(()=>projectAssetReferenceOptions(asset,assets),[assets,asset.id,asset.category]);
  const defaultReference = resolveAssetReference(asset, assets);
  const localReference=readAssetLocalReference(accountId,project.id,asset.id);
  const referenceRequired=requiresAssetImageReference(asset, assets);
  const explicitlyNoReference=refId==='';
  useEffect(() => { setLocalImages((current) => current.filter((local) => !(asset.images || []).some((remote) => remote.id === local.id))); }, [asset.images]);
  const images = uniqueAssetImages([...(asset.images?.length ? asset.images : (asset.image_url ? [{ id: 'legacy', url: asset.image_url, filename: `${asset.name}.png` }] : [])), ...localImages]).map(image => ({...image, projectId:project.id, assetId:asset.id}));
  const adoptedImage=adoptedAssetImage({...asset,images},{exact:asset.adoptedImageId===null&&!asset.image_url});
  const adoptImage=async()=>{if(!selectedImage||!canEdit)return;setBusy(true);setError('');try{await api.collabUpdateAsset({projectId:project.id,assetId:asset.id,updates:{adoptedImageId:selectedImage.id}});await refresh({assetsOnly:true,afterCurrent:true});}catch(e){setError(e.message);}finally{setBusy(false);}};
  const selectedImage = images.find((image) => image.id === selectedImageId) || adoptedImage || images[images.length - 1] || null;

  const [dispatchLabel,setDispatchLabel]=useState('');
  useEffect(()=>{
    setDispatchLabel('');
    if(!(busy||generating)||profile?.provider!=='libtv')return;
    return api.onLibTVResult?.(job=>{
      if(job.kind!=='image'||job.assetId!==asset.id||job.projectId!==project.id||String(job.referenceAccountId)!==String(accountId))return;
      setDispatchLabel(libtvDispatchLabel(job)||({queued:'官网排队中',running:'官网生成中','awaiting-confirmation':'官网待确认'}[job.remoteStatus])||'');
    });
  },[api,busy,generating,profile?.provider,asset.id,project.id,accountId]);
  const storedImage=readAssetImageRecovery(project.id,asset.id,accountId);
  const pendingImage=matchingAssetImageRecovery(storedImage,recoveryProfile);
  const legacyReceipt=accountId&&!storedImage&&readAssetImageRecovery(project.id,asset.id);
  const hasUnownedRecovery=Boolean(legacyReceipt);
  const [,bumpNoticeRevision]=useState(0);
  const notice=readAssetImageNotice(project.id,asset.id,accountId);
  const inspectTaskId=pendingImage?.taskId?pendingImage.taskId:null;
  const inspectLive=workspaceActive&&pendingImage?.provider==='libtv'&&!pendingImage?.filePath;
  useEffect(()=>{
    const listener=({detail})=>{
      if(detail.assetId!==asset.id||detail.projectId!==project.id||String(detail.accountId)!==String(accountId))return;
      bumpNoticeRevision(n=>n+1);
      if(detail.attached){setError('');void Promise.resolve(refresh({assetsOnly:true,afterCurrent:true})).catch(()=>{});}
    };
    window.addEventListener('xz-libtv-asset-changed',listener);
    return()=>window.removeEventListener('xz-libtv-asset-changed',listener);
  },[asset.id,project.id,accountId,refresh]);
  useEffect(()=>{
    if(!inspectTaskId||!api.generationRefresh)return;
    let mounted=true;
    inspectAssetReceipt(api,project.id,asset.id,accountId,inspectTaskId,{live:inspectLive}).then(changed=>{if(changed&&mounted)bumpNoticeRevision(n=>n+1);});
    return ()=>{mounted=false;};
  },[api,project.id,asset.id,accountId,inspectTaskId,inspectLive]);
  const generate = async (options) => {
    const recoverOnly=Boolean(pendingImage)||options?.recoverLegacy===true;
    if (generating || busy || !canEdit) return;
    if (!profile && (!recoverOnly||options?.startOriginal)) { setError(imageSelection.enabled?'请核对 LibTV 账号并重新选择可用型号。':'请先在画布或 API 配置中添加图片生成接口'); return; }
    if(!recoverOnly&&referenceRequired&&!refAsset&&!explicitlyNoReference){setError(missingAssetImageReferenceMessage(asset));return;}
    setError(''); setBusy(true);
    try {
      if (beforeGenerate) await beforeGenerate();
      const prompt = buildImagePrompt(asset, refAsset, project.style, projectCharacterComposition(project), project);
      const generationProfile = profile || {};
      if (onGenerateImage) {
        const attached = await onGenerateImage({ asset, profile: generationProfile, prompt, size, references: assetImageReferences(refAsset), recoveryOnly:recoverOnly,startOriginal:options?.startOriginal });
        if (attached?.url) { setLocalImages((current) => [...current.filter((item) => item.id !== attached.id), attached]); setSelectedImageId(attached.id); }
      }
      else {
        const generated = await requestAssetImage(api, project.id, asset.id, { profileId:profile?.profileId||profile?.id,protocol: profile?.protocol, provider: profile?.provider, libtvOwnerKey:profile?.libtvOwnerKey,...(profile?.provider==='libtv'?libtvScope(profile):{}), endpoint: profile?.endpoint, apiKey: profile?.apiKey, model: profile?.model, prompt, size, references: assetImageReferences(refAsset) },{recoveryOnly:recoverOnly,accountId,batchChannel:true,startOriginal:options?.startOriginal,profiles:state.mediaProfiles});
        const attached = generated?.filePath ? await api.collabAttachGeneratedAssetImage({ projectId: project.id, assetId: asset.id, episode: asset.first_episode || 0, filePath: generated.filePath, accountId }) : null;
        if (attached) { clearAssetImageRecovery(project.id, asset.id,accountId); setLocalImages(current=>[...current.filter(item=>item.id!==attached.id),attached]); setSelectedImageId(attached.id); }
        await refresh();
        return attached;
      }
    } catch (e) { recordAssetSaveFailure(project.id,asset.id,accountId,e);setError(readableCloudError(e)); }
    finally { setBusy(false); }
  };

  const uploadLocal = async () => {
    if (busy || !canEdit) return;
    setBusy(true); setError('');
    try { const r = await api.collabUploadAssetImage({ projectId: project.id, assetId: asset.id, episode: asset.first_episode || 0 }); if (r?.url) { clearAssetImageNotice(project.id,asset.id,accountId);clearAssetImageRecovery(project.id,asset.id,accountId); setLocalImages((current) => [...current.filter((item) => item.id !== r.id), r]); setSelectedImageId(r.id); } if (r) await refresh(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const importReference = async () => {
    if(busy||generating||!canEdit)return;
    setBusy(true);setError('');
    try {
      const file=api.mediaImportFile?await api.mediaImportFile('image'):(await api.mediaImportFiles('image'))?.[0];
      if(!file)return;
      const reference={...file,id:crypto.randomUUID(),kind:'image'};
      localStorage.setItem(assetLocalReferenceKey(accountId,project.id,asset.id),JSON.stringify(reference));
      setRefId('__local__');
    } catch(e) { setError(readableCloudError(e)); }
    finally { setBusy(false); }
  };
  const previewRequest = useRef(0);
  useEffect(() => { previewRequest.current++; }, [asset.id, selectedImage?.id]);
  const deleteImage = async () => {
    if (!selectedImage || selectedImage.id === 'legacy' || !canEdit || busy) return;
    const assetId = asset.id;
    const imageId = selectedImage.id;
    if (!await confirmAction('删除这张图片？若正在采用，将改用最新的剩余图片。', {danger: true})) return;
    setBusy(true);
    setError('');
    let deleted = false;
    try {
      const result = await api.collabDeleteAssetImage({projectId: project.id, assetId, imageId});
      if (result?.ok !== true) throw new Error(result?.error || '未确认删除，请刷新后重试');
      deleted = true;
      setLocalImages(current => current.filter(image => image.id !== imageId));
      setSelectedImageId(current => current === imageId ? '' : current);
      previewRequest.current++;
      setPreviewImage('');
      await refresh({assetsOnly: true, afterCurrent: true, assetImageDeletion: {assetId, imageId}});
    } catch (error) {
      setError(`${deleted ? '图片已删除，刷新失败' : '删除图片失败'}：${readableCloudError(error)}`);
    } finally {
      setBusy(false);
    }
  };
  const downloadImage = async () => { if (!selectedImage) return; setError(''); try { await api.collabExportImages({ archive: false, filename: displayAssetName(asset,assets), images: [{ ...selectedImage, assetName: displayAssetName(asset,assets) }] }); } catch (e) { setError(`下载失败：${e.message}`); } };
  const openOriginal = async () => {
    const request=++previewRequest.current;
    setError('');
    try {
      const resolve=api.collabLoadAssetImage || api.collabResolveAssetImage;
      const image=resolve ? await resolve({projectId:project.id,assetId:asset.id,imageId:selectedImage.id,original:true}) : selectedImage;
      if(request===previewRequest.current) setPreviewImage(image.url);
    } catch(e) { if(request===previewRequest.current) setError(`大图加载失败：${e.message}`); }
  };

  return (
    <div className="collab-image-box">
      <div className="collab-panel-title"><ImageIcon size={15} /> 图片生成 <button className="ghost" onClick={()=>void refresh({assetsOnly:true,afterCurrent:true}).catch(e=>setError(e.message))}><RefreshCw size={13}/>刷新图片</button> <span className="collab-ep-badge">{images.length} 张</span></div>
      <div className="collab-image-preview">
        {selectedImage ? <button type="button" className="collab-asset-image-button" onClick={openOriginal} title="点击放大查看原图"><CloudAssetImage api={api} projectId={project.id} assetId={asset.id} image={selectedImage} onResolved={recordRenewedImage} className="collab-asset-image" alt={asset.name} loading="lazy" /></button> : <div className="collab-asset-image empty"><ImageIcon size={23} /><span>等待第一张定稿</span></div>}
        {images.length > 1 && <div className="collab-image-thumbs" aria-label={`${asset.name} 图片历史`}>{images.map((image, index) => <button key={image.id || index} className={selectedImage?.id === image.id ? 'active' : ''} onClick={() => setSelectedImageId(image.id)} aria-label={`查看第 ${index + 1} 张图片`}><CloudAssetImage api={api} projectId={project.id} assetId={asset.id} image={image} alt={`${asset.name}-${index + 1}`} loading="lazy" /></button>)}</div>}
      </div>
      {selectedImage && <div className="collab-image-item-actions"><button className={`asset-image-adopt${selectedImage.id===adoptedImage?.id?' adopted':''}`} disabled={!canEdit||busy||selectedImage.id===adoptedImage?.id} onClick={adoptImage}>{selectedImage.id===adoptedImage?.id?'已采用':'采用此图'}</button><button className="ghost" onClick={downloadImage}>单独下载</button>{selectedImage.id !== 'legacy' && <button className="danger" onClick={deleteImage} disabled={!canEdit||busy}>删除图片</button>}</div>}
      <div className="collab-image-controls">
        <select aria-label={`${asset.name} 生图接口`} value={profileId} onChange={(e) => setProfileId(e.target.value)}><option value="">{imageProfiles.length ? '选择生图接口' : '未配置生图接口'}</option>{imageProfiles.map((p) => <option key={p.id} value={p.id} disabled={p.unavailable}>{p.name} · {p.model}</option>)}</select>
        <LibTVSlotSelect selection={imageSelection} missingModel={!profile} disabled={busy||generating}/>
        <select aria-label="图片画幅" value={size} onChange={(e) => setSize(e.target.value)}>{formats.map((format) => <option key={format.value} value={format.size}>{format.label}</option>)}</select>
        <div className="asset-reference-controls">
        <label className="collab-ref-picker"><AtSign size={13} /><select aria-label={`${asset.name} 参考图片`} value={refId ?? "__auto__"} onChange={(e) => setRefId(e.target.value === "__auto__" ? null : e.target.value)}><option value="__auto__">{defaultReference ? `默认参考 ${defaultReference.name}` : referenceRequired?`等待${asset.category==='scene'?'场景':'人物'}基准参考图`:"默认（不引用参考）"}</option><option value="">不引用参考</option>{localReference&&<option value="__local__">本机参考 {localReference.name}</option>}{mates.map((m) => <option key={m.id} value={m.id}>参考 {displayAssetName(m,assets)}</option>)}</select></label>
        {(api.mediaImportFile||api.mediaImportFiles)&&<button type="button" className="secondary asset-local-reference-button" aria-label="选择本机参考图" onClick={importReference} disabled={busy||generating||!canEdit}><Upload size={13}/> 本机参考图</button>}
        </div>
        {!mates.length&&<small className="collab-ref-hint">项目暂无可选参考图。可先上传或生成资产图片，再在此选择。</small>}
        {hasUnownedRecovery&&legacyReceipt.taskId&&<button className="secondary" disabled={busy||generating||!canEdit} onClick={()=>generate({recoverLegacy:true})}>核对并恢复原任务</button>}
        {notice&&!pendingImage&&<div className="image-recovery-panel" role="status">
          <span>{notice.message}</span>
          {notice.libtvCanvasUrl&&<button className="secondary" onClick={()=>api.openExternal(notice.libtvCanvasUrl)}>打开原画布</button>}
          <button className="ghost" aria-label="关闭结果提示" onClick={()=>{clearAssetImageNotice(project.id,asset.id,accountId);setError('');bumpNoticeRevision(n=>n+1);}}><X size={14}/></button>
        </div>}
        {hasUnownedRecovery&&<button className="secondary" disabled={busy||generating||!canEdit} onClick={async()=>{
          if(await confirmAction('此资产有旧版未归属的生图记录。请先核对生成历史；解除恢复记录后再次生图可能重复计费。',{danger:true})){
            clearAssetImageRecovery(project.id,asset.id);setError('已解除旧版恢复记录。');
          }
        }}>解除旧版生图记录</button>}
        {pendingImage ? <section className="image-recovery-panel" aria-label="图片结果恢复">
          <strong>{libtvDispatchLabel(pendingImage)||(pendingImage.remoteStatus==='awaiting-confirmation'?'官网待确认':pendingImage.remoteStatus==='queued'?'官网排队中':pendingImage.remoteStatus==='running'?'官网生成中'+(Number.isFinite(pendingImage.progress)?' · '+pendingImage.progress+'%':''):pendingImage.filePath?'原图等待保存':pendingImage.taskId?'生成任务待恢复':'图片结果待取回')}</strong>
          <p>{assetImageRecoverySummary(pendingImage)}</p>
          <div className="image-recovery-row"><button className="primary" onClick={generate} disabled={generating||busy||!canEdit||pendingImage.reason==='expired'}>{generating||busy?<Loader2 size={14} className="spin"/>:<RefreshCw size={14}/>} {generating||busy?'处理中…':pendingImage.filePath?'继续保存图片':pendingImage.taskId?'查询原任务':'重试取回原图'}</button><button className="secondary" onClick={uploadLocal} disabled={busy||generating||!canEdit}><Upload size={14}/> 上传原图</button></div>
          <div className={`image-recovery-row${pendingImage.receiptId?'':' image-recovery-single'}`}>
            {(pendingImage.libtvIdleVerified||pendingImage.libtvIdleVerified===undefined&&pendingImage.remoteStatus==='awaiting-confirmation')&&canEdit&&<button className="secondary" disabled={busy||generating} onClick={()=>generate({startOriginal:true})}>启动原节点</button>}{pendingImage.libtvCanvasUrl&&<button className="secondary" onClick={()=>api.openExternal(pendingImage.libtvCanvasUrl)}>打开原画布</button>}
            {pendingImage.receiptId&&<button className="secondary" disabled={busy||generating||!api.mediaOpenImageResult} onClick={async()=>{try{await api.mediaOpenImageResult({receiptId:pendingImage.receiptId});setError('已打开结果地址。如能看到原图，可保存后点击上传原图。');}catch(e){setError(e.message);}}}>打开结果地址</button>}
            <button className="secondary image-recovery-abandon" disabled={busy||generating||!canEdit} onClick={async ()=>{if((await confirmAction(`${pendingImage.taskId?'原生成任务可能仍在运行，放弃恢复不会取消上游任务。':'原恢复记录仍保留在本机。'}确定放弃旧结果？之后点击“生成图片”会重新调用接口并可能产生费用。`, {danger:true}))){clearAssetImageRecovery(project.id,asset.id,accountId);setError('已放弃旧结果；可上传原图，或点击“生成图片”提交新任务（可能产生费用）。');}}}>放弃旧结果</button>
          </div>
          <small>恢复只取回原结果；放弃后再点“生成图片”会提交新任务，可能产生费用。</small>
          {error&&<div className="image-recovery-error" role="alert">{error}</div>}
        </section>:<div className="collab-image-actions"><button className="primary" onClick={generate} disabled={generating||busy||!canEdit}>{generating||busy?<Loader2 size={14} className="spin"/>:<Sparkles size={14}/>} {generating||busy?dispatchLabel||'处理中…':'生成图片'}</button><button className="secondary" onClick={uploadLocal} disabled={busy||generating||!canEdit}><Upload size={14}/> 上传</button></div>}
        {refAsset&&asset.category==='scene'&&parseAssetName(asset.name).base===parseAssetName(refAsset.name).base&&<small className="collab-ref-hint">将参考 {refAsset.name} 的第一张图片，保持同地点布局，仅改变时间光线</small>}
        {referenceRequired&&asset.category!=='scene'&&!refAsset&&explicitlyNoReference&&<small className="collab-ref-hint">已明确不引用参考，本次不会锁定身份一致性。</small>}
        {referenceRequired&&asset.category==='scene'&&!refAsset&&explicitlyNoReference&&<small className="collab-ref-hint">已明确不引用参考，本次无法保证场景布局一致。</small>}
        {referenceRequired&&!refAsset&&!explicitlyNoReference&&<small className="collab-ref-hint">{asset.category==='scene'?'请先生成或选择场景基准参考图，避免只改变光线时重新设计布局。':'请先生成或选择人物基准参考图，避免差异造型生成另一张脸。'}</small>}
        {error && !pendingImage && error!==notice?.message && <div className="collab-error" role="alert">{error}</div>}
        <button type="button" className="ghost art-final-prompt-button" onClick={() => setShowPrompt(true)}>查看实际生图提示词</button>
      </div>
      {workspaceActive && showPrompt && createPortal(<div className="veil" onMouseDown={event => event.target === event.currentTarget && setShowPrompt(false)}><div className="modal art-final-prompt-modal" role="dialog" aria-modal="true" aria-label="实际生图提示词"><header><h2>实际生图提示词</h2><button className="ghost" onClick={() => setShowPrompt(false)} aria-label="关闭提示词预览"><X size={18} /></button></header><FormattedEditor readOnly value={buildImagePrompt(asset, refAsset, project.style, projectCharacterComposition(project), project)} aria-label="最终发送的提示词" /><div className="modal-actions"><button className="primary" onClick={() => setShowPrompt(false)}>完成</button></div></div></div>, document.body)}
      <ImageLightbox image={previewImage} alt={asset.name} onClose={() => setPreviewImage('')} />
    </div>
  );
}

/* ================================================================
 * 每行资产工作区：身份信息 → 描述编辑 → 生图框
 * ================================================================ */
function AssetDetail({ project, asset, assets, api, state, refresh, canEdit, generating = false, onGenerateImage, draftStore, accountId, imageRoutes }) {
  const workspaceActive=useWorkspaceActive();
  const [revisionModelId,setRevisionModelId,revisionProfile]=useWindowModel(`asset-revision:${project.id}:${asset.id}`,state.apiProfiles||[],state.activeApiId);
  const prefixed = asset.description ?? '';
  const [draft, setDraft] = useState(() => draftStore.read(project.id, asset.id)?.content ?? prefixed);
  const draftRef = useRef(draft);
  const savedRef = useRef(prefixed);
  const [saveError, setSaveError] = useState('');
  const [saveNotice, setSaveNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [modifyOpen, setModifyOpen] = useState(false);
  const [instruction, setInstruction] = useState('');
  const revisionJobs=useMemo(()=>assetRevisionJobs(draftStore),[draftStore]);
  const revisionJob=useSyncExternalStore(listener=>revisionJobs.subscribe(project.id,asset.id,listener),()=>revisionJobs.read(project.id,asset.id));
  const modifying=revisionJob?.status==='running';
  const [modifyError, setModifyError] = useState('');
  const promptSettings = readAssetPrompt({ ...asset, description: draft }, project.style, projectCharacterComposition(project));
  const [storedRefId, setReferenceId] = useState(() => readAssetReferenceChoice(project.id, asset.id,accountId));
  const refId=normalizeAssetReferenceChoice(asset,assets,storedRefId);
  const setRefId = id => {
    const key = assetReferenceKey(project.id, asset.id,accountId);
    try { if (id === null) localStorage.removeItem(key); else localStorage.setItem(key, id); } catch {}
    setReferenceId(id);
  };
  const refAsset = resolveAssetImageReference(asset, assets, refId, project.id, typeof accountId==='string'?accountId:'local');
  const portraitReference = usesCharacterPortraitReference(asset, refAsset, promptSettings.mode);
  const referenceCostume = portraitReference && requiresCharacterReference(asset, assets);
  const projectedContent = referenceCostume ? referencedWardrobeContent(promptSettings.content) : promptSettings.content;
  const completedDescription=completedReviewPrompt({...asset,description:draft});
  useEffect(() => {
    draftStore.reconcile(project.id, asset);
    const pending = draftStore.read(project.id, asset.id);
    const next = pending?.content ?? prefixed;
    savedRef.current = prefixed;
    draftRef.current = next;
    setDraft(next);
  }, [asset.id, asset.description, project.style]);

  useEffect(()=>draftStore.subscribe(project.id,asset.id,()=>{const next=draftStore.read(project.id,asset.id)?.content??prefixed;draftRef.current=next;setDraft(next);}),[draftStore,project.id,asset.id,prefixed]);

  const edit = (content) => {
    draftRef.current = content;
    setDraft(content);
    draftStore.write(project.id, asset.id, content);
    setSaveError(''); setSaveNotice('草稿已保留；离开编辑框或点击生成时保存到云端');
  };

  const editContent = (content) => {
    const current = readAssetPrompt({ ...asset, description: draftRef.current }, project.style, projectCharacterComposition(project));
    edit(draftRef.current.startsWith('【生图前置 · ') ? serializeAssetPrompt({ ...current, content }) : content);
  };
  const editSettings = (updates) => {
    const current = readAssetPrompt({ ...asset, description: draftRef.current }, project.style, projectCharacterComposition(project));
    edit(serializeAssetPrompt({ ...current, ...updates, ...('prefix' in updates&&!('composition' in updates)?{composition:'custom'}:{}) }));
  };
  const changePromptMode = (mode) => {
    const current = readAssetPrompt({ ...asset, description: draftRef.current }, project.style, projectCharacterComposition(project));
    editSettings({ mode, composition:'project', prefix: defaultAssetPromptPrefix({ ...asset, description: current.content }, project.style, mode, projectCharacterComposition(project)) });
  };

  const changeComposition=composition=>{const current=readAssetPrompt({...asset,description:draftRef.current},project.style,projectCharacterComposition(project));editSettings({composition,prefix:composition==='custom'?current.prefix:defaultAssetPromptPrefix({...asset,description:current.content},project.style,current.mode,composition==='project'?projectCharacterComposition(project):composition)});};

  const save = async () => {
    let content = draftRef.current;
    if (!canEdit || content === savedRef.current && !draftStore.read(project.id, asset.id)) return;
    const current = readAssetPrompt({ ...asset, description: content }, project.style, projectCharacterComposition(project));
    const previous = referenceCostume ? readAssetPrompt({ ...asset, description: savedRef.current }).content : '';
    if (referenceCostume && usesCharacterPortraitReference(asset, refAsset, current.mode) && current.content !== previous) {
      const filtered = retainCostumeContinuity(referencedWardrobeContent(current.content), previous);
      if (filtered !== current.content) {
        content = content.startsWith('【生图前置 · ') ? serializeAssetPrompt({ ...current, content: filtered }) : filtered;
        edit(content);
      }
    }
    setSaving(true); setSaveError('');
    try {
      await draftStore.save(api, project.id, asset.id, content);
      savedRef.current = content;
      if (draftRef.current === content) { setSaveError(''); setSaveNotice('提示词已保存到云端'); }
      await refresh();
    } catch (error) {
      setSaveNotice(''); setSaveError(`${readableCloudError(error)}。修改内容已保留，可重试保存。`);
      throw error;
    }
    finally { setSaving(false); }
  };

  const modifyPrompt = () => {
    if (!canEdit || !instruction.trim() || modifying) return;
    if (!revisionProfile) { setModifyError('请先在「API 接口」中添加并启用一个大语言模型'); return; }
    const request={projectId:project.id,asset,assets,project,inputDescription:draftRef.current,instruction:instruction.trim(),profile:{...revisionProfile},api,refresh,portraitReference:referenceCostume};
    setModifyError('');setModifyOpen(false);setInstruction('');
    void revisionJobs.start(request);
  };

  return (
    <div className="collab-asset-detail">
      <section className="collab-asset-desc">
        <div className="collab-panel-title">
          <PencilLine size={15} /><strong>{displayAssetName(asset, assets)} 提示词</strong>
          <span className="collab-ep-badge">出现于：{(asset.episodes || []).map((e) => `第${e}集`).join('、') || '—'}</span>
        </div>
        {completedDescription&&<div className="collab-notice" role="status">清单另有完整外貌描述，可按需采用。<button className="secondary" disabled={!canEdit||modifying||saving} onClick={async()=>{editContent(completedDescription);await save().catch(()=>{});}}>采用完整描述</button></div>}
        <FormattedEditor commitDelay={1200} aria-label="资产提示词" value={draft === savedRef.current ? projectedContent : promptSettings.content} readOnly={!canEdit || modifying} onChange={(e) => editContent(e.target.value)} onBlur={() => save().catch(() => {})} placeholder="可直接修改；生成图片会使用这里的最新提示词。" />
        {!!asset.reviewPromptAlternatives?.length&&<label className="art-prompt-mode">读取的提示词版本<select aria-label="读取的提示词版本" value="" disabled={!canEdit||modifying} onChange={e=>{if(e.target.value==='')return;const item=asset.reviewPromptAlternatives[Number(e.target.value)];if(item)editContent(item.description);}} onBlur={()=>save().catch(()=>{})}><option value="">沿用当前提示词</option>{asset.reviewPromptAlternatives.map((item,index)=><option key={index} value={index}>{index===0?'第一次读取':`后续读取 ${index}`}</option>)}</select><small>选择后保存到当前美术卡片，核实名单不变。</small></label>}
        <div className="art-prompt-settings"><div className="art-prompt-toolbar">
          <div className="art-prompt-mode"><b>生图前置</b>{asset.category === 'character' ? <select aria-label="人物构图模式" value={promptSettings.mode} disabled={!canEdit || modifying} onChange={event => changePromptMode(event.target.value)} onBlur={() => save().catch(() => {})}>{['single', 'creature', 'group', 'free'].map(mode => <option key={mode} value={mode}>{ASSET_PROMPT_MODES[mode]}</option>)}</select> : <span>{ASSET_PROMPT_MODES[promptSettings.mode]}</span>}<small>{promptSettings.mode==='creature'&&promptSettings.composition!=='custom'?'生物三视图 · 无人物场景':promptSettings.composition==='custom'?'手写前置 · 已保留':promptSettings.composition==='project'?'跟随项目默认':'本卡独立构图'}</small></div>
          {asset.category==='character'&&promptSettings.mode==='single'&&<label className="art-prompt-mode art-composition-select"><b>人物构图</b><select aria-label="人物图片构图" value={promptSettings.composition} disabled={!canEdit||modifying} onChange={e=>changeComposition(e.target.value)} onBlur={()=>save().catch(()=>{})}><option value="project">跟随项目默认</option>{Object.entries(CHARACTER_COMPOSITIONS).map(([id,item])=><option key={id} value={id}>{item.label}</option>)}<option value="custom">手写前置（保留原文）</option></select><small>{promptSettings.composition==='project'?CHARACTER_COMPOSITIONS[projectCharacterComposition(project)].label:'单卡选择优先于项目默认'}</small></label>}
        <div className="collab-asset-actions">
          <button className="primary" onClick={() => save().catch(() => {})} disabled={!canEdit || saving || modifying}><Save size={14} /> {saving ? '保存中…' : '保存提示词'}</button>
          <button className="secondary" onClick={() => { setModifyError(''); setInstruction(revisionJob?.instruction||''); setModifyOpen(true); }} disabled={!canEdit || modifying}>{modifying?'AI 后台修改中…':'AI 修改提示词'}</button>
        </div>
        </div>
          <details className="art-prefix-editor"><summary>编辑前置 <span>{promptSettings.mode === 'group' ? '同图多人，各有不同' : promptSettings.prefix ? '查看并调整构图与画风要求' : '无额外前置'}</span></summary><textarea aria-label="生图前置" value={promptSettings.prefix} readOnly={!canEdit || modifying} onChange={event => editSettings({ prefix: event.target.value })} onBlur={() => save().catch(() => {})} placeholder="可自由填写，也可清空。不会再自动追加隐藏前置。" /><button type="button" className="ghost" disabled={!canEdit || modifying} onClick={() => changePromptMode(promptSettings.mode)}>恢复项目默认前置</button></details>
        </div>
        <small className="collab-draft-status" role="status">{modifying?'AI 正在后台修改，可切换其他卡片；完成后自动写回本卡。':revisionJob?.status==='completed'?'AI 修改已完成并保存到云端。':saveNotice || '可直接手动编辑；单张和批量生成均使用最新提示词。'}</small>
        {revisionJob?.status==='error'&&<div className="collab-error" role="alert">AI 修改未完成：{revisionJob.error}。修改意见已保留，可重试。</div>}
        {revisionJob?.status==='conflict'&&<div className="collab-notice" role="status">{revisionJob.error}<button type="button" className="secondary" disabled={!canEdit||modifying} onClick={()=>{edit(revisionJob.description);void save().catch(()=>{});}}>采用 AI 结果</button></div>}
        {saveError && <div className="collab-error" role="alert">{saveError}</div>}
      </section>
      <AssetImageBox project={project} asset={{ ...asset, description: draft }} assets={assets} api={api} state={state} refresh={refresh} canEdit={canEdit && !modifying} generating={generating} onGenerateImage={onGenerateImage} beforeGenerate={save} accountId={accountId} refId={refId} setRefId={setRefId} refAsset={refAsset} imageRoutes={imageRoutes} />
      {workspaceActive && modifyOpen && createPortal(<div className="veil" onMouseDown={(event) => !modifying && event.target === event.currentTarget && setModifyOpen(false)}>
        <div className="modal collab-modify-prompt-modal" role="dialog" aria-modal="true" aria-label="AI 修改提示词">
          <h2>AI 修改提示词</h2><ModelSelect profiles={state.apiProfiles||[]} value={revisionModelId} onChange={setRevisionModelId} disabled={modifying} label="修改提示词模型"/>
          <label>当前提示词</label>
          <FormattedEditor className="modify-original-content" value={projectedContent} readOnly />
          <label>修改意见</label>
          <textarea aria-label="修改意见" value={instruction} disabled={modifying} onChange={(event) => setInstruction(event.target.value)} placeholder="描述你希望 AI 调整的内容，例如建筑年代、人物服装或构图。" autoFocus />
          {modifyError && <div className="collab-error">{modifyError}</div>}
          <div className="modal-actions"><button className="ghost" disabled={modifying} onClick={() => setModifyOpen(false)}>取消</button><button className="primary" onClick={modifyPrompt} disabled={!instruction.trim() || modifying}>{modifying ? '正在修改…' : '应用 AI 修改'}</button></div>
        </div>
      </div>, document.body)}
    </div>
  );
}

function ManualAssetDialog({ project, api, refresh, onClose, initialName = '', initialCategory = 'character', initialEpisode = null, baseline = null }) {
  const workspaceActive=useWorkspaceActive();
  const [name, setName] = useState(initialName); const [description, setDescription] = useState(''); const [category, setCategory] = useState(initialCategory); const [episodes, setEpisodes] = useState(initialEpisode ? [initialEpisode] : []); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const dialogRef = useRef(null);
  const projectEpisodes = inspectCollabEpisodes(project.episodes).episodes.map((item) => item.episodeNumber);
  useEffect(() => {
    const previousFocus = document.activeElement;
    if(workspaceActive)dialogRef.current?.querySelector('input')?.focus();
    return () => previousFocus?.focus?.();
  }, []);
  const handleDialogKeyDown = (event) => {
    if (event.key === 'Escape' && !busy) { event.preventDefault(); onClose(); }
    if (event.key !== 'Tab') return;
    const controls = [...(dialogRef.current?.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)') || [])];
    const first = controls[0]; const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  const toggleEpisode = (ep) => setEpisodes((xs) => xs.includes(ep) ? xs.filter((x) => x !== ep) : [...xs, ep].sort((a, b) => a - b));
  const submit = async () => { if(baseline&&(!parseAssetName(name).variant||parseAssetName(name).base!==parseAssetName(baseline.name).base)){setError('请沿用人物名称并填写新妆造名称，例如：'+parseAssetName(baseline.name).base+'-面试装');return;} if (!name.trim() || !episodes.length) { setError('请填写资产名称并选择至少一集'); return; } setBusy(true); try { await api.collabCreateAsset({ projectId: project.id, name: `【${name.trim().replace(/^【|】$/g, '')}】`, category, episodes, firstEpisode:Math.min(...episodes), description:baseline?wardrobeDescription(baseline,description):description }); await refresh(); onClose(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  if(!workspaceActive)return null;
  return createPortal(
    <div className="veil collab-manual-asset-veil" onMouseDown={(event) => { if (!busy && event.target === event.currentTarget) onClose(); }}>
      <div ref={dialogRef} className="modal collab-manual-asset-modal" role="dialog" aria-modal="true" aria-labelledby="manual-asset-title" onKeyDown={handleDialogKeyDown}>
        <header className="manual-asset-header"><div><span className="eyebrow">ASSET LIBRARY</span><h2 id="manual-asset-title">{baseline?'添加妆造':'手动添加资产'}</h2></div><button type="button" className="ghost" onClick={onClose} disabled={busy} aria-label="关闭添加资产"><X size={19} /></button></header>
        <div className="manual-asset-body">{baseline&&<p className="collab-notice">人物基准：{baseline.name}。自动继承第一套人物设定与参考图，只填写本次服装/状态差异。</p>}
          <div className="manual-asset-fields"><label>资产名称<input value={name} disabled={busy} onChange={(e) => setName(e.target.value)} placeholder="例如：姜蓝-白衣常服" /></label><label>资产类型<select value={category} disabled={busy} onChange={(e) => setCategory(e.target.value)}>{Object.entries(ASSET_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label></div>
          <label className="manual-description-field">资产描绘<textarea value={description} disabled={busy} onChange={(e) => setDescription(e.target.value)} placeholder="描述形象、服装或场景细节，可在创建后继续编辑。" /></label>
          <div className="manual-episode-heading"><b>同步到集数</b><span>已选 {episodes.length} 集</span><button type="button" className="ghost" disabled={busy || !projectEpisodes.length} onClick={() => setEpisodes(episodes.length === projectEpisodes.length ? [] : projectEpisodes)}>{episodes.length === projectEpisodes.length && projectEpisodes.length ? '清空选择' : '选择全部'}</button></div>
          <div className="manual-episode-picks">{projectEpisodes.map((ep) => <label key={ep} className={episodes.includes(ep) ? 'selected' : ''}><input type="checkbox" disabled={busy} checked={episodes.includes(ep)} onChange={() => toggleEpisode(ep)} /><span>第 {ep} 集</span></label>)}</div>
          {!projectEpisodes.length && <p className="collab-hint">请先在项目中添加剧本分集，再将资产关联到集数。</p>}
        </div>
        <footer className="manual-asset-footer">{error && <div className="collab-error" role="alert">{error}</div>}<div className="modal-actions"><small>已选 {episodes.length} 集</small><button className="ghost" onClick={onClose} disabled={busy}>取消</button><button className="primary" onClick={submit} disabled={busy}>{busy ? '保存中…' : '添加资产'}</button></div></footer>
      </div>
    </div>, document.body,
  );
}

export function AssetIdentity({ asset, assets = [], index, checked, onToggle, generating, children, promptBinding, referencePreference, referencePreferenceDisabled }) {
  const usage=assetPromptUsage(promptBinding,asset);
  const imageCount = asset.images?.length || (asset.image_url ? 1 : 0);
  const noReferenceImage = assetSkipsReferenceImage(asset);
  const parsed = parseAssetName(asset.category === 'prop' ? displayAssetName(asset, assets) : asset.name);
  return <aside className="art-row-identity">
    <div className="art-row-index"><span>{String(index + 1).padStart(2, '0')}</span>{onToggle && <input type="checkbox" aria-label={`选择 ${asset.name} 批量生成`} checked={checked} onChange={onToggle} />}</div>
    <strong>{parsed.base || asset.name}</strong>
    {parsed.variant && <span className="art-row-variant">{parsed.variant}</span>}
    {asset.category==='prop'&&usage.promptMode&&<small>关联 {usage.promptIds.length} 条提示词</small>}
    {!!asset.sceneIds?.length && <AssetSceneLinks key={asset.id} sceneIds={usage.sceneIds} promptIds={usage.promptIds} promptMode={usage.promptMode} name={parsed.base || asset.name}/>}
    {Array.isArray(asset.sceneIds)&&!asset.sceneIds.length&&!asset.episodes?.length&&<small>已移出场景 · 历史图片保留</small>}
    <small>{asset.reused ? `复用自第 ${asset.first_episode} 集` : asset.first_episode ? `首现 · 第 ${asset.first_episode} 集` : ASSET_CATEGORIES[asset.category]}</small>
    <span className={`art-row-state ${generating ? 'generating' : noReferenceImage ? 'reference-exempt' : imageCount ? 'ready' : ''}`}>{generating ? <Loader2 size={11} className="spin" /> : <span />}{generating ? '生成中' : noReferenceImage ? '无需参考图' : imageCount ? `${imageCount} 张图片` : '待生成'}</span>
    {referencePreference&&!assetHasAdoptedImage(asset)&&<button className="ghost asset-reference-preference" type="button" disabled={referencePreferenceDisabled||generating} onClick={()=>void referencePreference([asset],!noReferenceImage)}>{noReferenceImage?'取消无需参考图':'标记无需参考图'}</button>}
    {children}
  </aside>;
}

function selectedReferencePreferenceAssets(rows, selectedIds, generatingIds) {
  const selected = new Set(selectedIds);
  return rows.filter(asset=>selected.has(asset.id)&&!generatingIds.has(asset.id)&&!assetHasAdoptedImage(asset)&&!assetSkipsReferenceImage(asset));
}

function useAssetReferencePreference({api, projectId, accountId, scope, canEdit, refresh, onSaved, generatingIds}) {
  const updating = useRef(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState(null);
  const current=useRef(null),mounted=useRef(false);
  current.current={scope,canEdit};
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const change = async (rows,noReferenceImage,{confirmCategory}={}) => {
    if(!canEdit||updating.current||!api.collabSetAssetReferenceImagePreference)return;
    const assetIds=rows.filter(asset=>!generatingIds.current.has(asset.id)&&
      (noReferenceImage?!assetHasAdoptedImage(asset)&&!assetSkipsReferenceImage(asset):assetSkipsReferenceImage(asset))).map(asset=>asset.id);
    if(!assetIds.length)return;
    updating.current=true;
    setBusy(true);
    try{
      if(confirmCategory&&!await confirmAction(`将当前${confirmCategory}分类的 ${assetIds.length} 项资产标为「无需参考图」。标记后这些资产不参与一键生图，之后可一键取消。`,{title:'批量标记无需参考图',acceptLabel:'确定标记'}))return;
      if(!mounted.current||current.current.scope!==scope||!current.current.canEdit)return;
      setMessage(null);
      const result=await api.collabSetAssetReferenceImagePreference({projectId,assetIds,noReferenceImage});
      const count=result.updatedIds.length,skipped=result.skippedIds.length;
      onSaved?.(projectId,accountId,result.updatedIds,noReferenceImage);
      setMessage({scope,text:[count?(noReferenceImage?`已标记 ${count} 项无需参考图`:`已取消 ${count} 项标记`):'',skipped?`已跳过 ${skipped} 项`:''].filter(Boolean).join(' · ')||'无需变更',
        undoIds:confirmCategory?result.updatedIds:[]});
      await refresh({assetsOnly:true,afterCurrent:true});
    }catch(error){setMessage(previous=>({scope,error:true,text:readableCloudError(error),undoIds:previous?.scope===scope?previous.undoIds:[]}));}
    finally{updating.current=false;setBusy(false);}
  };
  return {busy,updating,message:message?.scope===scope?message:null,change:canEdit&&api.collabSetAssetReferenceImagePreference?change:null};
}

function AssetReferencePreferenceActions({preference,category,selected,assets,batchBusy,generatingIds}) {
  const marked=assets.filter(assetSkipsReferenceImage);
  const restorable=marked.filter(asset=>!generatingIds.has(asset.id));
  const undo=restorable.filter(asset=>preference.message?.undoIds?.includes(asset.id));
  const disabled=batchBusy||preference.busy;
  if(!preference.change&&!marked.length&&!preference.message)return null;
  return <div className="asset-reference-preference-actions" role="group" aria-label="参考图管理">
    {preference.change&&<button type="button" className="secondary" disabled={disabled||!selected.length} onClick={()=>void preference.change(selected,true,{confirmCategory:ASSET_CATEGORIES[category]})}>一键确定无需参考图（{selected.length}）</button>}
    {marked.length>0&&<span className="asset-reference-preference-count">无需参考图 {marked.length} 项</span>}
    {preference.change&&marked.length>0&&<button type="button" className="secondary" disabled={disabled||!restorable.length} onClick={()=>void preference.change(restorable,false)}>一键取消无需参考图（{restorable.length}）</button>}
    {preference.message&&<span className={preference.message.error?'collab-error':'asset-reference-preference-count'} role={preference.message.error?'alert':'status'}>{preference.message.text}</span>}
    {preference.change&&undo.length>0&&<button type="button" className="secondary" disabled={disabled} onClick={()=>void preference.change(undo,false)}>撤销</button>}
  </div>;
}

// Keep anchor offsets in sync when the toolbar wraps at smaller window sizes.
function useAssetLocator(scope) {
  const root = useRef(null);
  const targets = useRef(new Map());
  const [active, setActive] = useState('');
  useEffect(() => {
    setActive('');
    const node = root.current;
    if (!node) return;
    const head = node.querySelector('.collab-art-head');
    const subhead = node.querySelector('.art-workbench-subhead');
    const measure = () => {
      const headHeight = head?.offsetHeight || 0;
      node.style.setProperty('--art-head-height', `${headHeight}px`);
      node.style.setProperty('--art-anchor-offset', `${headHeight + (subhead?.offsetHeight || 0) + 24}px`);
    };
    const observer = new ResizeObserver(measure);
    if (head) observer.observe(head);
    if (subhead) observer.observe(subhead);
    measure();
    return () => observer.disconnect();
  }, [scope]);
  const register = (key) => (node) => { if (node) targets.current.set(key, node); else targets.current.delete(key); };
  const locate = (key) => {
    const target = targets.current.get(key);
    if (!target) return;
    setActive(key);
    target.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
    target.focus({ preventScroll: true });
  };
  return { root, active, register, locate };
}

function assetLocations(rows, category, allAssets = rows) {
  if (category === 'character') return groupCharacterAssets(rows).map((group) => ({
    id: group.variants[0].id, name: group.base, count: `${group.variants.length} 套妆造`,
    images: group.variants.reduce((total, item) => total + (item.images?.length || (item.image_url ? 1 : 0)), 0),
  }));
  return rows.map((asset) => ({ id: asset.id, name: asset.category === 'prop' ? displayAssetName(asset, allAssets) : asset.name.replace(/^【|】$/g, ''), count: ASSET_CATEGORIES[category], images: asset.images?.length || (asset.image_url ? 1 : 0) }));
}

function AssetQuickNav({ entries, locator, rail = false }) {
  return <nav className={rail ? 'asset-locator-rail' : 'art-quick-nav'} aria-label={rail ? '全剧资产快速定位' : '本集资产快速定位'}>
    {rail && <div className="asset-locator-heading"><b>快速定位</b><span>{entries.length} 项</span></div>}
    <div className="asset-locator-items">{entries.map((entry, index) => <button type="button" key={entry.id} className={locator.active === entry.id ? 'active' : ''} aria-current={locator.active === entry.id ? 'location' : undefined} onClick={() => locator.locate(entry.id)} title={`${entry.name} · ${entry.count}`}>
      {rail && <span className="asset-locator-number">{String(index + 1).padStart(2, '0')}</span>}
      <span className="asset-locator-copy"><b>{entry.name}</b><small>{entry.count}{rail ? ` · ${entry.images} 张图片` : ''}</small></span>
    </button>)}</div>
    {!entries.length && <small className="asset-locator-empty">暂无匹配资产</small>}
  </nav>;
}

/* ================================================================
 * 美术：按集分框 → 人物/场景/道具 → 资产列表+描述+生图
 * ================================================================ */
export function ArtSection({ project, assets, api, state, refresh, canEdit, draftStore, onProjectChange, accountId, onOpenReview, onReferencePreferenceChange, onImageAttached }) {
  const workspaceActive=useWorkspaceActive();
  const {data:promptBinding}=useProjectPromptBinding({api,project,assets,accountId,localSources:state.directorProjects});
  const imageRoutes=useProjectAssetImageRoutes(state,accountId,project.id);
  const {profiles:batchProfiles,id:batchProfileId,choose:setBatchProfileId,profile:batchProfile,selection:batchSelection}=useProjectAssetImageModel(api,state,imageRoutes);
  const analysisProfiles=state.apiProfiles||[];
  const [analysisModelId,setAnalysisModelId,analysisProfile]=useWindowModel(`analysis:${project.id}`,analysisProfiles,state.activeApiId);
  const artNav={accountId,projectId:project.id,section:'art'};
  const [episode, setEpisode] = useState(()=>readCollabNavigation(artNav).episodeNumber??null);
  const chooseArtEpisode=number=>{rememberCollabNavigation(artNav,{episodeNumber:number});setEpisode(number);};
  const [category, setCategory] = useState('character');
  const [search, setSearch] = useState('');
  const locator = useAssetLocator(`${project.id}:${episode}:${category}`);
  const [manualOpen, setManualOpen] = useState(false);
  const [batchSelectedIds, setBatchSelectedIds] = useState([]);
  const previousBatchAssets = useRef({ episode: null, assets: [] });
  const [wholeDialog,setWholeDialog]=useState(false);
  const [imageConcurrency,setImageConcurrency]=useState(2);
  const batchFormats = imageModelFormats(batchProfile);
  const [preferredBatchSize, setBatchSize] = useState(IMAGE_FORMATS[0].size);
  const batchSize = batchFormats.some(f=>f.size===preferredBatchSize)?preferredBatchSize:batchFormats[0].size;
  const [exportError, setExportError] = useState('');
  const isProducer=collaborationRole(project,accountId)==='producer';
  const [clearingImages, setClearingImages] = useState(false);
  const clearProjectImages = async () => {
    if (!canEdit || !isProducer || clearingImages) return;
    if (!await confirmAction('确定清除整个项目的全部图片缓存？请先确认已下载到本地。', {danger: true})) return;
    setClearingImages(true);
    setExportError('');
    let cleared = false;
    try {
      const result = await api.collabClearAssetImages({projectId: project.id});
      if (result?.ok !== true) throw new Error(result?.error || '未确认清除，请刷新后重试');
      cleared = true;
      await refresh({assetsOnly: true, afterCurrent: true, assetImageDeletion: {clear: true}});
    } catch (error) {
      setExportError(`${cleared ? '图片已清除，刷新失败' : '清除图片失败'}：${readableCloudError(error)}`);
    } finally {
      setClearingImages(false);
    }
  };
  const [exportChoiceOpen, setExportChoiceOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportAudioChoice,setExportAudioChoice]=useState(null);
  const askExport=run=>{setExportChoiceOpen(false);setExportAudioChoice({run});};
  const exportWithVoices=async(images,folder,layout)=>askExport(async includeAudio=>{try{let rows=images;if(includeAudio){const store=getArtReviewStore({api,projectId:project.id,accountId});await store.load(project,assets);let ledger=store.snapshot();
   if(project.storageMode==='cloud'&&api.collabListVoiceSlots){
    const view=await getCloudVoiceStore({api,projectId:project.id,accountId}).load();
    ledger=applyCloudVoiceProfiles(ledger,view,project.id);
   }
   rows=[...images,...sceneVoiceExports({voiceCards:projectVoiceCards(project,ledger)})];}await exportImages(rows,folder,layout);}catch(error){setExportError(error.message);}});
  const [exportBinding,setExportBinding]=useState(null),[exportVersion,setExportVersion]=useState(''),[exportBindingError,setExportBindingError]=useState('');
  const availableExportBinding=exportBinding||(!promptBinding?.error?promptBinding:null);
  const exportVersions=availableExportBinding?.currentSnapshot?bindingVersionOptions(availableExportBinding.currentSnapshot,availableExportBinding.saved):[];
  const selectedExportVersion=exportVersions.some(row=>row.id===exportVersion)?exportVersion:exportVersions[0]?.id||'';
  useEffect(()=>{
    let alive=true;if(!exportChoiceOpen)return;
    setExportBindingError('');
    if(promptBinding?.currentSnapshot){setExportBinding(promptBinding);return;}
    setExportBinding(null);
    Promise.resolve(api.promptArtStatus?.({projectId:project.id})).then(async status=>{
      if(!status?.enabled||!alive){if(alive)setExportBindingError('当前账号未启用提示词关联导出');return;}
      const store=getArtReviewStore({api,projectId:project.id,accountId});
      const [saved]=await Promise.all([api.promptArtLoad({projectId:project.id,accountId}),store.load(project,assets)]);
      const currentSnapshot=bindingSnapshot(project,store.snapshot(),assets,saved?.snapshot);
      if(alive)setExportBinding({saved,currentSnapshot,...selectBindingVersion(currentSnapshot,saved)});
    }).catch(error=>alive&&setExportBindingError(error.message));
    return()=>{alive=false;};
  },[exportChoiceOpen,project.id,accountId,promptBinding]);
  const exportPromptVersion=async(includeAudio=false)=>{
    try{
      const fresh=await loadFreshBinding({api,projectId:project.id,accountId,localSources:state.directorProjects,versionId:selectedExportVersion,allowUnbound:true});
      const images=promptExportImages(fresh.snapshot,fresh.decisions,{includeAudio});
      await exportImages(images,`${project.name}-${bindingVersionOptions(fresh.currentSnapshot,fresh.saved).find(row=>row.id===selectedExportVersion)?.label||'提示词'}-按提示词美术图片`,'prompt');
    }catch(error){setExportError(error.message);}
  };

  const [analysisError, setAnalysisError] = useState('');
  const [appendOpen, setAppendOpen] = useState(false);
  const [forceConfirmOpen, setForceConfirmOpen] = useState(false);
  const [generatingAssetIds, , generatingAssetIdsRef, activity, batches] = useAssetImageActivity(project.id,accountId);
  const referencePreference=useAssetReferencePreference({api,projectId:project.id,accountId,scope:JSON.stringify([project.id,accountId,episode,category]),refresh,canEdit,onSaved:onReferencePreferenceChange,generatingIds:generatingAssetIdsRef});
  const analysisJob=useCollabAnalysisJob(project,api,accountId,assets);
  const analyzing=['running','stopping'].includes(analysisJob?.status);
  const episodeInspection=inspectCollabEpisodes(project.episodes);
  const scriptEpisodes=episodeInspection.episodes;
  const episodeIdentityError=episodeInspection.error;
  const scriptEpisodeCount=scriptEpisodes.length;
  const sequentialEpisodes=scriptEpisodes.every((item,index)=>item.episodeNumber===index+1)?Array.from({ length: scriptEpisodeCount }, (_, index) => index + 1):[];
  const episodes=[...new Set([...scriptEpisodes.map(item=>item.episodeNumber),...sequentialEpisodes,...episodeNumbersFromAssets(assets)])].sort((a,b)=>a-b);
  const episodeDetails=new Map(scriptEpisodes.map(item=>[item.episodeNumber,item]));
  const imagesForAssets = (rows) => rows.flatMap((item) => uniqueAssetImages(item.images?.length ? item.images : item.image_url ? [{id:'legacy',url:item.image_url}] : []).map((image) => ({ ...image, projectId:project.id, assetId:item.id, assetName: displayAssetName(item,assets), episodes:item.episodes||[], first_episode:item.first_episode,sceneIds:item.sceneIds||[] })));
  const projectImages = imagesForAssets(assets);
  const exportImages = async (images, folderName, layout='flat') => { setExportChoiceOpen(false);setExportError('');setExporting(true); try { await api.collabExportImages({ archive: true, folderName, images,layout }); } catch (e) { setExportError(`导出失败：${e.message}`); }finally{setExporting(false);} };
  const analyzeEpisode=async(force=false)=>{
    if(analyzing||episode===null)return;
    if(!project.style){setAnalysisError('请先到「信息读取」选择画风');return;}
    setAnalysisError('');
    try{await startCollabArtAnalysis({project,assets,genre:project.genre,profile:analysisProfile,api,refresh,targetEpisodeNumbers:[episode],force,accountId});}
    catch(error){setAnalysisError(readableCloudError(error));}
  };
  useEffect(() => {
    const jobs = buildAssetGenerationJobs(assets, episode);
    const previous = previousBatchAssets.current;
    setBatchSelectedIds(current => previous.episode !== episode ? ungeneratedAssets(jobs).map(asset => asset.id) : reconcileAssetSelection(current, previous.assets, jobs));
    previousBatchAssets.current = { episode, assets: jobs };
  }, [episode, assets]);
  const onGenerateImage=({asset,profile,prompt,size,references=[],recoveryOnly=false,startOriginal})=>
    activity.runSingle(asset.id,async guard=>{
      const image=await saveGeneratedAssetImage({api,project,asset,profile,prompt,size,references,recoveryOnly,guard,accountId,batchChannel:true,startOriginal,profiles:state.mediaProfiles});
      onImageAttached(project.id,accountId,asset.id,image);
      return image;
    });
  const imagePlan=()=>planArtImageBatch(assets,{readReference:id=>readAssetReferenceChoice(project.id,id,accountId),readRecovery:id=>matchingAssetImageRecovery(readAssetImageRecovery(project.id,id,accountId),batchProfile)});
  const wholeCount=imagePlan().filter(({asset})=>!generatingAssetIds.has(asset.id)).length;
  const generateBatch = async (whole=false) => {
    if(!batchProfile||!canEdit||referencePreference.updating.current)return;
    await inspectBatchImageReceipts(api,project.id,whole?assets:assets.filter(asset=>batchSelectedIds.includes(asset.id)),accountId,batchProfile);
    const jobs=imagePlan().filter(({asset})=>whole||asset.category===category&&batchSelectedIds.includes(asset.id));
    setWholeDialog(false);
    return startWorkspaceImageBatch({activity,jobs,api,project,assets,accountId,episode,profile:batchProfile,size:batchSize,concurrency:imageConcurrency,draftStore,
      label:whole?'美术 · 全剧图片':`美术 · 第 ${episode} 集${ASSET_CATEGORIES[category]}`,
      onAttached:(asset,image)=>onImageAttached(project.id,accountId,asset.id,image),
    });
  };
  const wholeControls=<button className="primary" disabled={!canEdit||referencePreference.busy||!wholeCount} onClick={()=>setWholeDialog(true)}><Sparkles size={14}/> 一键生成全剧图片</button>;
  const imageProgress=<AssetImageBatchProgress activity={activity} batches={batches} canEdit={canEdit} api={api} restart={asset=>onGenerateImage({asset,profile:{},recoveryOnly:true,startOriginal:true})} recheck={(asset,taskId)=>{
    if(readAssetImageRecovery(project.id,asset.id,accountId)?.taskId!==taskId)return;
    return onGenerateImage({asset,profile:{},recoveryOnly:true});
  }}/>;
  const wholeModal=workspaceActive&&wholeDialog&&createPortal(
    <div className="veil"><div className="modal art-image-batch-modal" role="dialog" aria-modal="true" aria-label="确认生成全剧图片">
      <header><h2>生成全剧图片</h2><button className="ghost" aria-label="关闭" onClick={()=>setWholeDialog(false)}><X size={18}/></button></header>
      <div className="art-image-batch-summary"><strong>待完成 {wholeCount} 项 · 人物 / 场景 / 道具</strong><p>已有图片跳过，跨集复用资产只生成一次；先完成基准，再生成差异造型。</p><p>待下载结果优先恢复。新图片会调用所选接口并产生费用。</p></div>
      <div className="art-image-batch-fields">
        <ModelSelect profiles={batchProfiles} value={batchProfileId} onChange={setBatchProfileId} label="全剧生图模型" displayLabel="生图模型"/><LibTVSlotSelect selection={batchSelection} missingModel={!batchProfile}/>
        <label><span>生成画幅</span><select aria-label="全剧生成画幅" value={batchSize} onChange={e=>setBatchSize(e.target.value)}>{batchFormats.map(f=><option key={f.value} value={f.size}>{f.label}</option>)}</select></label>
        <label><span>并发数量</span><select aria-label="全剧图片并发数量" value={imageConcurrency} onChange={e=>setImageConcurrency(Number(e.target.value))}>{imageConcurrencyOptions}</select></label>
      </div>
      <footer className="art-image-batch-footer"><small>默认 2 张；可停止后续任务，已经开始的任务会完成并保存。失败项不会自动重复付费生成。</small><div className="modal-actions"><button className="secondary" onClick={()=>setWholeDialog(false)}>取消</button><button className="primary" disabled={!batchProfile} onClick={()=>generateBatch(true)}>确认开始生成</button></div></footer>
    </div></div>,document.body);

  if (episode === null || !episodes.includes(episode)) {
    return (
      <div className="collab-art-overview">
        {wholeModal}
        {imageProgress}
        {exportError&&<div className="collab-error" role="alert">{exportError}</div>}
        <ProjectCompositionControl project={project} api={api} refresh={refresh} canEdit={canEdit} onProjectChange={onProjectChange}>{wholeControls}</ProjectCompositionControl>
        <div className="collab-art-exportbar"><b>全剧已生成 {projectImages.length} 张图片</b><button className="primary collab-add-episode-button" onClick={() => setAppendOpen(true)} disabled={!canEdit||Boolean(episodeIdentityError)}><Plus size={14}/> 添加集数</button><button className="secondary manual-add-button" onClick={() => setManualOpen(true)} disabled={!canEdit}><Plus size={14}/> 手动添加资产</button><button className="secondary" onClick={() => setExportChoiceOpen(true)} disabled={!projectImages.length||exporting}>{exporting?'正在导出…':'导出整部剧图片'}</button>{isProducer && <button className="danger" onClick={clearProjectImages} disabled={!canEdit||clearingImages}>清除图片缓存</button>}</div>
        {exportChoiceOpen&&<ArtExportChoiceDialog versions={exportVersions} version={selectedExportVersion} onVersionChange={setExportVersion} loading={!availableExportBinding&&!exportBindingError} error={exportBindingError} exporting={exporting} onClose={()=>setExportChoiceOpen(false)} onChoose={layout=>{if(layout==='flat')void exportImages(projectImages,`${project.name}-全部美术图片`,'flat');else if(layout==='episode')void exportWithVoices(projectImages,`${project.name}-按集美术素材`,'episode');else if(layout==='scene')void exportWithVoices(projectImages,`${project.name}-按场景美术素材`,'scene');else askExport(exportPromptVersion);}}/>}
        {exportAudioChoice&&<ArtExportAudioDialog onClose={()=>setExportAudioChoice(null)} onChoose={includeAudio=>{const run=exportAudioChoice.run;setExportAudioChoice(null);void run(includeAudio);}}/>}
        {episodeIdentityError&&<div className="collab-error" role="alert">分集编号异常：{episodeIdentityError}。核对编号后可追加分集。</div>}
        {analysisJob?.notice && <div className="collab-notice">{analysisJob.notice}</div>}
        {analysisJob?.error && <div className="collab-error">{analysisJob.error}</div>}
        <AnalysisSyncDetails job={analysisJob}/>
        <div className="collab-episode-grid">
        {episodes.map((ep) => {
          const chars = assetsForEpisode(assets, ep, 'character').length;
          const scenes = assetsForEpisode(assets, ep, 'scene').length;
          const props = assetsForEpisode(assets, ep, 'prop').length;
          const imageCount = imagesForAssets(assets.filter((asset) => (asset.episodes || []).includes(ep))).length;
          const detail=episodeDetails.get(ep);
          return (
            <button key={ep} className="collab-episode-card" onClick={() => { chooseArtEpisode(ep); setCategory('character'); setSearch(''); }}>
              <b>第 {ep} 集</b>
              {detail?.title && detail.title !== `第 ${ep} 集` && <span>{detail.title}</span>}
              <small>{analysisJob?.pendingEpisodes?.includes(ep)?'候选清单待核实':project.analysis_progress?.[ep]?.review?Object.keys(project.analysis_progress[ep].review.published||{}).length?'已发布核实清单':'候选清单待核实':project.analysis_progress?.[ep]?'历史美术已同步':'尚未分析'} · 人物 {chars} · 场景 {scenes} · 道具 {props} · 图片 {imageCount} 张</small>
            </button>
          );
        })}
        {!episodes.length && <div className="collab-empty small"><Palette size={28}/><p>还没有剧本分集。点击「添加集数」填写或导入第一集剧本。</p></div>}
        </div>
        {manualOpen && <ManualAssetDialog project={project} api={api} refresh={refresh} onClose={() => setManualOpen(false)} />}
        {appendOpen&&!episodeIdentityError && <AppendCollabEpisodeDialog project={project} api={api} onClose={() => setAppendOpen(false)} onAppended={(saved,number) => { onProjectChange?.(saved); chooseArtEpisode(number); }} />}
      </div>
    );
  }

  const categoryAssets = assetsForEpisode(assets, episode, category);
  const filtered = categoryAssets.filter((asset) => [asset.name,displayAssetName(asset,assets)].some(name=>name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
  const list = category === 'character' ? groupCharacterAssets(filtered).flatMap((group) => group.variants) : filtered;
  const locations = assetLocations(list, category, assets);
  const episodeImages = imagesForAssets(assets.filter((asset) => (asset.episodes || []).includes(episode)));
  const episodeJobs = buildAssetGenerationJobs(assets, episode);
  const pendingEpisodeJobs = ungeneratedAssets(episodeJobs.filter(asset=>asset.category===category));
  const allPendingSelected = pendingEpisodeJobs.length > 0 && pendingEpisodeJobs.every(asset => batchSelectedIds.includes(asset.id));
  const selectedGenerationCount=pendingEpisodeJobs.filter(asset=>batchSelectedIds.includes(asset.id)&&!generatingAssetIds.has(asset.id)).length;
  const referencePreferenceTargets=selectedReferencePreferenceAssets(list,batchSelectedIds,generatingAssetIds);

  return (
    <div ref={locator.root} className="collab-art art-workbench art-episode-workbench">
      <div className="collab-episode-analysisbar">
        <div><b><Sparkles size={15}/> 第 {episode} 集增量美术</b></div>
        <button className="secondary" onClick={onOpenReview}><ClipboardCheck size={14}/>清单核实</button>
        <ModelSelect profiles={analysisProfiles} value={analysisModelId} onChange={setAnalysisModelId} disabled={analyzing} label="本集分析模型"/>
        <button className="primary" onClick={() => analyzeEpisode(false)} disabled={!canEdit||analyzing||!episodeDetails.has(episode)}>{analyzing?<Loader2 size={14} className="spin"/>:<Sparkles size={14}/>} {analyzing?'分析中…':'生成本集 / 继续'}</button>
        <button className="secondary collab-force-analysis" onClick={() => setForceConfirmOpen(true)} disabled={!canEdit||analyzing||!episodeDetails.has(episode)}>重新生成本集美术</button>
        {analyzing&&<button className="danger" onClick={() => stopAnalysis({projectId:project.id,api,accountId})}><X size={14}/> 停止</button>}
      </div>
      {analysisError&&<div className="collab-error">{analysisError}</div>}
      {episodeIdentityError&&<div className="collab-error" role="alert">分集编号异常：{episodeIdentityError}</div>}
      {analysisJob?.error&&<div className="collab-error">{analysisJob.error}</div>}
      {analysisJob?.notice&&<div className="collab-notice">{analysisJob.notice}</div>}
      <div className="collab-art-head">
        <div className="collab-art-head-left"><button className="ghost" onClick={() => chooseArtEpisode(null)}><ArrowLeft size={15} /> 全部集数</button><label className="art-episode-picker">选集<select aria-label="美术选集" value={episode} onChange={e=>{chooseArtEpisode(Number(e.target.value));setSearch('');setExportError('');}}>{episodes.map(n=><option value={n} key={n}>第 {n} 集{episodeDetails.get(n)?.title&&episodeDetails.get(n).title!==`第${n}集`?` · ${episodeDetails.get(n).title}`:''}</option>)}</select></label><button className="secondary manual-add-button" onClick={() => setManualOpen(true)} disabled={!canEdit}><Plus size={14} /> 添加资产</button><div className="collab-cat-tabs">
          {Object.entries(ASSET_CATEGORIES).map(([key, label]) => (
            <button key={key} className={category === key ? 'active' : ''} onClick={() => { setCategory(key); setSearch(''); }}>{label}</button>
          ))}
        </div><div className="art-whole-generation art-whole-generation-inline"><button className="secondary" disabled={!canEdit||referencePreference.busy||!wholeCount} onClick={()=>setWholeDialog(true)}>一键生成全剧图片</button></div></div>
        <div className="collab-art-head-right"><ProjectCompositionControl inline project={project} api={api} refresh={refresh} canEdit={canEdit} onProjectChange={onProjectChange}/><ModelSelect profiles={batchProfiles} value={batchProfileId} onChange={setBatchProfileId} label="批量生图模型"/><LibTVSlotSelect selection={batchSelection} missingModel={!batchProfile}/><select className="batch-size-picker" aria-label="批量生成画幅" value={batchSize} onChange={event => setBatchSize(event.target.value)}>{batchFormats.map(format => <option key={format.value} value={format.size}>{format.label}</option>)}</select><select aria-label="本集图片并发数量" value={imageConcurrency} onChange={e=>setImageConcurrency(Number(e.target.value))}>{imageConcurrencyOptions}</select><button className="secondary" onClick={() => exportImages(episodeImages, `第${episode}集`)} disabled={!episodeImages.length}>导出本集图片（{episodeImages.length}）</button><button className="secondary" disabled={referencePreference.busy||!pendingEpisodeJobs.length} onClick={() => setBatchSelectedIds(current=>[...current.filter(id=>!pendingEpisodeJobs.some(asset=>asset.id===id)),...(allPendingSelected?[]:pendingEpisodeJobs.map(asset=>asset.id))])}>{allPendingSelected ? '取消全选' : '全选未生成'}</button><button className="primary" onClick={()=>generateBatch(false)} disabled={!selectedGenerationCount || !batchProfile || referencePreference.busy || !canEdit}>{`一键生成（${selectedGenerationCount}）`}</button></div>
      </div>
      {wholeModal}
      {exportError && <div className="collab-error">{exportError}</div>}
      <div className="asset-aux-toolbar">
        <div className="art-workbench-subhead"><span>{ASSET_CATEGORIES[category]} · {categoryAssets.length} 项</span><AssetQuickNav entries={locations} locator={locator} /><input type="search" aria-label="搜索本集资产" placeholder="搜索资产名称" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
        <AssetReferencePreferenceActions preference={referencePreference} category={category} selected={referencePreferenceTargets} assets={categoryAssets} generatingIds={generatingAssetIds}/>
      </div>
      {imageProgress}
      <div className="collab-art-body art-workbench-rows">
        {list.map((selected, index) => <article ref={locator.register(selected.id)} tabIndex={-1} key={selected.id} className={`art-workbench-row ${batchSelectedIds.includes(selected.id) ? 'is-selected' : ''}`} aria-label={selected.name}>
          <AssetIdentity asset={selected} assets={assets} promptBinding={promptBinding} index={index} checked={batchSelectedIds.includes(selected.id)} onToggle={!canEdit||referencePreference.busy||assetSkipsReferenceImage(selected)?undefined:()=>setBatchSelectedIds(current=>current.includes(selected.id)?current.filter(id=>id!==selected.id):[...current,selected.id])} generating={generatingAssetIds.has(selected.id)} referencePreference={referencePreference.change} referencePreferenceDisabled={referencePreference.busy} />
          <AssetDetail key={selected.id} project={project} asset={selected} assets={assets} api={api} state={state} refresh={refresh} canEdit={canEdit&&!referencePreference.busy} generating={generatingAssetIds.has(selected.id)} onGenerateImage={onGenerateImage} draftStore={draftStore} accountId={accountId} imageRoutes={imageRoutes} />
        </article>)}
        {!list.length && <div className="collab-empty small">{search ? '没有找到匹配的资产' : `本集没有${ASSET_CATEGORIES[category]}资产`}</div>}
      </div>
      {manualOpen && <ManualAssetDialog project={project} api={api} refresh={refresh} initialCategory={category} initialEpisode={episode} onClose={() => setManualOpen(false)} />}
      {forceConfirmOpen&&<ForceEpisodeAnalysisDialog episodeNumber={episode} onCancel={() => setForceConfirmOpen(false)} onConfirm={() => { setForceConfirmOpen(false); analyzeEpisode(true); }} />}
    </div>
  );
}
export function AssetsSection({ project, assets, api, state, refresh, canEdit, draftStore, accountId, onProjectChange, onReferencePreferenceChange, onImageAttached }) {
  const {data:promptBinding,loading:bindingLoading,error:bindingError}=useProjectPromptBinding({api,project,assets,accountId,localSources:state.directorProjects});
  const [propComparison,setPropComparison]=useState('at-least');
  const [propThreshold,setPropThreshold]=useState('2');
  const propCounts=useMemo(()=>new Map(assets.filter(a=>a.category==='prop').map(a=>[a.id,assetPromptUsage(promptBinding,a).promptIds.length])),[assets,promptBinding]);
  const propCountKey=JSON.stringify([...propCounts]);
  const analysisJob=useCollabAnalysisJob(project,api,accountId,assets);
  const syncPanel=<>{analysisJob?.notice&&<p className="collab-notice">{analysisJob.notice}</p>}{analysisJob?.error&&<div className="collab-error">{analysisJob.error}</div>}<AnalysisSyncDetails job={analysisJob}/></>;
  const [category, setCategory] = useState('character');
  const [search, setSearch] = useState('');
  const imageRoutes=useProjectAssetImageRoutes(state,accountId,project.id);
  const {profiles:batchProfiles,id:batchProfileId,choose:setBatchProfileId,profile:batchProfile,selection:batchSelection}=useProjectAssetImageModel(api,state,imageRoutes);
  const [batchSelectedIds,setBatchSelectedIds]=useState([]);
  const previousBatchAssets=useRef({scope:'',assets:[]});
  const [batchBusy,setBatchBusy]=useState(false);
  const [recoveryReport,setRecoveryReport]=useState(null);
  const batchRunning=useRef(false);
  const [imageConcurrency,setImageConcurrency]=useState(2);
  const [imageProgress,setImageProgress]=useState(null);
  const [batchError,setBatchError]=useState('');
  const stopImages=useRef(false);
  const batchFormats=imageModelFormats(batchProfile);
  const [preferredBatchSize,setBatchSize]=useState(IMAGE_FORMATS[0].size);
  const batchSize=batchFormats.some(f=>f.size===preferredBatchSize)?preferredBatchSize:batchFormats[0].size;
  useEffect(()=>()=>{stopImages.current=true;},[]);

  const [showArchived,setShowArchived]=useState(false);
  const [onlyMissing,setOnlyMissing]=useState(false);
  const archivedAssets=assets.filter(a=>Array.isArray(a.sceneIds)&&!a.sceneIds.length&&!a.episodes?.length);
  const [outfits, setOutfits] = useState({});
  const locator = useAssetLocator(`${project.id}:${category}:${onlyMissing}`);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualBaseline,setManualBaseline]=useState(null);
  const [generatingAssetIds, setGeneratingAssetIds, generatingAssetIdsRef, activity, batches] = useAssetImageActivity(project.id,accountId);
  const referencePreference=useAssetReferencePreference({api,projectId:project.id,accountId,scope:JSON.stringify([project.id,accountId,category,showArchived]),refresh,canEdit:canEdit&&!showArchived,onSaved:onReferencePreferenceChange,generatingIds:generatingAssetIdsRef});
  const categoryAssets = assets.filter((a) => a.category === category&&(showArchived?archivedAssets.includes(a):!archivedAssets.includes(a)));
  const propFiltering=category==='prop'&&!showArchived&&propComparison!=='all';
  const propFilterReady=!bindingLoading&&!bindingError&&promptBinding&&!promptBinding.error;
  const eligibleAssets=propFiltering?categoryAssets.filter(a=>propFilterReady&&assetMatchesPromptCount(propCounts.get(a.id)||0,propComparison,Number(propThreshold))):categoryAssets;
  const pendingAssets=ungeneratedAssets(eligibleAssets);
  const displayAssets=visibleArtAssets(eligibleAssets,onlyMissing);
  const list = displayAssets.filter((asset) => [asset.name,displayAssetName(asset,assets)].some(name=>name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
  const recoveryPlan=planAssetImageRecovery(project.id,list,{accountId,isBusy:id=>generatingAssetIdsRef.current.has(id)});
  const recoveryScope=`当前${ASSET_CATEGORIES[category]}分类 · ${search.trim()?`搜索“${search.trim()}” · `:''}${list.length} 项未生成资产（包含全部匹配妆造）`;
  const characterGroups = category === 'character' ? groupCharacterAssets(displayAssets).filter((group) => group.variants.some((asset) => list.some((item) => item.id === asset.id))) : [];
  const locations = assetLocations(category === 'character' ? characterGroups.flatMap((group) => group.variants) : list, category, assets);
  useEffect(()=>{
    const scope=`${project.id}:${category}:${showArchived}:${category==='prop'?propComparison+':'+propThreshold:''}`;
    const previous=previousBatchAssets.current;
    setBatchSelectedIds(current=>previous.scope!==scope?ungeneratedAssets(eligibleAssets).map(asset=>asset.id):reconcileAssetSelection(current,previous.assets,eligibleAssets));
    previousBatchAssets.current={scope,assets:eligibleAssets};
  },[project.id,category,showArchived,assets,propCountKey,propComparison,propThreshold,bindingLoading,bindingError,Boolean(propFilterReady)]);
  const selectedIds=batchSelectedIds.filter(id=>displayAssets.some(asset=>asset.id===id&&!assetSkipsReferenceImage(asset)));
  const allPendingSelected=pendingAssets.length?pendingAssets.every(asset=>selectedIds.includes(asset.id)):selectedIds.length>0;
  const referencePreferenceTargets=selectedReferencePreferenceAssets(list,selectedIds,generatingAssetIds);
  const toggleAsset=id=>setBatchSelectedIds(current=>current.includes(id)?current.filter(value=>value!==id):[...current,id]);
  const toggleGroup=variants=>setBatchSelectedIds(current=>variants.every(asset=>current.includes(asset.id))?current.filter(id=>!variants.some(asset=>asset.id===id)):[...new Set([...current,...variants.map(asset=>asset.id)])]);

  const onGenerateImage=({asset,profile,prompt,size,references=[],recoveryOnly=false,startOriginal})=>
    activity.runSingle(asset.id,async guard=>{
      const image=await saveGeneratedAssetImage({api,project,asset,profile,prompt,size,references,recoveryOnly,guard,accountId,batchChannel:true,startOriginal,profiles:state.mediaProfiles});
      onImageAttached(project.id,accountId,asset.id,image);
      return image;
    });

  const baselineIds=pendingCharacterBaselines(assets).filter(id=>!generatingAssetIds.has(id));
  const imagePlan=(ids=selectedIds)=>planAssetCategoryBatch(assets,{category,selectedIds:ids,readReference:id=>readAssetReferenceChoice(project.id,id,accountId),readRecovery:id=>matchingAssetImageRecovery(readAssetImageRecovery(project.id,id,accountId),batchProfile)});
  const readyCount=selectedIds.filter(id=>!generatingAssetIds.has(id)).length;
  const generateBatch = async (baselineOnly=false) => {
    if(!batchProfile||!canEdit||showArchived||referencePreference.updating.current)return;
    const ids=baselineOnly?baselineIds:selectedIds;
    await inspectBatchImageReceipts(api,project.id,assets.filter(asset=>ids.includes(asset.id)),accountId,batchProfile);
    const jobs=imagePlan(ids);
    return startWorkspaceImageBatch({activity,jobs,api,project,assets,accountId,profile:batchProfile,size:batchSize,concurrency:imageConcurrency,draftStore,
      label:baselineOnly?'资产 · 默认参考妆造':`资产 · ${ASSET_CATEGORIES[category]}`,
      onAttached:(asset,image)=>{
        onImageAttached(project.id,accountId,asset.id,image);
        setBatchSelectedIds(current=>current.filter(id=>id!==asset.id));
      },
    });
  };
  const recoverBatch = async () => {
    if(!canEdit||!onlyMissing||showArchived||batchRunning.current||batchBusy)return;
    const plan=planAssetImageRecovery(project.id,list,{accountId,isBusy:id=>generatingAssetIdsRef.current.has(id)});
    if(!plan.targets.length)return;
    const scope=recoveryScope, snapshot=[...plan.targets,...plan.skipped];
    batchRunning.current=true;stopImages.current=false;setBatchBusy(true);setBatchError('');setRecoveryReport(null);setImageProgress({total:plan.targets.length,completed:0,failed:0});
    plan.targets.forEach(asset=>generatingAssetIdsRef.current.add(asset.id));
    setGeneratingAssetIds(current=>new Set([...current,...plan.targets.map(asset=>asset.id)]));
    try{
      const outcome=await runAssetImageRecoveryBatch(api,project.id,snapshot,{accountId,profile:batchProfile||{},profiles:state.mediaProfiles,concurrency:imageConcurrency||Infinity,isStopped:()=>stopImages.current,onProgress:setImageProgress,attach:(asset,result)=>{activity.guard();return api.collabAttachGeneratedAssetImage({projectId:project.id,assetId:asset.id,episode:asset.first_episode||0,filePath:result.filePath,accountId});}});
      setRecoveryReport({kind:'recovery',scope,success:outcome.results.filter(r=>r.status==='fulfilled').length,failures:outcome.results.filter(r=>r.status==='rejected').map(r=>({id:r.asset.id,name:r.asset.name,reason:readableCloudError(r.reason)})),skipped:outcome.skipped.length,busy:plan.busy.length,remaining:outcome.remaining});
      const completed=new Set(outcome.results.filter(r=>r.status==='fulfilled').map(r=>r.asset.id));
      setBatchSelectedIds(current=>current.filter(id=>!completed.has(id)));
      await refresh();
    }catch(error){setBatchError(readableCloudError(error));}
    finally{
      plan.targets.forEach(asset=>generatingAssetIdsRef.current.delete(asset.id));
      setGeneratingAssetIds(current=>{const next=new Set(current);plan.targets.forEach(asset=>next.delete(asset.id));return next;});
      batchRunning.current=false;setBatchBusy(false);
    }
  };
  const abandonBatch = async () => {
    if(!canEdit||!onlyMissing||showArchived||batchRunning.current||batchBusy)return;
    const plan=planAssetImageRecovery(project.id,list,{accountId,isBusy:id=>generatingAssetIdsRef.current.has(id)});
    if(!plan.targets.length)return;
    if(!(await confirmAction(`一键放弃 ${plan.targets.length} 项旧结果？\n范围：${recoveryScope}。\n仅解除这些资产的恢复状态，不删除已保存图片；上游任务不会因此取消。\n不会自动重新生成；之后手动点击生成会新建任务，并可能产生费用。`, {danger:true})))return;
    const result=abandonAssetImageRecoveries(project.id,list,{accountId,isBusy:id=>generatingAssetIdsRef.current.has(id)});
    setRecoveryReport({kind:'abandoned',scope:recoveryScope,success:result.cleared.length,failures:[],skipped:result.skipped.length,busy:result.busy.length,remaining:0});setImageProgress(null);
  };
  if (!assets.length) {
    return <div className="collab-empty"><Box size={30} />{syncPanel}<p>暂无资产卡片，请先在「清单核实」发布清单，或手动添加资产。</p><button className="secondary manual-add-button" onClick={() => setManualOpen(true)} disabled={!canEdit}><Plus size={14} /> 手动添加资产</button>{manualOpen && <ManualAssetDialog project={project} api={api} refresh={refresh} onClose={() => setManualOpen(false)} />}</div>;
  }

  return (
    <div ref={locator.root} className="collab-art art-workbench asset-library-workbench">
      {syncPanel}
      <div className="collab-art-head">
        <div className="collab-art-head-left asset-category-heading">
          <div className="asset-heading-primary">
            <b><Box size={16} /> 资产总览</b>
            <div className="collab-cat-tabs">
              {Object.entries(ASSET_CATEGORIES).map(([key, label]) => (
                <button key={key} aria-pressed={category === key} className={category === key ? 'active' : ''} onClick={() => { setCategory(key); setSearch(''); }}>{key === 'character' ? '角色' : label}</button>
              ))}
            </div>
          </div>
          <div className="asset-heading-secondary">
            <ProjectCompositionControl inline project={project} api={api} refresh={refresh} canEdit={canEdit} onProjectChange={onProjectChange}/>
            {!!archivedAssets.length&&<button className="secondary" onClick={()=>{setShowArchived(v=>!v);setOutfits({});}}>{showArchived?'返回已关联资产':`未关联历史资产（${archivedAssets.length}）`}</button>}
            <button className="secondary manual-add-button" onClick={() => { setManualName('');setManualBaseline(null); setManualOpen(true); }} disabled={!canEdit}><Plus size={14} /> 添加资产</button>
          </div>
        </div>
        <div className="asset-category-batch-controls" aria-label="当前分类批量生图">
          <div className="asset-batch-params">
            <ModelSelect profiles={batchProfiles} value={batchProfileId} onChange={setBatchProfileId} disabled={showArchived} label="资产批量生图模型" displayLabel="生图模型"/><LibTVSlotSelect selection={batchSelection} missingModel={!batchProfile}/>
            <label className="asset-batch-ratio">画幅<select aria-label="资产批量生成画幅" value={batchSize} disabled={showArchived} onChange={e=>setBatchSize(e.target.value)}>{batchFormats.map(format=><option key={format.value} value={format.size}>{format.label}</option>)}</select></label>
            <label className="asset-batch-concurrency">并发<select aria-label="资产图片并发数量" value={imageConcurrency} disabled={showArchived} onChange={e=>setImageConcurrency(Number(e.target.value))}>{imageConcurrencyOptions}</select></label>
          </div>
          <div className="asset-batch-actions">
            <button className="secondary" disabled={batchBusy||referencePreference.busy||showArchived||(!pendingAssets.length&&!selectedIds.length)} onClick={()=>setBatchSelectedIds(allPendingSelected?[]:pendingAssets.map(asset=>asset.id))}>{allPendingSelected?'取消全选':'全选未生成'}</button>
            {category==='character'&&<button className="secondary" disabled={!canEdit||batchBusy||referencePreference.busy||showArchived||!batchProfile||!baselineIds.length} onClick={()=>generateBatch(true)}>只生成默认参考妆造（{baselineIds.length}）</button>}
            <button className="primary asset-batch-primary" disabled={!canEdit||referencePreference.busy||showArchived||!batchProfile||!readyCount} onClick={()=>generateBatch()}><Sparkles size={14}/>{`一键生成${ASSET_CATEGORIES[category]}（${readyCount}）`}</button>
          </div>
        </div>
      </div>
      <div className="asset-aux-toolbar">
      <div className="asset-category-batch-status">
        {showArchived ? (
          <span>历史资产仅供查看，返回已关联资产后可批量生成。</span>
        ) : (
          <>
            <span className="asset-selection-pill">已选 <b>{selectedIds.length}</b> / {displayAssets.length} 项</span>
            <HoverInfo className="asset-batch-info-trigger" label="生成规则" content={`${onlyMissing?'仅生成当前分类未出图的资产与妆造':category==='prop'?'默认选择符合条件的未生成道具':'默认选择未生成资产；人物包含全部妆造'}，搜索不改变生成范围。按所选接口生成；手动勾选已有图片的资产会新增图片，原图保留。`}><Info size={13} aria-hidden="true"/><span>生成规则</span></HoverInfo>
          </>
        )}
        {imageProgress&&<span className="asset-progress-pill" role="status">已处理 {imageProgress.completed}/{imageProgress.total}{imageProgress.failed ? ` · 未完成 ${imageProgress.failed}` : ''}</span>}
        {batchBusy&&<button className="secondary asset-batch-stop" onClick={()=>{stopImages.current=true;}}>停止后续恢复</button>}
      </div>
      {category==='prop'&&!showArchived&&<div className="prop-prompt-filter" role="group" aria-label="按道具关联提示词数量筛选">
        <label>关联提示词<select aria-label="道具关联数量条件" value={propComparison} onChange={e=>setPropComparison(e.target.value)}><option value="all">全部</option><option value="at-least">至少</option><option value="at-most">至多</option></select></label>
        {propComparison!=='all'&&<label><span className="art-review-sr-only">提示词条数</span><input type="number" aria-label="道具关联提示词条数" min="1" step="1" value={propThreshold} onChange={e=>setPropThreshold(e.target.value)}/><span>条</span></label>}
        <span role="status">{bindingLoading?'正在读取关联…':bindingError||promptBinding?.error?'关联读取失败，请刷新项目重试':propFiltering&&!Number.isSafeInteger(Number(propThreshold))||propFiltering&&Number(propThreshold)<1?'请输入正整数':`符合 ${eligibleAssets.length}/${categoryAssets.length} 项 · 未生成 ${pendingAssets.length} 项`}</span>
      </div>}
      <AssetReferencePreferenceActions preference={referencePreference} category={category} selected={referencePreferenceTargets} assets={categoryAssets} batchBusy={batchBusy} generatingIds={generatingAssetIds}/>
      </div>
      <AssetImageBatchProgress activity={activity} batches={batches} canEdit={canEdit} api={api} restart={asset=>onGenerateImage({asset,profile:{},recoveryOnly:true,startOriginal:true})} recheck={(asset,taskId)=>{
    if(readAssetImageRecovery(project.id,asset.id,accountId)?.taskId!==taskId)return;
    return onGenerateImage({asset,profile:{},recoveryOnly:true});
  }}/>
      {batchError&&<div className="collab-error" role="alert">{batchError}</div>}
      <div className="art-workbench-subhead"><span>全剧{ASSET_CATEGORIES[category]} · {onlyMissing||propFiltering?`${displayAssets.length}/${categoryAssets.length}`:categoryAssets.length} 项<span className="art-workbench-caption">{category === 'character' ? '按人物定位，框内切换妆造' : '提示词与生成结果一一对应'}</span></span><div className="asset-view-filters"><button type="button" className={`secondary asset-missing-filter ${onlyMissing?'active':''}`} aria-pressed={onlyMissing} onClick={()=>setOnlyMissing(value=>!value)}>只看未生成（{pendingAssets.length}）</button><input type="search" aria-label="搜索全剧资产" placeholder="搜索角色、妆造或资产" value={search} onChange={(event) => setSearch(event.target.value)} /></div></div>
      {onlyMissing&&!showArchived&&<section className="asset-recovery-batch" aria-label="未生成图片批量恢复">
        <div className="asset-recovery-batch-heading"><div><strong>原图批量恢复</strong><small>{recoveryScope} · {recoveryPlan.targets.length} 项可恢复{recoveryPlan.busy.length?` · ${recoveryPlan.busy.length} 项处理中`:''}</small></div><div className="asset-recovery-batch-actions"><button className="secondary" disabled={!canEdit||batchBusy||!recoveryPlan.targets.length} onClick={recoverBatch}><RefreshCw size={14}/>一键重试原图（{recoveryPlan.targets.length}）</button><button className="secondary asset-recovery-abandon-all" disabled={!canEdit||batchBusy||!recoveryPlan.targets.length} onClick={abandonBatch}><Trash2 size={14}/>一键放弃旧结果（{recoveryPlan.targets.length}）</button></div></div>
        <p>只恢复已有结果，不重新生图；没有旧结果的项目会跳过。批量操作按当前分类与搜索范围执行，与勾选数量无关。</p>
        {recoveryReport&&<div className="asset-recovery-report" role="status"><strong>{recoveryReport.kind==='abandoned'?`已放弃 ${recoveryReport.success} 项旧结果；可手动生成新图（可能产生费用）。`:`恢复${recoveryReport.remaining?'已停止':'完成'}：成功 ${recoveryReport.success} 项 · 未恢复 ${recoveryReport.failures.length} 项`}</strong><small>操作范围：{recoveryReport.scope} · 无旧结果 {recoveryReport.skipped} 项{recoveryReport.busy?` · 处理中跳过 ${recoveryReport.busy} 项`:''}{recoveryReport.remaining?` · 未开始 ${recoveryReport.remaining} 项`:''}</small>{!!recoveryReport.failures.length&&<details open><summary>查看未恢复名单（{recoveryReport.failures.length}）</summary><ul>{recoveryReport.failures.map(item=><li key={item.id}><b>{item.name}</b><span>{item.reason}</span></li>)}</ul></details>}</div>}
      </section>}
      <div className="asset-library-layout"><AssetQuickNav entries={locations} locator={locator} rail /><div className="collab-art-body art-workbench-rows">
        {category === 'character' ? characterGroups.map((group, groupIndex) => {
          const selected = group.variants.find((item) => item.id === outfits[group.base]) || group.variants[0];
          const selectableVariants=group.variants.filter(asset=>!assetSkipsReferenceImage(asset));
          const selectedVariantCount=selectableVariants.filter(asset=>selectedIds.includes(asset.id)).length;
          const allVariantsSelected=selectableVariants.length>0&&selectedVariantCount===selectableVariants.length;
          return <section ref={locator.register(group.variants[0].id)} tabIndex={-1} className="character-asset-workspace art-character-group" key={group.base} aria-label={`${group.base} 角色主档案`}>
            <header className="art-character-header"><div><label className="asset-character-select"><input type="checkbox" aria-label={`选择 ${group.base} 全部妆造`} checked={allVariantsSelected} ref={node=>{if(node)node.indeterminate=selectedVariantCount>0&&!allVariantsSelected;}} disabled={!canEdit||batchBusy||referencePreference.busy||showArchived||!selectableVariants.length} onChange={()=>toggleGroup(selectableVariants)}/>已选 {selectedVariantCount}/{group.variants.length}</label><span className="art-group-label">角色主档案</span><h3>{group.base}</h3><span>{group.variants.length} 套妆造 · {group.variants.reduce((count, item) => count + (item.images?.length || (item.image_url ? 1 : 0)), 0)} 张图片</span></div><button className="ghost" onClick={() => { setManualName(`${group.base}-`);setManualBaseline(characterBaselineAsset(group.main,assets)||group.main); setManualOpen(true); }} disabled={!canEdit}><Plus size={13} /> 添加妆造</button></header>
            <article className={`art-workbench-row ${selectedIds.includes(selected.id)?'is-selected':''}`} aria-label={selected.name}>
              <AssetIdentity asset={selected} assets={assets} promptBinding={promptBinding} index={groupIndex} checked={selectedIds.includes(selected.id)} onToggle={!canEdit||batchBusy||referencePreference.busy||showArchived||assetSkipsReferenceImage(selected)?undefined:()=>toggleAsset(selected.id)} generating={generatingAssetIds.has(selected.id)} referencePreference={referencePreference.change} referencePreferenceDisabled={batchBusy||referencePreference.busy}>
                <nav className="character-outfit-picker" aria-label={`${group.base} 服装选择`}>{group.variants.map((variant, index) => <button type="button" key={variant.id} aria-pressed={selected.id === variant.id} onClick={() => setOutfits((current) => ({ ...current, [group.base]: variant.id }))}><span>{String(index + 1).padStart(2, '0')}</span><b>{variant.variant || '基础形象'}{assetSkipsReferenceImage(variant)?' · 无需参考图':selectedIds.includes(variant.id)?' · 已选':''}</b>{generatingAssetIds.has(variant.id) && <Loader2 size={12} className="spin" />}</button>)}</nav>
              </AssetIdentity>
              <AssetDetail key={selected.id} project={project} asset={selected} assets={assets} api={api} state={state} refresh={refresh} canEdit={canEdit&&!referencePreference.busy} generating={generatingAssetIds.has(selected.id)} onGenerateImage={onGenerateImage} draftStore={draftStore} accountId={accountId} imageRoutes={imageRoutes} />
            </article>
          </section>;
        }) : list.map((selected, index) => <article ref={locator.register(selected.id)} tabIndex={-1} key={selected.id} className={`art-workbench-row ${selectedIds.includes(selected.id)?'is-selected':''}`} aria-label={selected.name}>
          <AssetIdentity asset={selected} assets={assets} promptBinding={promptBinding} index={index} checked={selectedIds.includes(selected.id)} onToggle={!canEdit||batchBusy||referencePreference.busy||showArchived||assetSkipsReferenceImage(selected)?undefined:()=>toggleAsset(selected.id)} generating={generatingAssetIds.has(selected.id)} referencePreference={referencePreference.change} referencePreferenceDisabled={batchBusy||referencePreference.busy} />
          <AssetDetail key={selected.id} project={project} asset={selected} assets={assets} api={api} state={state} refresh={refresh} canEdit={canEdit&&!referencePreference.busy} generating={generatingAssetIds.has(selected.id)} onGenerateImage={onGenerateImage} draftStore={draftStore} accountId={accountId} imageRoutes={imageRoutes} />
        </article>)}
        {!list.length && <div className="collab-empty small">{search ? '没有找到匹配的资产' : propFiltering&&!eligibleAssets.length?(bindingLoading?'正在读取道具关联…':'没有符合关联数量条件的道具'):onlyMissing?'当前分类暂无待生成资产':`暂无${ASSET_CATEGORIES[category]}资产`}</div>}
      </div>
      </div>
      {manualOpen && <ManualAssetDialog project={project} api={api} refresh={refresh} initialName={manualName} initialCategory={category} baseline={manualBaseline} onClose={() => setManualOpen(false)} />}
    </div>
  );
}

/* ================================================================
 * 分镜：按集 → 场景切换 + 提示词(读导演工作台) + 本集美术 + 上传素材 + 视频生成
 * ================================================================ */
function DirectorProjectPicker({ projects, onClose, onSelect }) {
  const [selectedId, setSelectedId] = useState('');
  const selected = projects.find((project) => (project.analysis_output || project.id) === selectedId);
  return <div className="veil"><div className="modal director-project-picker"><header><div><span className="eyebrow">只读关联</span><h2>重新关联导演项目</h2></div><button className="ghost" onClick={onClose}><X size={16}/></button></header><p>选择正确的导演工作台项目。这里只读取剧本和提示词，不会创建、复制或修改导演项目。</p><div className="director-project-picker-grid">{projects.map((project) => { const id = project.analysis_output || project.id; const episodeCount = (project.episodes || []).filter((episode) => episode.kind !== 'setting').length; const promptCount = (project.episodes || []).reduce((sum, episode) => sum + (episode.prompts?.length || 0), 0); return <button key={id} className={selectedId === id ? 'active' : ''} onClick={() => setSelectedId(id)}><b>{project.name}</b><small>{episodeCount} 集 · {promptCount} 条提示词</small><span>{project.analysis_output ? '云端导演项目' : '本机导演项目'}</span></button>;})}{!projects.length && <div className="collab-empty small"><p>当前没有可读取的导演项目。请先在导演工作台导入剧本。</p></div>}</div><div className="modal-actions"><button className="ghost" onClick={onClose}>取消</button><button className="primary" disabled={!selected} onClick={() => onSelect(selected)}>选择并同步</button></div></div></div>;
}

function StoryboardSection(props) { return <StoryboardWorkbench {...props}/>; }

/* ================================================================
 * 邀请协作：协作者管理 + 任务分配
 * ================================================================ */
export function InviteSection({ project, directorCloudProjectId, api, refresh }) {
  const [tab, setTab] = useState('members');
  const [members, setMembers] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [assignEp, setAssignEp] = useState('');
  const [assignTo, setAssignTo] = useState('');
  const [removeTarget, setRemoveTarget] = useState(null);
  const episodes = Array.isArray(project.episodes) ? project.episodes : [];

  const poll = useWorkspacePolling(async current => {
    try {
      const [m,t]=await Promise.all([api.collabListMembers({projectId:project.id}),api.collabListTasks({projectId:project.id})]);
      if(current()){setMembers(m||[]);setTasks(t||[]);setLoadError('');}
    } catch(e) {if(current())setLoadError('成员读取失败：'+readableCloudError(e));}
  },{scope:project.id,delay:10000});
  const load=()=>poll({afterCurrent:true});

  const invite = async () => {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const directorSource = directorCloudProjectId ? {id:project.director_project_id, cloudProjectId:directorCloudProjectId} : undefined;
      const added = await api.collabAddMember({ projectId: project.id, username, directorSource });
      if (added?.id) setMembers((current) => [...current.filter((member) => member.id !== added.id && member.user_id !== added.user_id), added]);
      setUsername(''); await load(); await refresh();
      setNotice(`已邀请 ${username}。${added?.unavailableCount?`有 ${added.unavailableCount} 项素材不可用，请在分镜、音色或资产中补选。`:'对方可在「项目协作」中查看。'}`);
    } catch (e) { setError(readableCloudError(e)); await refresh({afterCurrent:true}); }
    finally { setBusy(false); }
  };

  const recover = async () => {
    if (busy) return;
    setBusy(true);setError('');setNotice('');
    try {
      const result=await refresh({recoverShare:true,afterCurrent:true});
      if(!result)return;
      setNotice(result.storageMode==='cloud'?'已核实上一条邀请成功。':'已解除上一条邀请，可继续编辑或改邀。');
      await load();
    } catch(e){setError(readableCloudError(e));}
    finally{setBusy(false);}
  };

  const assign = async () => {
    if (busy || assignEp === '' || !assignTo) return;
    const member = members.find((m) => m.id === assignTo);
    setBusy(true); setError('');
    try {
      const epNum = Number(assignEp) + 1;
      await api.collabAssignTask({ projectId: project.id, episode: epNum, title: episodes[assignEp]?.title || `第 ${epNum} 集`, memberUserId: member.user_id, memberName: member.display_name || member.username });
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="collab-invite">
      <div className="collab-cat-tabs top">
        <button className={tab === 'members' ? 'active' : ''} onClick={() => setTab('members')}>协作者</button>
        <button className={tab === 'tasks' ? 'active' : ''} onClick={() => setTab('tasks')}>任务</button>
      </div>
      {(error || loadError) && <div className="collab-error" role="alert">{error || loadError}</div>}
      {notice && <div className="collab-notice">{notice}</div>}
      {tab === 'members' && (
        <>
          {project.localSharePending&&<div className="collab-invite-maker" role="status"><span>上一条邀请结果待确认</span><button className="secondary" onClick={recover} disabled={busy}>{busy?'正在核验…':'核验并解除未完成邀请'}</button></div>}
          {project.storageMode==='local'&&<p className="collab-invite-local-notice">邀请时会共享项目和可用素材，缺失素材可稍后补选。</p>}<div className="collab-invite-maker">
            <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="输入对方注册的账号名（唯一）" />
            <button className="primary" onClick={invite} disabled={busy || !username.trim()}><UserPlus size={15} /> {busy?'正在同步并邀请…':'邀请进入项目'}</button>
          </div>
          <div className="admin-table collab-members-table">
            <div className="admin-row head"><span>成员</span><span>账号</span><span>身份</span><span>加入时间</span><span>操作</span></div>
            {members.map((m) => (
              <div className="admin-row" key={m.id}>
                <span>{m.display_name || m.username}</span>
                <span className="mono">{m.username}</span>
                <span>
                  {m.user_id === project.owner_id ? '制片（负责人）' : '协作者'}
                </span>
                <span>{fmtTime(m.created_at)}</span>
                <span className="row-actions">{m.user_id !== project.owner_id && <button className="danger" title="移出项目" onClick={() => setRemoveTarget(m)}><Trash2 size={14} /></button>}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {tab === 'tasks' && (
        <>
          <div className="collab-invite-maker">
            <select value={assignEp} onChange={(e) => setAssignEp(e.target.value)}>
              <option value="">选择集数</option>
              {episodes.map((ep, i) => <option key={i} value={i}>{ep.title || `第 ${i + 1} 集`}</option>)}
            </select>
            <select value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
              <option value="">分配给…</option>
              {members.filter((m) => m.user_id !== project.owner_id).map((m) => <option key={m.id} value={m.id}>{m.display_name || m.username}（{COLLAB_ROLES[m.role]}）</option>)}
            </select>
            <button className="primary" onClick={assign} disabled={busy || assignEp === '' || !assignTo}><Check size={15} /> 分配任务</button>
          </div>
          <div className="admin-table collab-tasks-table">
            <div className="admin-row head"><span>任务</span><span>分配给</span><span>分配时间</span><span>完成状态</span><span>完成时间</span></div>
            {tasks.map((task) => (
              <div className="admin-row" key={task.id}>
                <span>【{task.episode}】{task.title}</span>
                <span>{task.assignee_name}</span>
                <span>{fmtTime(task.assigned_at)}</span>
                <span>
                  <button className={`collab-task-status ${task.status === '已完成' ? 'done' : ''}`}
                    onClick={() => api.collabUpdateTask({ projectId: project.id, taskId: task.id, updates: { status: task.status === '已完成' ? '进行中' : '已完成' } }).then(load).catch((err) => setError(err.message))}>
                    {task.status}
                  </button>
                </span>
                <span>{task.done_at ? fmtTime(task.done_at) : '—'}</span>
              </div>
            ))}
            {!tasks.length && <div className="admin-empty">还没有分配任务。选择集数与协作者，点「分配任务」。</div>}
          </div>
        </>
      )}
      {removeTarget && (
        <DeleteConfirm open title="移出协作成员" name={removeTarget.display_name || removeTarget.username}
          detail="移出后对方将立即看不到这个项目，已生成的内容会保留。"
          onCancel={() => setRemoveTarget(null)}
          onConfirm={() => { api.collabRemoveMember({ projectId: project.id, memberId: removeTarget.id }).then(load).catch((err) => setError(err.message)); setRemoveTarget(null); }} />
      )}
    </div>
  );
}

/* ================================================================
 * 数据：制片专属，按成员统计操作
 * ================================================================ */
function StatsSection({ project, api }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  useWorkspacePolling(async current=>{
    try {const bundle=await api.collabGetStats({projectId:project.id});if(current()){setStats(bundle);setError('');}}
    catch(e){if(current())setError(e.message);}
  },{scope:project.id,delay:15000});

  if (error) return <div className="collab-error">{error}</div>;
  if (!stats) return <div className="collab-empty"><Loader2 size={22} className="spin" /><p>正在读取云端数据…</p></div>;
  const rows = summarizeActivity(stats.activity, stats.members);

  return (
    <div className="collab-stats">
      <div className="admin-table collab-stats-table">
        <div className="admin-row head"><span>成员</span><span>身份</span><span>生成图片</span><span>生成视频</span><span>发送消息</span><span>其他操作</span><span>最近活跃</span></div>
        {rows.map((row) => (
          <div className="admin-row" key={row.userId}>
            <span>{row.username}</span>
            <span>{COLLAB_ROLES[row.role] || row.role || '—'}</span>
            <span>{row.images}</span>
            <span>{row.videos}</span>
            <span>{row.messages}</span>
            <span>{row.edits}</span>
            <span>{row.lastActive ? fmtTime(row.lastActive) : '—'}</span>
          </div>
        ))}
      </div>
      <div className="collab-panel-title" style={{ marginTop: 18 }}><BarChart3 size={15} /> 最近操作记录</div>
      <div className="collab-activity-list">
        {stats.activity.slice(0, 60).map((row) => (
          <div key={row.id} className="collab-activity-item">
            <b>{row.username}</b>
            <span>{{ 'generate-image': '生成了图片', 'generate-video': '生成了视频', 'upload-media': '上传了素材', 'message': '发送了消息', 'analyze-script': '运行了剧本分析', 'assign-task': '分配了任务', 'add-member': '邀请了成员', 'create-project': '开启了项目' }[row.action] || '更新了内容'}{row.detail ? ` · ${row.detail}` : ''}</span>
            <small>{fmtTime(row.created_at)}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ================================================================
 * 项目群：实时消息 + 图片
 * ================================================================ */
function GroupSection({ project, api, account }) {
  const workspaceActive=useWorkspaceActive();
  const [messages, setMessages] = useState([]);
  const [members, setMembers] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const listRef = useRef(null);
  const followLatest=useRef(true),sending=useRef(false);
  const load=useWorkspacePolling(async current=>{
    const rows=await api.collabListMessages({projectId:project.id});
    if(current()&&Array.isArray(rows))setMessages([...new Map(rows.map(row=>[String(row.id),row])).values()]);
  },{scope:project.id,delay:4000});
  useWorkspacePolling(async current=>{
    const rows=await api.collabListMembers({projectId:project.id});
    if(current())setMembers(rows||[]);
  },{scope:project.id,repeat:false});
  useLayoutEffect(()=>{
    const list=listRef.current;
    if(workspaceActive&&followLatest.current&&list)list.scrollTop=list.scrollHeight;
  },[messages,workspaceActive]);

  const send = async () => {
    if (sending.current || !draft.trim()) return;
    sending.current=true;
    setBusy(true); setError('');
    try { await api.collabSendMessage({ projectId: project.id, content: draft }); setDraft(current=>current===draft?'':current); await load({afterCurrent:true}).catch(()=>{}); }
    catch (e) { setError(e.message); }
    finally { sending.current=false;setBusy(false); }
  };

  const sendImage = async () => {
    if (sending.current) return;
    sending.current=true;
    setBusy(true); setError('');
    try { const r = await api.collabSendImage({ projectId: project.id }); if (r) await load({afterCurrent:true}).catch(()=>{}); }
    catch (e) { setError(e.message); }
    finally { sending.current=false;setBusy(false); }
  };

  return (
    <div className="collab-group">
      <aside className="collab-group-members">
        <div className="collab-panel-title"><Users size={15} /> 群成员（{members.length}）</div>
        {members.map((m) => (
          <div key={m.id} className="collab-member-chip">
            <b>{m.display_name || m.username}</b>
            <small>{COLLAB_ROLES[m.role]}</small>
          </div>
        ))}
      </aside>
      <section className="collab-group-chat">
        <div className="collab-panel-title"><MessagesSquare size={15} /> 项目群聊 · 实时同步</div>
        <div className="collab-chat-list" ref={listRef} onScroll={event=>{const list=event.currentTarget;followLatest.current=list.scrollHeight-list.scrollTop-list.clientHeight<48;}}>
          {messages.map((msg) => (
            <div key={msg.id} className={`collab-chat-item ${msg.user_id === account?.id ? 'mine' : ''}`}>
              <div className="collab-chat-meta"><b>{msg.username}</b><small>{fmtTime(msg.created_at)}</small></div>
              {msg.content && <div className="collab-chat-bubble">{msg.content}</div>}
              {msg.image_url && <img loading="lazy" decoding="async" className="collab-chat-image" src={msg.image_url} alt="图片消息" onLoad={()=>{const list=listRef.current;if(followLatest.current&&list)list.scrollTop=list.scrollHeight;}} />}
            </div>
          ))}
          {!messages.length && <div className="collab-empty small"><p>群里还没有消息，说点什么吧。</p></div>}
        </div>
        {error && <div className="collab-error">{error}</div>}
        <div className="collab-chat-compose">
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode!==229) { e.preventDefault(); send(); } }}
            placeholder="请输入消息，回车发送（Shift+回车换行）" />
          <button className="secondary" onClick={sendImage} disabled={busy}><ImageIcon size={15} /> 发送图片</button>
          <button className="primary" onClick={send} disabled={busy || !draft.trim()}><Send size={15} /> 发送</button>
        </div>
      </section>
    </div>
  );
}

/* ================================================================
 * 开启项目对话框：制片从导演工作台项目中选择
 * ================================================================ */


function StartProjectDialog({ directorProjects, onClose, onCreate, busy, error }) {
  const [selectedId, setSelectedId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredProjects = directorProjects.filter((p) =>
    p.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="veil">
      <div className="modal collab-start-modal">
        <h2>开启协作项目</h2>
        <p>从导演工作台选择一部剧本项目，剧本、分集与已生成的提示词会同步到云端，与团队一起制作。</p>
        {directorProjects.length > 0 && (
          <input
            type="text"
            className="collab-start-search"
            placeholder="搜索项目名称..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        )}
        <div className="collab-start-list">
          {filteredProjects.map((p) => (
            <button key={p.id} className={selectedId === p.id ? 'active' : ''} onClick={() => setSelectedId(p.id)}>
              <b>{p.name}</b>
              <small>{p.episodes?.length || 0} 集 · {(p.episodes || []).reduce((n, ep) => n + (ep.prompts?.length || 0), 0)} 条提示词</small>
            </button>
          ))}
          {!directorProjects.length && <div className="collab-empty small"><p>导演工作台还没有项目，请先在导演工作台上传或导入剧本。</p></div>}
          {directorProjects.length > 0 && filteredProjects.length === 0 && (
            <div className="collab-empty small"><p>没有找到匹配的项目</p></div>
          )}
        </div>
        {error && <div className="collab-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="ghost" onClick={onClose}>取消</button>
          <button className="primary" disabled={!selectedId || busy} onClick={() => onCreate(selectedId)}>
            {busy ? '正在开启…' : '开启项目协作'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ================================================================
 * CollabWorkspace 主组件
 * ================================================================ */
const promptVersionSections=new Set(['art-review','storyboard','video-pool','editing']);
const emptyPromptProject={id:'',episodes:[]};
const noPromptAssets=[];
export function CollabWorkspace({ state, api, account, dataDirectory }) {
  const projectMemory=`xz-collab-last-project:${account?.id||'local'}`,sectionMemory=`xz-collab-last-section:${account?.id||'local'}`;
  const accountScope=useRef(account?.id||'local');accountScope.current=account?.id||'local';
  const draftStore = useMemo(() => {const id=account?.id||'local';return createAssetDraftStore(localStorage,id,{isCurrent:()=>accountScope.current===id});}, [account?.id]);
  const assetOrders=useMemo(()=>new Map(),[account?.id]);
  const prepareAssets=(p,rows)=>{const next=normalizeArtAssets(retainAssetOrder(assetOrders.get(p.id)||[],projectPublishedReviewAssets(p,rows)));assetOrders.set(p.id,next);return next;};
  // 缓存优先：先展示上次的云端数据，网络请求返回后再刷新（解决“2G 般的显现慢”）
  const cloudCache=useMemo(()=>createCloudCache(localStorage,account?.id,Date.now,dataDirectory),[account?.id,dataDirectory]);
  const readCache=cloudCache.read,writeCache=cloudCache.write;
  const [projects, setProjects] = useState(() => readCache('projects') || []);
  const [loading, setLoading] = useState(true);
  const [isProducer, setIsProducer] = useState(false);
  const [project, setProject] = useState(null);
  const currentProjectIdRef = useRef(null);
  currentProjectIdRef.current = project?.id || null;
  const [assets, setAssets] = useState([]);
  const [section, setSection] = useState('group');
  const selectSection=next=>{
    try{if(next)localStorage.setItem(sectionMemory,next);}catch{}
    setSection(next);
  };
  const versionArea=Boolean(project&&promptVersionSections.has(section));
  const {data:versionBinding,loading:versionBindingLoading}=useProjectPromptBinding({api,project:project||emptyPromptProject,assets:versionArea?assets:noPromptAssets,accountId:account?.id,localSources:state.directorProjects,enabled:versionArea});
  const versionScope={accountId:account?.id,projectId:project?.id,section:'prompt-version'};
  const [versionChoice,setVersionChoice]=useState(null);
  const chosenVersion=versionChoice&&versionChoice.projectId===project?.id&&versionChoice?.accountId===account?.id?versionChoice.id:
    versionArea?(readCollabNavigation(versionScope).promptVersionId||readCollabNavigation({...versionScope,section:'art-review'}).promptVersionId):'';
  const fallbackVersionSnapshot=useMemo(()=>versionArea&&!versionBinding?.currentSnapshot?bindingSnapshot(project,{},[],versionBinding?.saved?.snapshot):null,[versionArea,project,versionBinding?.currentSnapshot,versionBinding?.saved?.snapshot]);
  const versionOptions=useMemo(()=>{
    const snapshot=versionBinding?.currentSnapshot||fallbackVersionSnapshot;
    return snapshot?bindingVersionOptions(snapshot,versionBinding?.saved):[];
  },[versionBinding?.currentSnapshot,versionBinding?.saved,fallbackVersionSnapshot]);
  const version=versionOptions.find(row=>row.id===chosenVersion)||versionOptions[0];
  const workspaceVersionId=version?.workspaceVersionId;
  const storyboardProject=useMemo(()=>project&&versionArea?storyboardWorkspaceProject(project,workspaceVersionId):project,[project,versionArea,workspaceVersionId]);
  const choosePromptVersion=id=>{
    getPromptDistributionService({api,projectId:project.id,accountId:account?.id}).invalidateVersionSelection();
    rememberCollabNavigation(versionScope,{promptVersionId:id});
    setVersionChoice({...versionScope,id});
    setStoryboardTarget(null);
  };
  const stageRef = useRef(null);
  const [storyboardTarget, setStoryboardTarget] = useState(null);
  const clearStoryboardTarget = useCallback(target => {
    setStoryboardTarget(current => current === target ? null : current);
  }, []);
  const currentSectionRef = useRef(section);
  currentSectionRef.current = section;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [listError, setListError] = useState('');
  const [openingProject, setOpeningProject] = useState(null);
  const openingProjectRef = useRef(null);
  const [openError, setOpenError] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const restoredRef = useRef(false);
  const refreshRequestRef = useRef(0);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const refreshInFlight=useRef(null);
  const applyProject=useCallback(saved=>{if(!saved?.id)return;refreshRequestRef.current+=1;setProject(current=>{if(current?.id!==saved.id)return current;const next=mergeStoryboardSaveReceipt(current,saved);writeCache(`project-${saved.id}`,next);return next;});},[]);
  const applyReferencePreference=useCallback((projectId,accountId,updatedIds,noReferenceImage)=>{
    if(!updatedIds.length||accountScope.current!==(accountId||'local')||currentProjectIdRef.current!==projectId)return;
    refreshRequestRef.current+=1;
    const updated=new Set(updatedIds);
    setAssets(current=>{
      const normalizedAssets=normalizeArtAssets(current.map(asset=>updated.has(asset.id)?{...asset,noReferenceImage}:asset));
      writeCache(`assets-${projectId}`,normalizedAssets);
      return normalizedAssets;
    });
  },[writeCache]);
  const applyAssetImage=useCallback((projectId,accountId,assetId,image)=>{
    if(accountScope.current!==(accountId||'local'))return;
    const key=`assets-${projectId}`;
    const merge=rows=>rows.map(asset=>asset.id===assetId?attachImageToAsset(asset,image):asset);
    const cached=readCache(key);
    if(cached)writeCache(key,merge(cached));
    if(currentProjectIdRef.current!==projectId)return;
    refreshRequestRef.current++;
    setAssets(current=>currentProjectIdRef.current===projectId?normalizeArtAssets(merge(current)):current);
  },[readCache,writeCache]);
  const [refreshNotice, setRefreshNotice] = useState('');

  const listRequest=useRef(null);
  const loadProjects=useCallback((options={})=>{
    const {current=()=>true,afterCurrent=false,...query}=options;
    if(!current())return Promise.resolve();
    if(listRequest.current){
      if(!afterCurrent&&!query.refreshCloud)return listRequest.current;
      return listRequest.current.then(()=>loadProjects(options));
    }
    const request=(async()=>{
      try {
        const rows=await api.collabListProjects(query)||[];
        if(current()){setProjects(rows);writeCache('projects',rows);setListError('');}
      } catch(e) {if(current())setListError(readableCloudError(e));}
      finally {if(current())setLoading(false);}
    })();
    listRequest.current=request;
    return request.finally(()=>{if(listRequest.current===request)listRequest.current=null;});
  },[api,writeCache]);
  useEffect(()=>{
    const refresh=event=>void loadProjects({afterCurrent:true,refreshCloud:event.detail?.cloud===true});
    window.addEventListener('xingzhou-collab-projects-changed',refresh);
    return()=>window.removeEventListener('xingzhou-collab-projects-changed',refresh);
  },[loadProjects]);
  useWorkspacePolling(async current=>{
    try{const value=await api.collabIsProducer?.();if(current())setIsProducer(Boolean(value));}
    catch{if(current())setIsProducer(false);}
  },{scope:account?.id,repeat:false});

  // 记忆功能：切走再回来直接恢复上次操作的项目（缓存先显 + 后台刷新）
  useWorkspacePolling(current=>{
    if (restoredRef.current) return;
    restoredRef.current = true;
    const requestId = ++refreshRequestRef.current;
    const lastId = localStorage.getItem(projectMemory) || '';
    if (!lastId) return;
    const cachedProject = readCache(`project-${lastId}`);
    const cachedAssets = readCache(`assets-${lastId}`);
    let lastSection = localStorage.getItem(sectionMemory);
    const legacyReviewTab=`xz-review-tab:${account?.id}:${lastId}`;
    if(lastSection==='art-review'&&localStorage.getItem(legacyReviewTab)==='voices'){
      lastSection='voices';
      localStorage.removeItem(legacyReviewTab);
    }
    const restoreSection=p=>{
      const allowed=sectionsForRole(collaborationRole(p,account?.id));
      setSection(allowed.includes(lastSection)?lastSection:allowed[0]);
    };
    if (cachedProject) {
      setProject(cachedProject); setAssets(prepareAssets(cachedProject,cachedAssets || []));
      restoreSection(cachedProject);
    }
    // 后台校验项目仍可访问并拉取最新数据
    return Promise.all([
      api.collabGetProject({ projectId: lastId }),
      api.collabListAssets({ projectId: lastId }),
    ]).then(([p, a]) => {
      if (!current() || requestId !== refreshRequestRef.current) return;
      if(!p)throw Error('项目不存在或无权访问');
      const normalizedAssets=prepareAssets(p,a || []);
      setProject(p); setAssets(normalizedAssets);
      writeCache(`project-${lastId}`, p); writeCache(`assets-${lastId}`, normalizedAssets);
      if (!cachedProject) restoreSection(p);
    }).catch(() => {
      if (current()&&!cachedProject) localStorage.removeItem(projectMemory);
    }).finally(()=>{
      if (!current()&&requestId===refreshRequestRef.current) restoredRef.current=false;
    });
  },{scope:account?.id,repeat:false});

  useWorkspacePolling(current=>loadProjects({current}),{scope:account?.id,delay:12000,enabled:!project});

  useEffect(() => { try { if (project&&section) localStorage.setItem(sectionMemory, section); } catch { /* noop */ } }, [section,sectionMemory,project?.id]);

  const syncDirector = useRef(createDirectorSync());
  const refreshProject = useCallback(async (options = {}) => {
    const projectId = project?.id;
    if (!projectId) return;
    const isCurrentAccount = () => accountScope.current === (account?.id||'local');
    const isCurrentProject = () => isCurrentAccount() && currentProjectIdRef.current === projectId;
    if (options.assetImageDeletion && isCurrentAccount()) {
      const cacheKey = `assets-${projectId}`;
      const cached = readCache(cacheKey);
      if (cached) writeCache(cacheKey, normalizeArtAssets(removeAssetImages(cached, options.assetImageDeletion)));
      if (isCurrentProject()) {
        refreshRequestRef.current++;
        setAssets(current => isCurrentProject() ? normalizeArtAssets(removeAssetImages(current, options.assetImageDeletion)) : current);
      }
    }
    while(refreshInFlight.current){
      if(!options.publicationComplete&&!options.afterCurrent)return refreshInFlight.current;
      try{await refreshInFlight.current;}catch{}
    }
    const work=(async()=>{
    const isCurrentTarget = () => isCurrentProject() && (options.manual || currentSectionRef.current !== 'art-review') && (!options.visible || options.visible());
    if (!isCurrentTarget()) return;
    const requestId = ++refreshRequestRef.current;
    try {
      // Publication already received authoritative per-episode receipts. Refresh
      // just the actual cloud asset IDs instead of downloading all analysis again.
      if(options.assetsOnly){
        const rows=await api.collabListAssets({projectId});
        if(requestId!==refreshRequestRef.current||!isCurrentTarget())return;
        const ledger=getArtReviewStore({api,projectId,accountId:account?.id}).snapshot();
        const p=publishedReviewProject(project,ledger),normalizedAssets=prepareAssets(p,rows||[]);
        if (!options.assetImageDeletion) {
          setProject(p);
          writeCache(`project-${projectId}`,p);
        }
        setAssets(normalizedAssets);
        writeCache(`assets-${projectId}`,normalizedAssets);
        return p;
      }
      let p,a;
      if(options.recoverShare){
        p=await api.collabGetProject({projectId,recoverShare:true});
        a=await api.collabListAssets({projectId});
      }else [p,a]=await Promise.all([
        api.collabGetProject({ projectId, retryLocal:options.manual === true }),
        api.collabListAssets({ projectId }),
      ]);
      if (requestId !== refreshRequestRef.current || !isCurrentTarget()) return;
      const localSource=(state.directorProjects||[]).find(source=>source.id===p.director_project_id&&!source.cloudProjectId);
      let syncIssue='';
      try{if(!p.localSharePending)p=await syncDirector.current(p,localSource,payload=>api.collabUpdateProject(payload));}
      catch(error){if(String(error?.message||'').includes('project_access_denied'))throw error;syncIssue=error.message||'请稍后重试';}
      if (requestId !== refreshRequestRef.current || !isCurrentTarget()) return;
      if(!p)throw Error('项目不存在或无权访问');
      const normalizedAssets=prepareAssets(p,a || []);
      setProject(p); setAssets(normalizedAssets);
      writeCache(`project-${projectId}`, p); writeCache(`assets-${projectId}`, normalizedAssets);
      const store=getArtReviewStore({api,projectId,accountId:account?.id});
      // Resolve exact matches in the fresh Director edition without starting a model round.
      void getArtDistributionController({api,projectId,accountId:account?.id}).refresh({project:p,store,existingAssets:normalizedAssets,onBindingSaved:data=>notifyBindingSaved(projectId,account?.id,data)}).catch(error=>{if(isCurrentTarget())setRefreshNotice(`提示词已刷新，补充分发未完成：${error.message}`);});
      if(syncIssue)setRefreshNotice(`项目资料已刷新，导演同步未完成：${syncIssue}`);
      else if (options.manual) setRefreshNotice(p.storageMode==='local'?'已读取本机项目与素材':p.localPreparing?'正在下载本机项目副本':'已刷新云端项目与素材');
      return p;
    } catch (error) {
      if (requestId !== refreshRequestRef.current || !isCurrentTarget()) return;
      if (options.manual) setRefreshNotice(`刷新失败：${error.message || '请稍后重试'}，当前编辑内容已保留`);
      if(options.assetsOnly||options.publicationComplete||options.recoverShare)throw error;
      if (/project_access_denied|项目不存在或无权访问|你没有这个项目的操作权限/.test(readableCloudError(error))) {
        setProject(null);
        setAssets([]);
        localStorage.removeItem(projectMemory);
        await loadProjects();
      }
    }
    })();
    refreshInFlight.current=work;try{return await work;}finally{if(refreshInFlight.current===work)refreshInFlight.current=null;}
  }, [project, api, account?.id, loadProjects, state.directorProjects]);

  useEffect(()=>{
    const accept=event=>{const detail=event.detail;if(detail?.accountId===account?.id&&detail.project?.id===project?.id){refreshRequestRef.current++;applyProject(detail.project);}};
    window.addEventListener('xingzhou-storyboard-published',accept);return()=>window.removeEventListener('xingzhou-storyboard-published',accept);
  },[account?.id,project?.id]);

  useWorkspacePolling(visible=>refreshProject({visible}),{
    scope:project?.id,delay:12000,enabled:Boolean(project?.id)&&section!=='art-review',immediate:section==='storyboard',
  });

  const openProject = async (id) => {
    if (openingProjectRef.current?.id === id && openingProjectRef.current.accountId === accountScope.current) return;
    const requestId = ++refreshRequestRef.current;
    const opening = {id, accountId:accountScope.current};
    openingProjectRef.current = opening;
    setOpeningProject(id);
    setOpenError(null);
    // 有缓存先立即显示，再后台拉取最新
    const cachedProject = readCache(`project-${id}`);
    if (cachedProject) {
      setProject(cachedProject); setAssets(prepareAssets(cachedProject,readCache(`assets-${id}`) || []));
      selectSection(sectionsForRole(collaborationRole(cachedProject,account?.id))[0]);
      localStorage.setItem(projectMemory, id);
    }
    try {
      const [p, a] = await Promise.all([
        api.collabGetProject({ projectId: id }),
        api.collabListAssets({ projectId: id }),
      ]);
      if (requestId !== refreshRequestRef.current || opening.accountId !== accountScope.current) return;
      if(!p)throw Error('项目不存在或无权访问');
      const normalizedAssets=prepareAssets(p,a || []);
      setProject(p); setAssets(normalizedAssets);
      writeCache(`project-${id}`, p); writeCache(`assets-${id}`, normalizedAssets);
      if (!cachedProject) selectSection(sectionsForRole(collaborationRole(p,account?.id))[0]);
      localStorage.setItem(projectMemory, id);
    } catch (e) {
      if (requestId === refreshRequestRef.current && opening.accountId === accountScope.current && !cachedProject) {
        setOpenError({id, message:String(e.message || '请稍后重试').replace(/^Error invoking remote method '[^']+': Error: /,'')});
      }
    } finally {
      if (openingProjectRef.current === opening) {
        openingProjectRef.current = null;
        setOpeningProject(null);
      }
    }
  };

  const backToProjects = () => {
    refreshRequestRef.current += 1;
    openingProjectRef.current = null;
    setOpeningProject(null);
    setProject(null);
    setAssets([]);
    localStorage.removeItem(projectMemory);
    loadProjects();
  };

  const createProject = async (directorProjectId) => {
    const dp = (state.directorProjects || []).find((p) => p.id === directorProjectId);
    if (!dp) return;
    setCreating(true); setCreateError('');
    try {
      const episodes = (dp.episodes || []).map((ep) => ({ title: ep.title, content: ep.content || '', prompts: (ep.prompts || []).map((p) => ({ ...p })) }));
      const created = await api.collabCreateProject({ name: dp.name, directorProjectId: dp.id, script: dp.masterScript || '', episodes });
      setDialogOpen(false);
      await loadProjects({afterCurrent:true});
      await openProject(created.id);
    } catch (e) { setCreateError(e.message); }
    finally { setCreating(false); }
  };

  // ---------- 项目列表页 ----------
  if (!project) {
    return (
      <div className="collab-hub collab-hub-refined">
        <header>
          <span className="eyebrow">项目制作</span>
          <h1>项目协作</h1><button className="secondary collab-sync-button" onClick={()=>loadProjects({refreshCloud:true})}><RefreshCw size={15}/>同步项目列表</button>
        </header>
        {listError && <div className="collab-error" role="alert">{listError} <button onClick={()=>loadProjects({refreshCloud:true})}>重新连接</button></div>}
        <div className="resource-grid collab-project-grid">
          {isProducer && (
            <button className="resource-card resource-add" onClick={() => { setCreateError(''); setDialogOpen(true); }}>
              <div className="resource-icon"><Plus /></div>
              <h3>开启项目</h3>
            </button>
          )}
          {projects.filter((p) => !p.deleted_at).map((p) => (
            <article key={p.id} className="resource-card collab-project-card" aria-busy={openingProject === p.id} onClick={() => openProject(p.id)}>
              <div className="collab-card-heading"><span className="project-card-symbol" aria-hidden="true"><Clapperboard size={21}/></span><span className="collab-card-role">{p.storageMode==='local'?'本机项目':COLLAB_ROLES[collaborationRole(p,account?.id)]}</span></div>
              <h3 title={p.name}>{p.name}</h3>
              <p className="collab-card-owner"><Users size={14}/>负责人 <strong>{p.owner_name}</strong></p>
              <p className="api-endpoint">最近更新 {fmtTime(p.updated_at)}</p>
              <div className="collab-card-actions">
                <button className="primary" disabled={openingProject === p.id} onClick={e => { e.stopPropagation(); openProject(p.id); }}>
                  {openingProject === p.id ? <>正在进入… <Loader2 size={14} className="spin" aria-hidden="true"/></> :
                    <>{openError?.id === p.id ? '重试进入' : '进入项目'} <ArrowLeft size={14} className="enter-project-arrow"/></>}
                </button>
                {canManageCloudProject(p,account) && <button className="card-delete" title="删除协作项目" aria-label={`删除协作项目 ${p.name}`} onClick={(e) => { e.stopPropagation(); setDeleteError(''); setDeleteTarget(p); }}><Trash2 size={15}/></button>}
              </div>
              {openError?.id === p.id && <p className="collab-error" role="alert">{openError.message}</p>}
            </article>
          ))}
          {!projects.length && !loading && !isProducer && (
            <div className="collab-empty"><Users size={30} /><p>还没有加入任何协作项目。等待制片邀请你，或联系管理员获取制片身份来开启项目。</p></div>
          )}
        </div>
        {dialogOpen && (
          <StartProjectDialog directorProjects={state.directorProjects || []} busy={creating} error={createError}
            onClose={() => setDialogOpen(false)} onCreate={createProject} />
        )}
        {deleteError && <div className="collab-error">删除失败：{deleteError}</div>}
        <DeleteConfirm open={Boolean(deleteTarget)} title="删除协作项目" name={deleteTarget?.name} error={deleteError} detail={deleteTarget?.storageMode==='local'?'项目将移入本机回收站，可从回收站恢复。是否确定删除？':'项目会进入云端三天恢复期，到期后清理项目及关联记录。是否确定删除？'} onCancel={() => setDeleteTarget(null)} onConfirm={async () => { if (!deleteTarget||!canManageCloudProject(deleteTarget,account)) return; try { await api.collabDeleteProject({projectId:deleteTarget.id,accountId:account.id,policy:recycleState(state).policy}); setDeleteTarget(null); await loadProjects({afterCurrent:true,refreshCloud:deleteTarget.storageMode!=='local'}); } catch (err) { setDeleteError(err.message || '云端删除请求失败'); } }} />
      </div>
    );
  }

  // ---------- 项目工作区 ----------
  const myRole = collaborationRole(project,account?.id);
  const visibleSections = COLLAB_SECTIONS.filter(([key]) => sectionsForRole(myRole).includes(key));
  const canEditArt = Boolean(myRole)&&!project.locked&&!project.is_locked&&!project.deleted_at;
  const canEditBoard = canEditArt;
  const openStoryboard = ({episode,scene,shotId}) => {
    rememberCollabNavigation({accountId:account?.id,projectId:project.id,section:'storyboard',versionId:chosenVersion||''},{episodeId:null,episodeNumber:episode,sceneId:scene,shotId});
    setStoryboardTarget({accountId:account?.id,projectId:project.id,episodeNumber:episode,sceneId:scene,shotId});
    selectSection('storyboard');
  };
  const scopedStoryboardTarget = storyboardTarget?.projectId === project.id &&
    storyboardTarget?.accountId === account?.id ? storyboardTarget : null;

  return (
    <div className="collab-shell">
      <aside className="collab-rail">
        <button className="collab-back" onClick={backToProjects}>
          <ArrowLeft size={15} /> 所有协作项目
        </button>
        <h2>{project.name}</h2>
        <div className="collab-role-badge">{COLLAB_ROLES[myRole]}{myRole === 'producer' ? ' · 负责人' : ''}</div>
        {visibleSections.map(([key, label]) => {
          const Icon = SECTION_ICONS[key];
          return (
            <button key={key} className={section === key ? 'active' : ''} onClick={() => {setStoryboardTarget(null);selectSection(key);}}>
              <Icon size={17} /><span>{label}</span>
            </button>
          );
        })}
        {project.storageMode !== 'local' && section === 'art-review' ? <small className="collab-review-local-note"><Save size={14}/>清单本地保存 · 关联自动同步</small> : <button className="collab-refresh" disabled={manualRefreshing} onClick={async () => { setManualRefreshing(true); setRefreshNotice(''); try { await refreshProject({manual:true}); } finally { setManualRefreshing(false); } }}><RefreshCw size={14} /> {manualRefreshing ? '正在刷新…' : project.storageMode==='local'?'刷新本机资料':'刷新项目资料'}</button>}
        {refreshNotice && <small role="status" style={{padding:'0 12px 12px',lineHeight:1.6}}>{refreshNotice}</small>}
      </aside>
      <main ref={stageRef} data-runtime-storage-mode={project.storageMode==='local'?'local':'cloud'} className={section === 'storyboard' ? 'collab-stage collab-stage--storyboard' : 'collab-stage'}>
        <EpisodeIdentityPanel key={'identity:'+project.id} project={project} api={api} onProjectChange={applyProject} refresh={refreshProject}/>
        <PromptPublicationProgress key={'publication:'+account?.id+':'+project.id} api={api} accountId={account?.id} projectId={project.id} refresh={refreshProject}/>
        <div className="collab-storage-status" role="status">{project.storageMode==='local'?<><Save size={14}/>本机保存</>:project.localPreparing?<><RefreshCw size={14}/>正在准备本机项目副本</>:<><Users size={14}/>云端协作</>}{project.localPreparationError&&<span>{project.localPreparationError}</span>}</div>
        {section === 'info' && <InfoSection project={project} assets={assets} refresh={refreshProject} api={api} state={state} canEdit={canEditArt} accountId={account?.id} onProjectChange={applyProject} onOpenReview={number=>{if(number)rememberCollabNavigation({accountId:account?.id,projectId:project.id,section:'art-review'},{episodeNumber:number});selectSection('art-review');}} />}
        {versionArea&&versionOptions.length>1&&<label className="art-review-version-picker collab-workspace-version"><span>提示词版本</span><select aria-label="项目提示词版本" value={version?.id||''} onChange={event=>choosePromptVersion(event.target.value)}>{versionOptions.map(row=><option key={row.id} value={row.id}>{row.label}</option>)}</select></label>}
        {section === 'art-review' && <ReviewSection workspacePromptVersionId={version?.id||''} key={'review:'+account?.id+':'+project.id} project={project} assets={assets} api={api} state={state} canEdit={canEditArt} accountId={account?.id} refresh={refreshProject} onOpenArt={()=>selectSection('art')} />}
        {section === 'art' && <ArtSection key={'art:'+account?.id+':'+project.id} project={project} assets={assets} api={api} state={state} refresh={refreshProject} canEdit={canEditArt} draftStore={draftStore} onProjectChange={applyProject} accountId={account?.id} onOpenReview={()=>selectSection('art-review')} onReferencePreferenceChange={applyReferencePreference} onImageAttached={applyAssetImage} />}
        {section === 'voices' && <ProjectVoices project={project} assets={assets} api={api} state={state} accountId={account?.id} canEdit={canEditArt}/> }
        {section === 'assets' && <AssetsSection key={project.id} project={project} assets={assets} api={api} state={state} refresh={refreshProject} canEdit={canEditArt} draftStore={draftStore} accountId={account?.id} onProjectChange={applyProject} onReferencePreferenceChange={applyReferencePreference} onImageAttached={applyAssetImage} />}
        {section === 'storyboard' && <StoryboardSection key={JSON.stringify([account?.id,project.id,storyboardProject.storyboardVersionId])} stageRef={stageRef} positionVersion={chosenVersion||''} versionLoading={versionBindingLoading} navigationTarget={scopedStoryboardTarget} onNavigationHandled={clearStoryboardTarget} onOpenReview={sectionsForRole(myRole).includes('art-review')?entry=>{const navScope={accountId:account?.id,projectId:project.id,section:'art-review'},nav=readCollabNavigation(navScope);rememberCollabNavigation(navScope,{episodeNumber:entry.episode,scenes:{...nav.scenes,[entry.episode]:entry.sceneId},promptId:entry.id});setStoryboardTarget(null);selectSection('art-review');}:undefined} project={storyboardProject} assets={assets} api={api} state={state} accountId={account?.id} refresh={refreshProject} canEdit={canEditBoard} onProjectChange={applyProject} isProducer={myRole === 'producer'} />}
        {section === 'video-pool' && <ProjectVideoPool key={JSON.stringify([account?.id,project.id,workspaceVersionId])} project={storyboardProject} api={api} state={state} canDelete={canEditBoard} accountId={account?.id} onOpenStoryboard={openStoryboard} />}
        {section === 'editing' && <ProjectEditing key={JSON.stringify([account?.id,project.id,workspaceVersionId])} project={storyboardProject} api={api} state={state} accountId={account?.id} canEdit={canEditBoard} />}
        {section === 'invite' && myRole === 'producer' && <InviteSection project={project} api={api} refresh={refreshProject}
          directorCloudProjectId={state.directorProjects?.find(source => source.id === project.director_project_id)?.cloudProjectId} />}
        {section === 'stats' && myRole === 'producer' && <StatsSection project={project} api={api} />}
        {section === 'group' && <GroupSection key={'group:'+project.id} project={project} api={api} account={account} />}
      </main>
    </div>
  );
}

export default CollabWorkspace;
