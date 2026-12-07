import {confirmAction,showNotice} from '../components/workspace-dialog.js';
import {isProtectedSkill} from '../../core/clientDistribution.js';
import {currentManualSceneReplies} from '../../core/directorGenerationSession.js';
import {prepareDirectorEpisodeAddition,directorEpisodeCount} from '../../core/directorAppendEpisode.js';
import {normalizeDirectorImportText} from '../../core/directorImportText.js';
const rememberPreference=(key,value)=>{try{localStorage.setItem(key,value);}catch{}};
import {useDirectorRealtime} from './useDirectorRealtime.js';
import {recycleDeleteDetail,isLocalRecyclableDirector} from '../../core/projectRecycle.js';
import {reconcileDirectorLinks} from '../../core/cloudRecycle.js';
import {FormattedText,FormattedEditor} from '../components/FormattedText.jsx';
import { prepareLibraryDirector } from '../../core/directorLibrary.js';
import {newDirectorSkillBinding} from '../../core/directorSkillSelection.js';
import {sameJson} from '../../core/threeWayMerge.js';
import {ModelSelect,useWindowModel} from './ModelSelect.jsx';
import {Dialog} from './GlobalTools.jsx';
import {DirectorLiveRepair} from './DirectorLiveRepair.jsx';
import {threeWayMerge} from '../../core/threeWayMerge.js';
import React, { useState, useRef, useCallback, useEffect, useSyncExternalStore } from 'react';
import { directorJobs } from '../../core/backgroundJobs.js';
import { createPortal } from 'react-dom';
import {flushSync} from 'react-dom';
import {DirectorPromptEditionControl} from './DirectorPromptEditionControl.jsx';
import {newDirectorPromptEdition,switchDirectorPromptEdition,renameDirectorPromptEdition,directorEditionHistory,directorEditionKey} from '../../core/directorPromptEditions.js';
import { readRemembered, useRememberedState } from '../useRememberedState.js';
import {
  ArrowLeft, Upload, FileText, BookOpen, Plus, Trash2, Sparkles,
  Save, Bot, X, Check, Pin, Copy, RefreshCw, Film, PencilLine, Users, Lock, Unlock, Cloud, AlertTriangle
} from 'lucide-react';
import { DeleteConfirm } from './DeleteConfirm.jsx';
import { ProjectCardHub } from './ProjectCardHub.jsx';
import {
  importDirectorProject, deleteDirectorProject, updateDirectorProject,
  createDirectorGroup, renameDirectorGroup, deleteDirectorGroup,
  addDirectorPrompt, updateDirectorEpisode, updateDirectorPrompt, deleteDirectorEpisode,
  appendDirectorPromptHistory, collectDirectorPromptHistory, groupDirectorPromptHistory,
  deleteDirectorPromptsEverywhere, updateDirectorPromptEverywhere, buildPromptHistoryExport,
  appendDirectorEpisodePrompts, buildPromptGroupExport,
  PROJECT_STYLES, PROJECT_RATIOS,
  setDirectorProjectStyle, setDirectorProjectRatio, buildProjectPreamble, displayProjectStyle
} from '../../core/projectStore.js';
import { splitFullScript, parseMasterScript, parseDirectorScenes, replaceMasterSetting } from '../../core/scriptImport.js';
import { getSceneVision, buildScenePromptRecords, promptsForScene, creativePromptsForScene, splitNumberedPromptOutput,buildCreativeSceneSubmission } from '../../core/directorCreative.js';
import { executeSkillWithAi } from '../../core/skillExecution.js';
import { buildSkillManifest } from '../../core/skillContext.js';
import { reconcileDirectorCloudProjects, removeDirectorCloudProjection, canManageDirectorCollab, directorCloudManagementRows, detachUnavailableDirector } from '../../core/directorCloudProjects.js';
import { DirectorQuickControls, DirectorQuickProgress } from './DirectorQuickControls.jsx';
import { DEFAULT_DIRECTOR_PACE, normalizeDirectorPace } from '../../core/directorDurationPolicy.js';
import {normalizeVideoDurationLimit} from '../../core/videoDurationEstimator.js';
import {DurationEstimateBadge} from './DurationEstimateBadge.jsx';
import { directorBatchCalibration, directorSceneCalibration } from '../../core/directorSceneBudget.js';
import { DirectorBatchPanel } from './DirectorBatchPanel.jsx';
import { buildSceneSourceTape, renderNumberedScene } from '../../core/directorSegmentation.js';
import { isQuickRunActive } from '../../core/directorQuickGeneration.js';
import { reconcileDirectorEpisodes } from '../../core/directorEpisodeReconcile.js';
import { directorSceneInput,directorSettingsHash,publicModelConfiguration,sha256Text } from '../../core/directorQuickStore.js';
import {reconcileDirectorMasterDraft,refreshDirectorCollaboration} from '../../core/directorCollaborationRefresh.js';
import {registerEditor,flushEditing,queueDraft,readQueuedDraft} from '../editing.js';
import {DirectorVersions} from './DirectorVersions.jsx';
import {directorPromptCoverage} from '../../core/directorPromptCoverage.js';

/* ================================================================
 * ProjectCards - 导演工作台项目选择页
 * ================================================================ */
function ProjectCards({ deleteDetail, projects, groups, library, onOpen, onDelete, onRename, onMoveToGroup, onCreateGroup, onRenameGroup, onDeleteGroup, onImportLibrary, onUpload, onManageCollab, canManageCollab, canDeleteProject, onOpenCloudManager, onLibraryCollab, canLibraryCollab }) {
  return (
    <ProjectCardHub
      title="选择一部剧本开始导演创作"
      subtitle="可以使用内容创作者完成的剧本，也可以从电脑上传完整剧本文档。"
      projects={projects}
      groups={groups}
      library={library}
      kind="director"
      onOpen={onOpen}
      onDelete={onDelete}
      deleteDetail={deleteDetail}
      onRename={onRename}
      onMoveToGroup={onMoveToGroup}
      onCreateGroup={onCreateGroup}
      onRenameGroup={onRenameGroup}
      onDeleteGroup={onDeleteGroup}
      onImportLibrary={onImportLibrary}
      onLibraryCollab={onLibraryCollab}
      canLibraryCollab={canLibraryCollab}
      onUpload={onUpload}
      onCreate={() => {}}
      onManageCollab={onManageCollab}
      canManageCollab={canManageCollab}
      canDeleteProject={canDeleteProject}
      headerExtra={onOpenCloudManager ? <button className="secondary director-cloud-manager-button" onClick={onOpenCloudManager}><Cloud size={16}/> 云端管理</button> : null}
    />
  );
}

function DirectorCollabDialog({ project, cloudProject, canManage, api, onClose, onChanged }) {
  const [members, setMembers] = useState([]); const [username, setUsername] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [removing,setRemoving]=useState(null), removal=useRef(false);
  const load = useCallback(async () => { if (!cloudProject?.id) return; try { setMembers(await api.directorListMembers({ projectId: cloudProject.id }) || []); } catch (e) { setError(e.message); } }, [cloudProject?.id]);
  React.useEffect(() => { load(); }, [load]);
  const invite = async () => { if (!username.trim()) return; setBusy(true); try { await api.directorAddMember({ projectId: cloudProject.id, username }); setUsername(''); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
  const remove=async member=>{
    if(removal.current||!canManage||!cloudProject?.id||member.role==='producer')return;
    removal.current=true;setRemoving(member.id);setError('');
    try{
      await api.directorRemoveMember({projectId:cloudProject.id,memberId:member.id});
      setMembers(rows=>rows.filter(row=>row.id!==member.id));
      await load();
    }catch(error){setError(error.message||'未能移除协作者，请重试');}
    finally{removal.current=false;setRemoving(null);}
  };
  return createPortal(<div className="veil director-collab-veil"><div className="modal director-collab-dialog"><h2>{cloudProject ? '管理导演协作' : '开启导演协作'}</h2><p>《{project.name}》是独立的云端导演文档，不会出现在“项目协作”列表。</p>{cloudProject ? <><div className={`collab-lock-state ${cloudProject.locked ? 'locked' : ''}`}>{cloudProject.locked ? <Lock size={16}/> : <Unlock size={16}/>} {cloudProject.locked ? '项目已锁定，所有人均不可编辑' : '项目允许协作者共同编辑'}</div>{canManage && <button className="secondary" onClick={async () => { setBusy(true); try { await api.directorCollabSetLocked({ projectId: cloudProject.id, locked: !cloudProject.locked }); await onChanged(); } catch (e) { setError(e.message); } finally { setBusy(false); } }}>{cloudProject.locked ? '解除锁定' : '锁住整个项目'}</button>}<div className="director-collab-invite"><input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="输入已注册用户的账号" disabled={!canManage}/><button className="primary" onClick={invite} disabled={!canManage || busy || !username.trim()}><Users size={14}/>邀请协作者</button></div><div className="director-collab-members">{members.map((m) => <div key={m.id}><span>{m.display_name || m.username} · {m.role === 'producer' ? '制片' : '协作者'}</span>{canManage && m.role !== 'producer' && <button className="danger" disabled={removing!==null} onClick={()=>void remove(m)}>{removing===m.id?'正在移除…':'踢出'}</button>}</div>)}</div></> : <p>{canManage ? '开启后可持续邀请多人，已有成员不会被重置。' : '只有管理员授予制片身份后，才能开启导演协作。'}</p>}{error && <div className="collab-error" role="alert">{error}</div>}<div className="modal-actions"><button className="ghost" onClick={onClose}>关闭</button>{!cloudProject && canManage && <button className="primary" disabled={busy} onClick={async () => { setBusy(true); try { await onChanged('create'); } catch (e) { setError(e.message); } finally { setBusy(false); } }}>开启导演协作</button>}</div></div></div>, document.body);
}

function DirectorCloudManager({ projects, onBack, onDelete, onRefresh, verified, loadError }) {
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight=useRef(false);
  const owned = projects;
  const kind=deleteTarget?.kind, recycleLocal=kind==='local'&&deleteTarget.recycleLocal;
  const confirm=async()=>{
    if(!deleteTarget||inFlight.current)return;
    inFlight.current=true;setBusy(true);setError('');
    try{await onDelete(deleteTarget);setDeleteTarget(null);}
    catch(e){setError(e.message||'操作未完成，请刷新后重试');}
    finally{inFlight.current=false;setBusy(false);}
  };
  return <main className="director-cloud-manager">
    <header><div><span className="eyebrow">导演工作台 · 独立云端</span><h1>云端管理</h1></div><div className="director-cloud-actions"><button className="secondary" onClick={onRefresh} disabled={busy}><RefreshCw size={16}/>刷新</button><button className="secondary" onClick={onBack}><ArrowLeft size={16}/> 返回导演工作台</button></div></header>
    {loadError&&<div className="collab-error" role="alert">{loadError}</div>}
    <section className="director-cloud-list" aria-busy={!verified&&!loadError}>
      {owned.map((project) => {
        if(project.kind!=='director'){
          const local=project.kind==='local',inRecovery=Boolean(project.deleted_at||project.purge_after);
          const label=local?'旧云端记录':project.storageMode==='local'?'本机协作项目':'云端协作项目';
          return <article key={project.key} className="director-cloud-row">
            <div className="director-cloud-row-icon"><Cloud size={22}/></div>
            <div><h3>{project.name}</h3><p>{label}{inRecovery?' · 回收期内':project.locked?' · 已锁定':''}</p></div>
            <div className="director-cloud-actions">
              {local&&<button className="secondary" disabled={!verified} onClick={()=>{setError('');setDeleteTarget(project);}}>移回工作台</button>}
              <button className="danger" disabled={!verified||!local&&!project.canDelete} onClick={()=>{setError('');setDeleteTarget(local?{...project,recycleLocal:true}:project);}}>{local||project.canDelete?'移入回收站':inRecovery?'回收期内':project.locked?'已锁定':'仅项目所有者可删除'}</button>
            </div>
          </article>;
        }
        const collaborationLinked = Boolean(project.collaborationLinked);
        return <article key={project.key} className={`director-cloud-row${collaborationLinked ? ' linked' : ''}`}>
          <div className="director-cloud-row-icon"><Cloud size={22}/></div>
          <div><h3>{project.name}</h3><p>{(project.episodes || []).length} 集 · 最近更新 {project.updated_at ? new Date(project.updated_at).toLocaleString('zh-CN', { hour12: false }) : '—'}</p>{collaborationLinked && <small>{project.collaborationProtection==='recycle'?'关联协作项目仍在云端三天恢复期，期间保留导演源以便恢复。':project.collaborationProtection==='unknown'?'关联恢复期限暂时无法确认，保留导演源，请稍后刷新。':'项目协作正在读取此项目，请先到“项目协作”删除对应项目，也可在本页处理协作项目，待恢复期到期后再删除导演源。'}</small>}</div>
          <button className="danger" disabled={collaborationLinked} aria-disabled={!verified||project.locked||undefined} onClick={() => { if(!verified||project.locked)return;setError(''); setDeleteTarget(project); }}><Trash2 size={15}/> {collaborationLinked ? project.collaborationProtection==='recycle'?'三天恢复期内':project.collaborationProtection==='unknown'?'关联待核验':'项目协作使用中' : project.locked?'已锁定':'删除云端项目'}</button>
        </article>;
      })}
      {!owned.length && verified && <div className="collab-empty"><Cloud size={30}/><p>导演工作台暂无已上传的云端项目。</p></div>}
    </section>
    <DeleteConfirm open={Boolean(deleteTarget)} title={kind==='local'?(recycleLocal?'移入本机回收站':'移回本机工作台'):kind==='collab'?'删除协作项目':'删除导演云端项目'} name={deleteTarget?.name} detail={kind==='local'?(recycleLocal?'当前账号无法在云端找到对应文档。现有剧本和提示词将随本机记录移入回收站。':'当前账号无法在云端找到对应文档。移回工作台会解除本机旧关联，保留现有剧本和提示词。'):kind==='collab'?(deleteTarget?.storageMode==='local'?'协作项目将移入本机回收站。':'协作项目将进入云端三天恢复期。'):'只删除导演工作台云端文档，不删除本地项目。删除后不可恢复。'} confirmLabel={kind==='local'?(recycleLocal?'移入回收站':'移回工作台'):kind==='collab'?'移入回收站':'删除云端项目'} error={error} busy={busy} onCancel={()=>{setDeleteTarget(null);setError('');}} onConfirm={confirm}/>
  </main>;
}

/* ================================================================
 * DirectorRail - 左侧分集导航
 * ================================================================ */
const DirectorRail=React.memo(function DirectorRail({ project, active, setActive, onAdd, onDeleteEpisode, onBack }) {
  let episodeNumber=0;
  const coverage=React.useMemo(()=>directorPromptCoverage(project),[project]);
  const progressByEpisode=React.useMemo(()=>new Map(coverage.map(row=>[row.id,row])),[coverage]);
  const complete=coverage.length>0&&coverage.every(ep=>ep.complete);
  return (
    <aside className="director-rail">
      <div className="project-directory-fixed">
      <button onClick={onBack}><ArrowLeft size={16} /> 所有导演项目</button>
      <h2 className="director-coverage-title">{project.name}<span className={`director-completion-dot ${complete?'complete':''}`} role="img" aria-label={complete?'全剧提示词已齐全':'全剧提示词尚未齐全'} title={complete?'全剧提示词已齐全':'全剧提示词尚未齐全'}/></h2>
      {!complete&&<small className="director-coverage-summary">齐全 {coverage.filter(ep=>ep.complete).length}/{coverage.length} 集</small>}
      <div className="rail-label">总剧本</div>
      <button
        className={active === 'master' ? 'active' : ''}
        onClick={() => setActive('master')}
      >
        <FileText size={17} />
        <span>总剧本编辑</span>
      </button>

      </div>
      <div className="project-directory-scroll">
      <div className="rail-label">分集</div>
      {project.episodes?.map(ep => {const progress=progressByEpisode.get(ep.id),isSetting=ep.kind==='setting'||ep.title==='设定和小传';return (
        <button
          key={ep.id}
          className={`director-episode-row${active === ep.id ? ' active' : ''}`}
          onClick={() => setActive(ep.id)}
        >
          <span className={`rail-index${progress?.complete?' is-complete':''}`} aria-label={progress?`${ep.title}：${progress.complete?'提示词已齐全':'提示词未齐全'}`:undefined} title={progress?.complete?'全部场景提示词已保存':undefined}>{isSetting?'序':String(++episodeNumber).padStart(2,'0')}</span>
          <span className="director-episode-title" title={ep.title}>{ep.title}</span>
          <span className="director-episode-count" aria-label={progress?`提示词 ${progress.count}/${progress.expected}`:undefined}>{progress?`${progress.count}/${progress.expected}`:''}</span>

          <span className="rail-episode-delete" role="button" tabIndex={0} aria-label={`删除${ep.title}`} title={`删除${ep.title}`} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();onDeleteEpisode?.(ep.id);}}} onClick={(event) => { event.stopPropagation(); onDeleteEpisode?.(ep.id); }}><Trash2 size={13}/></span>
        </button>
      );})}

      <button className="add-episode" onClick={onAdd}>
        <Plus size={16} /> 添加集数
      </button>
      </div>
    </aside>
  );
});

/* ================================================================
 * PromptCard - 单条提示词卡片
 * ================================================================ */
const PromptCard=React.memo(function PromptCard({ prompt, index, onDelete, onCopy, onEdit, onReestimate }) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [edit, setEdit] = useState(null);
  const currentContent = prompt.content || '';
  const draft = edit?.draft ?? currentContent;
  const draftConflict = edit !== null && edit.base !== currentContent && draft !== currentContent;

  const handleCopy = () => {
    navigator.clipboard.writeText(prompt.content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
    onCopy?.(prompt);
  };

  const cancelEdit = () => {
    setEdit(null);
    setEditing(false);
  };

  const saveEdit = () => {
    if (!draft.trim() || draftConflict) return;
    onEdit?.(prompt.id, draft);
    setEdit(null);
    setEditing(false);
  };

  return (
    <div className="prompt-card">
      <div className="prompt-card-head">
        <div className="prompt-identity"><div className="prompt-label">{prompt.label || `提示词 ${index + 1}`}</div>
          <DurationEstimateBadge value={prompt} onReestimate={onReestimate}/>
          {!prompt.durationEstimate&&prompt.durationStatus!=='needs-review'&&prompt.durationCompression&&Number.isFinite(prompt.naturalEstimatedSeconds)&&<small className="prompt-duration-compression">自然预计 {Math.round(prompt.naturalEstimatedSeconds*10)/10} 秒 · 紧凑节奏</small>}
          {prompt.generationRunId&&<small className="prompt-generation-batch">{new Date(prompt.createdAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})} 批次</small>}
          {prompt.sceneAuditStatus==='pending'&&<small className="prompt-generation-batch">已保存 · {prompt.segmentationMode==='manual'?'Agent逐段复核中':'整场核对中'}</small>}
          {prompt.sceneAuditStatus==='warning'&&<small className="prompt-generation-batch prompt-audit-warning">已保存 · {prompt.segmentationMode==='manual'?'Agent复核需处理':'有生成提醒'}</small>}
        </div>
        <div className="prompt-actions top">
          {editing ? (
            <div className="prompt-edit-actions">
              <button className="ghost" onClick={cancelEdit}><X size={14} /> 取消</button>
              <button className="primary" onClick={saveEdit} disabled={!draft.trim() || draftConflict}><Save size={14} /> 保存修改</button>
            </div>
          ) : (
            <>
              <button className="ghost" onClick={handleCopy}>
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? '已复制' : '复制'}
              </button>
              <button className="ghost prompt-edit-button" onClick={() => setEditing(true)}><PencilLine size={14} /> 编辑</button>
            </>
          )}
          {onDelete && !editing && (
            <button className="prompt-delete" onClick={() => onDelete(prompt.id)}>
              <Trash2 size={14} /> 删除
            </button>
          )}
        </div>
      </div>
      {prompt.sceneAuditStatus==='warning'&&<details className="quick-run-warning"><summary>查看核对提醒 · 提示词已保留</summary>{(prompt.sceneAuditWarnings||[]).map((item,i)=><div key={i}><p>{item.segmentIndex?`第 ${item.segmentIndex} 条：`:''}{item.message}</p>{Array.isArray(item.evidence?.expected)&&Array.isArray(item.evidence?.actual)&&<div className="prompt-review-comparison"><small>原文台词</small><pre>{item.evidence.expected.join('\n')}</pre><small>生成台词</small><pre>{item.evidence.actual.join('\n')}</pre></div>}</div>)}</details>}
      {editing ? (
        <><FormattedEditor className="prompt-edit-textarea" value={draft} onChange={(event) => {
          const value=event.target.value;
          setEdit(previous=>value===currentContent ? null : {draft:value,base:previous?.base??currentContent});
        }} aria-label={`编辑提示词 ${prompt.label}`} />{draftConflict&&<p role="alert" className="collab-error">云端提示词已更新。可复制当前草稿，取消后查看最新内容。</p>}</>
      ) : (
        <FormattedText className="prompt-content" text={prompt.content}/>
      )}
    </div>
  );
});

/* ================================================================
 * parseSegments - 通过 (1)(2) 分割段落/场景
 * ================================================================ */
function parseSegments(text) {
  if (!text) return [];
  const parts = text.split(/(?=\(\d+\))/g).filter(Boolean);
  if (parts.length === 0 && text.trim()) return [{ label: '全文', content: text.trim() }];
  return parts.map((part, i) => {
    const match = part.match(/^\((\d+)\)/);
    const num = match ? match[1] : String(i + 1);
    return { label: num, content: part.replace(/^\(\d+\)\s*/, '').trim() };
  });
}

/* ================================================================
 * EpisodeDirector - 逐集导演编辑（支持 creative/quick 模式）
 * ================================================================ */
function DirectorCloudNotice({ notice }) {
  if (!notice) return null;
  const raw = String(notice);
  const conflict = /冲突|同时被修改|版本.*不一致/i.test(raw);
  const failure = conflict || /error|失败|异常|无法|denied|forbidden/i.test(raw);
  const withoutInvocation = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
  const message = conflict
    ? '剧本在本机和云端都被修改，本地草稿已保留。请刷新云端并核对版本。'
    : /[\u3400-\u9fff]/.test(withoutInvocation)
      ? withoutInvocation.replace(/文档\/script/g, '剧本文档')
      : failure ? '云端同步未完成，请刷新云端后重试。' : raw;
  return <section className={`director-cloud-notice ${failure ? 'warning' : 'success'}`} role={failure ? 'alert' : 'status'}>
    {failure ? <AlertTriangle size={16}/> : <Cloud size={16}/>}
    <div><strong>{conflict ? '云端同步存在冲突' : failure ? '云端同步未完成' : '云端同步'}</strong><p>{message}</p>
      {failure && <details><summary>技术详情</summary><pre>{raw}</pre></details>}
    </div>
  </section>;
}

function EpisodeDirector({ project, episode, episodeNumber, state, setState, api, onAttach, onRefreshCloud, refreshingCloud, cloudRefreshNotice, accountId, quickGeneration,onJumpToScene,onUploadCloud,uploadingCloud,onVersions }) {
  const changeEdition=async reduce=>{
    flushEditing();
    if(project.cloudLocked||quickGeneration?.isProjectBatchActive(project.id)||quickGeneration?.runs.some(r=>r.snapshot.projectId===project.id&&isQuickRunActive(r))||directorJobs.entries().some(([key,job])=>key.startsWith(JSON.stringify([accountId,project.id]).slice(0,-1)+',')&&job.status==='running'))throw Error('请先暂停生成，再切换或新建版本');
    const next=reduce(project);
    flushSync(()=>setState(s=>({...s,directorProjects:s.directorProjects.map(p=>p.id===project.id?next:p)})));
    await quickGeneration?.saveLocal?.();
  };
  const [directorModelId,setDirectorModelId,directorProfile]=useWindowModel(`director-model:${accountId}:${project.id}:${episode.id}`,state.apiProfiles||[],state.activeApiId);
  const [savedMode, setMode] = useRememberedState(`xz-director-mode:${accountId}:${project.id}`, 'creative');
  const mode = ['creative', 'quick', 'history'].includes(savedMode) ? savedMode : 'creative';
  const [legacySkillId] = useState(() => {
    try {
      const lastId = localStorage.getItem(`xz-last-used-skill:${accountId}`);
      return state.skills?.some((skill) => skill.id === lastId) ? lastId : state.skills?.[0]?.id || '';
    } catch { return state.skills?.[0]?.id || ''; }
  });
  useSyncExternalStore(directorJobs.subscribe, directorJobs.snapshot);
  const jobPrefix = JSON.stringify([accountId,project.id,episode.id]);
  const jobKey = label => `${jobPrefix}:${label}`;
  const running = directorJobs.get(jobKey('whole'))?.status === 'running';
  const setRunning = on => on ? directorJobs.start(jobKey('whole')) : directorJobs.get(jobKey('whole'))?.status === 'running' && directorJobs.finish(jobKey('whole'));
  // 并发生成：每个场景独立的运行状态，可同时对多个场景发起生成
  const runningScenes = new Set(directorJobs.entries().filter(([key,job])=>key.startsWith(jobPrefix+':')&&job.status==='running').map(([key])=>key.slice(jobPrefix.length+1)));
  const markSceneRunning = (label,on) => on ? directorJobs.start(jobKey(label),{model:directorProfile?.model}) : directorJobs.get(jobKey(label))?.status === 'running' && directorJobs.finish(jobKey(label));
  const isSceneRunning = label => directorJobs.get(jobKey(label))?.status === 'running';
  const generationErrors = directorJobs.entries().filter(([key,job])=>key.startsWith(jobPrefix+':')&&job.status==='failed');
  const sceneInputs = episode.quickSceneEdits || {};
  const saveQuickScene = (sceneLabel, content) => setState((s) => updateDirectorEpisode(s, project.id, episode.id, (current) => ({
    quickSceneEdits: { ...(current.quickSceneEdits || {}), [sceneLabel]: content },
  })));
  // 快速模式下选中的场景
  const [activeScene, setActiveScene] = useRememberedState(`xz-director-scene:${accountId}:${project.id}:${episode.id}`, null);
  const promptCardRefs = useRef({});
  const [promptSelectionOpen, setPromptSelectionOpen] = useState(false);
  const [selectedPromptIds, setSelectedPromptIds] = useState(() => new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

  const skills = state.skills || [];
  const savedPrompts = episode.prompts || [];
  const storedSkillId=project.lastUsedSkillId ?? skills.find(skill=>skill.name===project.lastUsedSkill)?.id ?? legacySkillId;
  const selectedSkillId=skills.some(skill=>skill.id===storedSkillId)?storedSkillId:'';
  const currentSkill = skills.find((s) => s.id === selectedSkillId);
  const selectSkill=id=>{
    const skill=skills.find(item=>item.id===id);
    if(!skill)return;
    setState(s=>updateDirectorProject(s,project.id,{lastUsedSkillId:skill.id,lastUsedSkill:skill.name}));
    rememberPreference(`xz-last-used-skill:${accountId}`,skill.id);
  };

  const segments = React.useMemo(()=>parseDirectorScenes(episode.content,episodeNumber),[episode.content,episodeNumber]);
  // 快速模式自动选中第一个场景
  const currentScene = segments.some((scene) => scene.label === activeScene) ? activeScene : segments[0]?.label || null;
  const currentSceneContent = currentScene
    ? (sceneInputs[currentScene] !== undefined
      ? sceneInputs[currentScene]
      : (episode.quickSceneEdits?.[currentScene] ?? segments.find((s) => s.label === currentScene)?.content ?? ''))
    : '';
  const currentVision = currentScene ? getSceneVision(episode, currentScene) : '';
  const currentCreativeSceneContent=segments.find(scene=>scene.label===currentScene)?.content||'';
  const [settingsJson,setSettingsJson]=useRememberedState(`xz-director-quick-settings:${accountId}:${project.id}`,JSON.stringify({segmentationMode:'manual',maxDurationSeconds:30,pace:DEFAULT_DIRECTOR_PACE}));
  let quickSettings;try{quickSettings=JSON.parse(settingsJson);}catch{quickSettings={};}
  quickSettings={segmentationMode:quickSettings.segmentationMode==='auto'?'auto':'manual',maxDurationSeconds:normalizeVideoDurationLimit(quickSettings.maxDurationSeconds),pace:normalizeDirectorPace(quickSettings.pace,DEFAULT_DIRECTOR_PACE)};
  const [estimateProfileId,setEstimateProfileId]=useRememberedState(`xz-director-duration-model:${accountId}`,'');
  const calibration=React.useMemo(()=>{
    if(quickSettings.segmentationMode!=='auto')return null;
    return directorSceneCalibration(buildSceneSourceTape(currentSceneContent),quickSettings);
  },[currentSceneContent,quickSettings.segmentationMode,quickSettings.pace,quickSettings.maxDurationSeconds]);
  const [appliedCalibrationJson,setAppliedCalibrationJson]=useRememberedState(`xz-director-calibration:${accountId}:${project.id}`,'null');
  const appliedCalibration=React.useMemo(()=>{
    let saved;
    try{saved=JSON.parse(appliedCalibrationJson);}catch{return null;}
    if(!saved||saved.unroundedTotalEstimatedSeconds!==undefined)return saved;
    const referenceEpisode=project.episodes.find(row=>row.id===saved.episodeId);
    if(!referenceEpisode)return saved;
    const source=directorSceneInput(project,referenceEpisode,saved.sceneLabel);
    const reference=directorSceneCalibration(buildSceneSourceTape(source),{pace:saved.pace,maxDurationSeconds:45});
    if(!reference||reference.legacyTotalEstimatedSeconds!==saved.totalEstimatedSeconds||reference.legacyTimingScale!==saved.timingScale)return saved;
    const {unroundedTimingScale,unroundedTotalEstimatedSeconds}=reference;
    return {...saved,unroundedTimingScale,unroundedTotalEstimatedSeconds};
  },[appliedCalibrationJson,project]);
  const appliedPreview=directorBatchCalibration(appliedCalibration,quickSettings.maxDurationSeconds);
  const applyCalibration=()=>{
    if(!calibration||!currentScene)return;
    const {legacyTimingScale:timingScale,legacyTotalEstimatedSeconds:totalEstimatedSeconds,unroundedTimingScale,unroundedTotalEstimatedSeconds}=calibration;
    setAppliedCalibrationJson(JSON.stringify({sceneLabel:currentScene,episodeId:episode.id,episodeTitle:episode.title,
      pace:quickSettings.pace,timingScale,totalEstimatedSeconds,unroundedTimingScale,unroundedTotalEstimatedSeconds}));
  };
  const [sourceView,setSourceView]=useState('source');
  const manualOutputRevision=(episode.manualSceneReplies||[]).length;
  const savedReplies=currentManualSceneReplies(episode,currentScene);
  const activeRunId=episode.activeSceneGenerationRuns?.[currentScene]?.runId;
  const storedManualRuns=quickGeneration?.getSceneManualRuns?.(project.id,episode.id,currentScene)||[];
  const storedAutoRun=quickGeneration?.getSceneRun(project.id,episode.id,currentScene);
  const historyIds=(mode!=='quick'?[]:quickSettings.segmentationMode==='auto'?[storedAutoRun]:storedManualRuns.filter(r=>!activeRunId||r.id===activeRunId))
    .filter(r=>r?.storedSummary).map(r=>r.id).sort().join(',');
  const historyKey=JSON.stringify([accountId,project.id,episode.id,currentScene,historyIds]);
  const [historyDetails,setHistoryDetails]=useState(null);
  useEffect(()=>{
    if(!historyIds||!api.directorQuickLoadRun)return;
    let active=true;
    Promise.allSettled(historyIds.split(',').map(runId=>api.directorQuickLoadRun({runId}))).then(results=>{
      if(active)setHistoryDetails({key:historyKey,byId:new Map(results.filter(result=>result.status==='fulfilled'&&result.value).map(({value})=>[value.id,value]))});
    });
    return()=>{active=false;};
  },[api,historyKey,historyIds]);
  const details=historyDetails?.key===historyKey?historyDetails.byId:null;
  const sceneManualRuns=storedManualRuns.map(run=>details?.get(run.id)||run);
  const manualRun=sceneManualRuns.filter(r=>!activeRunId||r.id===activeRunId).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];
  const manualOutputs=[...savedReplies,...(sceneManualRuns.length?sceneManualRuns:quickGeneration?.runs||[]).filter(r=>r.kind==='manual-scene'&&(!activeRunId||r.id===activeRunId)&&r.snapshot.projectId===project.id&&r.snapshot.episodeId===episode.id&&r.snapshot.sceneLabel===currentScene&&(r.output||r.partialOutput)&&!savedReplies.some(reply=>reply.id===r.id)).map(r=>({id:r.id,output:r.output||r.partialOutput}))];
  const [autoError,setAutoError]=useState('');
  const [durationActionError,setDurationActionError]=useState('');
  const localRun=storedAutoRun?.storedSummary?details?.get(storedAutoRun.id):storedAutoRun;
  const savedPlan=episode.quickScenePlans?.find(p=>p.id===episode.activeQuickScenePlanIds?.[currentScene]);
  const autoRun=localRun&&(!activeRunId||localRun.id===activeRunId)?(localRun.durationRepair&&savedPlan&&localRun.plan?.id!==savedPlan.id?{...localRun,plan:savedPlan}:localRun):(savedPlan?{id:savedPlan.id,phase:'completed',plan:savedPlan,segmentDrafts:{}}:null);
  const autoBusy=isQuickRunActive(localRun);
  const batchBusy=quickGeneration?.isProjectBatchActive(project.id);
  const estimating=quickGeneration?.isProjectEstimating?.(project.id);
  const estimateStatus=quickGeneration?.getEstimateStatus?.(project.id);
  const sceneEstimateStatus=estimateStatus&&(!estimateStatus.episodeId||estimateStatus.episodeId===episode.id&&estimateStatus.sceneLabel===currentScene)?estimateStatus:null;
  const canEstimate=Boolean(quickGeneration?.estimateSaved&&(estimateProfileId||directorProfile)&&!estimating&&!batchBusy&&!autoBusy&&!isQuickRunActive(manualRun)&&!project.cloudLocked&&!project.cloudConflict&&project.canWrite!==false&&project.permissions?.canWrite!==false&&project.permissions?.canGenerate!==false);
  const reestimate=async(scope={})=>{
    setDurationActionError('');
    try{
      const result=await quickGeneration.estimateSaved({projectId:project.id,profileId:directorProfile?.id,estimateProfileId,...scope});
      if(result.total===0)setDurationActionError('当前范围没有可估时的提示词');
    }catch(error){setDurationActionError(error.message);}
  };
  const resegment=async()=>{
    if(!canResegment||!await confirmAction('将重新划分本场并调用模型生成提示词，可能产生费用。新稿成功保存前保留当前稿。',{title:'重分本场'}))return;
    setDurationActionError('');
    try{await quickGeneration.resegmentScene(project.id,localRun.id);}catch(error){setDurationActionError(error.message);}
  };
  const durationSummary=React.useMemo(()=>{
    const scenes=new Map();
    for(const ep of project.episodes||[])for(const prompt of ep.prompts||[]){
      const estimate=prompt.durationEstimate,sceneLabel=prompt.sceneLabel||String(prompt.label||'').split('-').slice(0,-1).join('-');
      if(!estimate||!sceneLabel||ep.activeSceneGenerationRuns?.[sceneLabel]?.runId&&ep.activeSceneGenerationRuns[sceneLabel].runId!==prompt.generationRunId)continue;
      const key=JSON.stringify([ep.id,sceneLabel]),summary=scenes.get(key)||{episodeId:ep.id,sceneLabel,overload:0,pending:0};
      if(estimate.status==='estimated'&&estimate.needsResegment)summary.overload++;
      if(estimate.status==='pending'&&prompt.generationComplete!==false)summary.pending++;
      if(summary.overload||summary.pending)scenes.set(key,summary);
    }
    return [...scenes.values()];
  },[project.episodes]);
  const autoStale=Boolean(autoRun?.plan&&(autoRun.plan.sourceSnapshot!==currentSceneContent||autoRun.plan.settingsHash!==directorSettingsHash({project,episode,maxDurationSeconds:quickSettings.maxDurationSeconds,pace:quickSettings.pace,timingScale:autoRun.plan.editorialBudget?.timingScale===undefined?undefined:calibration?.timingScale})));
  const autoSceneText=autoRun?.plan?renderNumberedScene(autoRun.plan,{sceneHeader:autoRun.plan.sceneHeader,sourceText:autoRun.plan.sourceText}):'';
  const runAutoScene=async()=>{
    setAutoError('');
    try{
      if(!quickGeneration||!directorProfile||!currentSkill)throw new Error('请先选择有效的模型和 Skill');
      if(isSceneRunning(currentScene))throw new Error('当前场景正在生成，请等待完成');
      await quickGeneration.startScene({project,episode,sceneLabel:currentScene,inputText:currentSceneContent,maxDurationSeconds:quickSettings.maxDurationSeconds,estimateProfileId,pace:quickSettings.pace,timingScale:calibration?.timingScale,skill:currentSkill,profile:directorProfile});
    }catch(e){setAutoError(e.message);}
  };
  const resumeAutoScene=async()=>{setAutoError('');try{await quickGeneration.resume(localRun.id,{profileId:directorProfile?.id});}catch(e){setAutoError(e.message);}};
  useEffect(()=>{setSourceView('source');setAutoError('');setDurationActionError('');},[currentScene,episode.id]);

  const saveSceneVision = (sceneLabel, content) => {
    setState((s) => updateDirectorEpisode(s, project.id, episode.id, current=>({
      sceneVisions: { ...(current.sceneVisions || {}), [sceneLabel]: content },
      status: content.trim() ? '导演构想中' : current.status,
    })));
  };

  // 运行 Skill 生成提示词（大模型先读取项目风格与画幅，再执行 Skill）
  const runSkill = async (inputText, title) => {
    if (!inputText?.trim() || directorJobs.get(jobKey('whole'))?.status === 'running' || !currentSkill) return;
    setRunning(true);
    try {
      const skillId = currentSkill?.id;
      if (skillId) rememberPreference(`xz-last-used-skill:${accountId}`,skillId);
      const preamble = buildProjectPreamble(project);
      const finalInput = preamble ? `${preamble}\n\n${inputText}` : inputText;
      const result = await executeSkillWithAi({ api, state, profile:directorProfile||{}, skillId, input: finalInput, assistantRole: '行舟影视导演提示词助手' });
      const outputParts = splitNumberedPromptOutput(result.output);
      const newPrompts = outputParts.map((part, i) => ({
        id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        label: `${episodeNumber}-${part.label}`,
        content: part.content,
        promptEditionId:directorEditionKey(project),
        skill: currentSkill?.name || '',
        generationMode: 'quick',
        createdAt: new Date().toISOString(),
      }));
      // 在 setState 回调中基于最新状态追加，避免并发生成/云端轮询相互覆盖
      setState((s) => appendDirectorPromptHistory(appendDirectorEpisodePrompts(s, project.id, episode.id, newPrompts, {
        status: '已生成提示词',
      }), project.id, newPrompts));
    } catch (e) {
      directorJobs.finish(jobKey('whole'),e.message || '生成失败');
      console.error('Skill 运行失败:', e);
    } finally {
      setRunning(false);
    }
  };

  const runCreativeScene = async (sceneLabel) => {
    if (batchBusy || isSceneRunning(sceneLabel) || isQuickRunActive(quickGeneration?.getSceneRun(project.id,episode.id,sceneLabel)) || !currentSkill || !directorProfile) return;
    const scene = segments.find((item) => item.label === sceneLabel);
    const vision = getSceneVision(episode, sceneLabel);
    // 创造模式读取原始整场剧本（拍什么），结合本场导演构想（怎么拍）。
    if (!scene?.content?.trim() || !vision.trim()) return;
    markSceneRunning(sceneLabel, true);
    try {
      if (currentSkill.id) rememberPreference(`xz-last-used-skill:${accountId}`,currentSkill.id);
      const preamble = buildProjectPreamble(project);
      const sourceText = buildCreativeSceneSubmission({sceneLabel,sceneText:scene.content,vision,preamble});
      const result = await executeSkillWithAi({ api, state, profile:directorProfile||{}, skillId: currentSkill.id, input: sourceText, assistantRole: '行舟影视导演提示词助手' });
      const outputParts = splitNumberedPromptOutput(result.output);
      if(!outputParts.length)throw Error('模型未返回有效提示词，请检查所选模型后重试；原剧本和导演构想已保留');
      const newPrompts = buildScenePromptRecords({
        sceneLabel,
        parts: outputParts,
        generationMode: 'creative',
        existing: episode.prompts || [],
        skill: currentSkill?.name || '',
        sourceText,
      }).map(prompt=>({...prompt,promptEditionId:directorEditionKey(project),profileId:directorProfile?.id,profileHash:sha256Text(JSON.stringify(publicModelConfiguration(directorProfile)))}));
      setState((s) => appendDirectorPromptHistory(appendDirectorEpisodePrompts(s, project.id, episode.id, newPrompts, {
        status: '已生成提示词',
        lastUsedSkill: currentSkill?.name || '',
      }), project.id, newPrompts));
    } catch (error) {
      directorJobs.finish(jobKey(sceneLabel),error.message || '生成失败');
      console.error('创造模式运行失败:', error);
    } finally {
      markSceneRunning(sceneLabel, false);
    }
  };

  // 快速模式：保存当前场景编辑并运行 Skill（同样先读取项目风格与画幅）
  const runQuickScene = async (sceneLabel) => {
    if (batchBusy || isSceneRunning(sceneLabel) || !currentSkill) return;
    const inputText = sceneInputs[sceneLabel] !== undefined
      ? sceneInputs[sceneLabel]
      : (episode.quickSceneEdits?.[sceneLabel] ?? segments.find((s) => s.label === sceneLabel)?.content);
    if (!inputText?.trim()) return;
    markSceneRunning(sceneLabel, true);
    try {
      const skillId = currentSkill?.id;
      if (skillId) rememberPreference(`xz-last-used-skill:${accountId}`,skillId);
      if(!quickGeneration?.startManualScene)throw new Error('生成服务尚未就绪，请稍后重试');
      const result=await quickGeneration.startManualScene({project,episode,sceneLabel,inputText,skill:currentSkill,profile:directorProfile,estimateProfileId,maxDurationSeconds:quickSettings.maxDurationSeconds});
      if(result.phase!=='completed')throw new Error(result.errors?.map(e=>e.message).join('；')||'本场尚未完成，已返回内容已保留');
    } catch (e) {
      directorJobs.finish(jobKey(sceneLabel),e.message || '生成失败');
      console.error('快速模式运行失败:', e);
    } finally {
      markSceneRunning(sceneLabel, false);
    }
  };

  const handleSavePrompt = useCallback((promptId) => {
    setState((s) => deleteDirectorPromptsEverywhere(s, project.id, [promptId]));
  },[setState,project.id]);

  const handleEditPrompt = useCallback((promptId, content) => {
    setState((s) => updateDirectorPromptEverywhere(s, project.id, promptId, {
      content: content.trim(),
      editedAt: new Date().toISOString(),
    }));
  },[setState,project.id]);

  // 获取当前选中场景的已生成提示词
  const scenePrompts = currentScene ? promptsForScene(savedPrompts, currentScene).filter(p=>!activeRunId||p.generationRunId===activeRunId) : [];
  const pendingDurationCount=scenePrompts.filter(prompt=>prompt.durationEstimate?.status==='pending'&&prompt.generationComplete!==false).length;
  const hasOverload=scenePrompts.some(prompt=>prompt.durationEstimate?.status==='estimated'&&prompt.durationEstimate.needsResegment);
  const canResegment=Boolean(hasOverload&&quickSettings.segmentationMode==='auto'&&quickGeneration?.resegmentScene&&localRun?.phase==='completed'&&!localRun.durationRepair&&
    !batchBusy&&!estimating&&!project.cloudLocked&&!project.cloudConflict&&project.canWrite!==false&&project.permissions?.canWrite!==false&&project.permissions?.canGenerate!==false);
  const creativeScenePrompts = currentScene ? creativePromptsForScene(savedPrompts, currentScene) : [];
  const togglePromptSelection = (promptId) => setSelectedPromptIds((current) => {
    const next = new Set(current);
    if (next.has(promptId)) next.delete(promptId); else next.add(promptId);
    return next;
  });
  const closePromptSelection = () => { setPromptSelectionOpen(false); setSelectedPromptIds(new Set()); };
  useEffect(() => {
    setPromptSelectionOpen(false);
    setSelectedPromptIds(new Set());
    setBulkDeleteOpen(false);
  }, [episode.id, currentScene, mode]);
  const confirmBulkDelete = () => {
    setState((s) => deleteDirectorPromptsEverywhere(s, project.id, [...selectedPromptIds]));
    setBulkDeleteOpen(false);
    closePromptSelection();
  };

  const buildAiContextForEpisode = () => {
    const prompts = episode.prompts || [];
    const promptsText = prompts.map((p) => `【${p.label}】\n${p.content}`).join('\n\n');
    return {
      name: `${project.name} - ${episode.title}`,
      content: `项目：《${project.name}》\n分集：${episode.title}\n\n剧本内容：\n${episode.content}\n\n已生成提示词：\n${promptsText}`,
    };
  };

  return (
    <main className="director-stage">
      {runningScenes.size>0&&<div className="collab-notice" role="status">本集有 {runningScenes.size} 个任务正在生成，切换分集或工作台后会继续，结果自动保存。</div>}
      {generationErrors.map(([key,job])=><div key={key} className="collab-error" role="alert">{key.slice(jobPrefix.length+1)}：{job.error}</div>)}
      {/* 头部 */}
      <header className="director-workspace-header">
        <p className="director-episode-caption">导演项目 · {episode.title}</p>
        <div className="director-workspace-toolbar">
          <div className="mode-switch" aria-label="导演模式">
            <button
              className={mode === 'creative' ? 'active' : ''}
              onClick={() => setMode('creative')}
            >
              创造模式
            </button>
            <button
              className={mode === 'quick' ? 'active' : ''}
              onClick={() => setMode('quick')}
            >
              快速模式
            </button>
            <button
              className={mode === 'history' ? 'active' : ''}
              onClick={() => setMode('history')}
            >
              历史提示词
            </button>
          </div>
          <DirectorPromptEditionControl project={project} disabled={Boolean(project.cloudLocked||project.cloudConflict)||project.canWrite===false||quickGeneration?.isProjectBatchActive(project.id)||quickGeneration?.runs.some(r=>r.snapshot.projectId===project.id&&isQuickRunActive(r))||runningScenes.size>0} onCreate={name=>changeEdition(p=>newDirectorPromptEdition(p,name))} onSwitch={id=>changeEdition(p=>switchDirectorPromptEdition(p,id))} onRename={(id,name)=>changeEdition(p=>renameDirectorPromptEdition(p,id,name))}/>
          <div className="editor-head-actions">
            {project.cloudProjectId && <button className="secondary director-cloud-refresh" onClick={onRefreshCloud} disabled={refreshingCloud}><RefreshCw size={15} className={refreshingCloud ? 'spin' : ''}/> {refreshingCloud ? '刷新中…' : '刷新云端'}</button>}
            {project.cloudProjectId&&<><button className="primary" disabled={uploadingCloud||project.cloudLocked} onClick={onUploadCloud}><Upload size={15}/>{uploadingCloud?'上传中…':project.cloudLive?'保存协作版本':'上传云端'}</button><button className="secondary" onClick={onVersions}>协作版本</button></>}
          <button
            className="secondary ai-button"
            onClick={() => onAttach?.(buildAiContextForEpisode())}
          >
            <Bot size={17} /> 添加到 AI 对话
          </button>
          </div>
        </div>
      </header>
      <DirectorCloudNotice notice={cloudRefreshNotice}/>

      <section className="director-config-rack" aria-label="提示词模型与项目设定">
      <div className={`director-config-model-row${mode==='quick'?' director-config-model-row--with-duration':''}`}>
      <ModelSelect profiles={state.apiProfiles||[]} value={directorModelId} onChange={setDirectorModelId} label="本集提示词模型"/>
      {mode==='quick'&&<><label className="window-model-select">估时模型<select aria-label="估时模型" value={estimateProfileId} disabled={estimating||batchBusy||autoBusy||isQuickRunActive(manualRun)} onChange={event=>setEstimateProfileId(event.target.value)}><option value="">跟随当前模型</option>{estimateProfileId&&!(state.apiProfiles||[]).some(profile=>profile.id===estimateProfileId)&&<option value={estimateProfileId}>接口已移除，请重新选择</option>}{(state.apiProfiles||[]).map(profile=><option key={profile.id} value={profile.id}>{profile.name} · {profile.model}</option>)}</select></label>
      <DirectorBatchPanel key={`${accountId}:${project.id}:${quickSettings.segmentationMode}`} project={project} accountId={accountId} skill={currentSkill} profile={directorProfile} estimateProfileId={estimateProfileId} durationSummary={durationSummary} onEstimatePending={()=>void reestimate({onlyPending:true})} estimateBusy={estimating} estimateStatus={estimateStatus} maxDurationSeconds={quickSettings.maxDurationSeconds} pace={quickSettings.pace} calibration={appliedCalibration} segmentationMode={quickSettings.segmentationMode} quickGeneration={quickGeneration} disabled={Boolean(project.cloudLocked||project.cloudConflict)||project.canWrite===false||project.permissions?.canWrite===false||project.permissions?.canGenerate===false} sceneBusy={estimating||quickGeneration?.runs.some(r=>r.snapshot.projectId===project.id&&isQuickRunActive(r))||directorJobs.entries().some(([key,job])=>key.startsWith(JSON.stringify([accountId,project.id]).slice(0,-1)+',')&&job.status==='running')} onJump={(episodeId,sceneLabel)=>{if(episodeId===episode.id)setActiveScene(sceneLabel);else onJumpToScene?.(episodeId,sceneLabel);}}/></>}
      </div>
      {/* 项目设定功能区：风格与画幅（创造/快速模式共用，运行 Skill 前优先注入给大模型） */}
      <div className="project-style-bar">
        <div className="style-bar-label"><Film size={15} /> 项目设定</div>
        <div className="style-bar-group">
          <span>风格</span>
          {PROJECT_STYLES.map((s) => (
            <button
              key={s}
              className={`style-chip ${displayProjectStyle(project.style) === s ? 'active' : ''}`}
              aria-pressed={displayProjectStyle(project.style) === s}
              onClick={() => setState((st) => setDirectorProjectStyle(st, project.id, displayProjectStyle(project.style) === s ? '' : s))}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="style-bar-group">
          <span>画幅</span>
          {PROJECT_RATIOS.map((r) => (
            <button
              key={r}
              className={`style-chip ${(project.aspectRatio || '') === r ? 'active' : ''}`}
              aria-pressed={(project.aspectRatio || '') === r}
              onClick={() => setState((st) => setDirectorProjectRatio(st, project.id, project.aspectRatio === r ? '' : r))}
            >
              {r}
            </button>
          ))}
        </div>

      </div>
      </section>

      {/* 创造模式：逐场景阅读剧本、记录导演构想，再生成提示词 */}
      {mode === 'creative' && (
        <div className="creative-mode-container">
          <nav className="creative-scene-rail">
            <div className="creative-panel-title">本集场景</div>
            {segments.map((seg) => (
              <button key={seg.label} className={currentScene === seg.label ? 'active' : ''} onClick={() => setActiveScene(seg.label)}>
                <strong>场景 {seg.label}</strong>
                <small>{seg.content.split('\n').filter(Boolean).slice(0, 2).join(' · ').slice(0, 62)}</small>
                {getSceneVision(episode, seg.label) && <span>已有导演构想</span>}
              </button>
            ))}
          </nav>

          <section className="creative-scene-workspace">
            <div className="creative-dual-panels">
              <article className="creative-script-panel">
                <div className="creative-panel-title"><BookOpen size={16}/> 场景 {currentScene} · 剧本内容 <span className="readonly-badge">只读</span></div>
                <FormattedEditor className="director-script-body" value={currentCreativeSceneContent} readOnly aria-label="当前场景剧本内容" />
              </article>
              <article className="creative-vision-panel">
                <div className="creative-panel-title"><Sparkles size={16}/> 场景 {currentScene} · 导演构想</div>
                <textarea
                  value={currentVision}
                  onChange={(event) => saveSceneVision(currentScene, event.target.value)}
                  aria-label="导演构想"
                  placeholder={'阅读左侧剧本，在这里记录脑海中的画面。\n\n光影：\n运镜：\n人物动作：\n拍摄角度：\n构图：\n色彩与氛围：\n节奏与转场：'}
                />

              </article>
            </div>
            <div className="creative-generation-controls">
              <label className="mode-skill-picker">
                <Sparkles size={16}/><span>选择 Skill</span>
                <select value={selectedSkillId} onChange={(event) => selectSkill(event.target.value)}>
                  {!currentSkill&&<option value="" disabled>请选择 Skill</option>}
                  {skills.map((skill) => <option key={skill.id} value={skill.id}>{skill.name}</option>)}
                </select>
                {currentSkill && <small className="skill-file-count">{isProtectedSkill(currentSkill)?'自带规则已启用':`完整 Skill · ${buildSkillManifest(currentSkill).totalFiles} 个文件已附上`}</small>}
              </label>
              <button className="primary" onClick={() => runCreativeScene(currentScene)} disabled={isSceneRunning(currentScene) || !currentCreativeSceneContent.trim() || !currentVision.trim() || !currentSkill || !directorProfile}>
                <Sparkles size={16}/> {isSceneRunning(currentScene) ? '生成中…' : `生成场景 ${currentScene} 提示词`}
              </button>
            </div>
            <section className="creative-prompt-results">
              <div className="prompt-list-title"><Save size={16}/> 场景 {currentScene} · 创造模式提示词（{creativeScenePrompts.length} 条）</div>
              {creativeScenePrompts.length ? <div className="director-prompt-grid">{creativeScenePrompts.map((prompt, i) => <PromptCard key={prompt.id} prompt={prompt} index={i} onDelete={handleSavePrompt} onEdit={handleEditPrompt}/>)}</div> : (
                <div className="no-prompts"><Bot size={30}/><p>填写导演构想并运行 Skill，生成结果会按 {currentScene}-1、{currentScene}-2… 命名。</p></div>
              )}
            </section>
          </section>
        </div>
      )}

      {/* 快速模式：场景导航下方，原文与提示词使用等高双栏。 */}
      {mode === 'quick' && (
        <div className="quick-mode-container">
          {/* 左栏：场景列表 */}
          <nav className="quick-scene-rail">
            <div className="quick-scene-rail-title">本集场景 <span>{segments.length} 场</span></div>
            <div className="director-scene-strip">
            {segments.map((seg) => (
              <button
                key={seg.label}
                className={`quick-scene-item ${currentScene === seg.label ? 'active' : ''}`}
                onClick={() => setActiveScene(seg.label)}
              >
                <span className="scene-item-label">场景 {seg.label}</span>
                <small>{seg.content.split('\n').filter(line => line.trim() && !/^【[^】]+】$/.test(line.trim())).slice(0, 2).join(' · ').slice(0, 56) || seg.content.slice(0, 56)}{seg.content.length > 56 ? '…' : ''}</small>
              </button>
            ))}
            {segments.length === 0 && (
              <div className="quick-scene-empty">未检测到 (1)(2) 分段标记</div>
            )}
            </div>
          </nav>

          {/* 中栏：选中场景的可编辑卡片 */}
          <section className="quick-scene-editor">
            {currentScene ? (
              <div className="quick-scene-card">
                <div className="quick-scene-card-head">
                  <span className="scene-card-badge">场景 {currentScene}</span>
                  <DirectorQuickControls settings={quickSettings} disabled={autoBusy||batchBusy||estimating||isSceneRunning(currentScene)} onSettingsChange={value=>{setSettingsJson(JSON.stringify(value));setSourceView('source');}} />
                  <div className="quick-generation-controls">
                    <label className="mode-skill-picker compact">
                      <span>Skill</span>
                      <select value={selectedSkillId} onChange={(event) => selectSkill(event.target.value)}>
                        {!currentSkill&&<option value="" disabled>请选择 Skill</option>}
                        {skills.map((skill) => <option key={skill.id} value={skill.id}>{skill.name}</option>)}
                      </select>
                      {currentSkill && <small className="skill-file-count">{isProtectedSkill(currentSkill)?'自带规则已启用':`完整 Skill · ${buildSkillManifest(currentSkill).totalFiles} 个文件已附上`}</small>}
                    </label>
                    <button
                      className="primary compact"
                      onClick={() => quickSettings.segmentationMode==='auto'?runAutoScene():runQuickScene(currentScene)}
                      disabled={isSceneRunning(currentScene) || autoBusy || batchBusy || estimating || !currentSceneContent?.trim() || !currentSkill || Boolean(project.cloudLocked)}
                    >
                      <Sparkles size={14} /> {isSceneRunning(currentScene)||autoBusy ? '生成中…' : '生成'}
                    </button>
                  </div>
                </div>
                {quickSettings.segmentationMode==='auto'&&<DirectorQuickProgress run={autoRun} sceneText={currentSceneContent} maxDurationSeconds={quickSettings.maxDurationSeconds} pace={quickSettings.pace} calibration={calibration} applied={appliedCalibration?.episodeId===episode.id&&appliedCalibration?.sceneLabel===currentScene&&appliedCalibration?.pace===quickSettings.pace&&appliedPreview?.timingScale===calibration?.timingScale&&appliedPreview?.totalEstimatedSeconds===calibration?.totalEstimatedSeconds} onApply={applyCalibration} onStop={()=>quickGeneration.stop(localRun.id).catch(e=>setAutoError(e.message))} onResume={resumeAutoScene} sourceView={sourceView} onSourceViewChange={setSourceView} stale={autoStale} error={autoError||quickGeneration?.restoreError} />}
                {quickSettings.segmentationMode==='manual'&&manualOutputs.length>0&&<details className="quick-draft-preview quick-manual-replies" key={`${currentScene}:${manualOutputRevision}`}><summary>查看已保存的整场原始回包（{manualOutputs.length} 次）</summary>{manualOutputs.map((reply,index)=><FormattedText key={index} text={reply.output}/>)}</details>}
                {quickSettings.segmentationMode==='manual'&&manualRun&&<div className="quick-run-status" role="status"><span>本轮 {manualRun.prompts?.length||0}/{manualRun.expectedLabels?.length||0} 条 · {({generating:'生成中',auditing:'Agent逐段复核中',estimating:'精准估时中','ready-to-commit':'保存中',completed:'已完成',paused:'已暂停',failed:'已中断，正文保留','needs-review':'复核需处理',stale:'原文或批次已变化'})[manualRun.phase]||manualRun.phase}</span>{isQuickRunActive(manualRun)?<button onClick={()=>quickGeneration.stopManualScene?.(manualRun.id)}>停止</button>:['paused','failed'].includes(manualRun.phase)?<button onClick={()=>quickGeneration.resumeManualScene?.(manualRun.id).catch(e=>setAutoError(e.message))}>继续未完成部分</button>:null}</div>}
                {quickSettings.segmentationMode==='manual'&&autoError&&<p role="alert" className="quick-run-warning">{autoError}</p>}
                <FormattedEditor
                  key={episode.id+currentScene+sourceView} commitDelay={1200}
                  className="quick-scene-textarea director-script-body"
                  value={quickSettings.segmentationMode==='auto'&&sourceView==='plan'?autoSceneText:currentSceneContent}
                  readOnly={Boolean(project.cloudLocked)||(quickSettings.segmentationMode==='auto'&&sourceView==='plan')}
                  onChange={(e) => saveQuickScene(currentScene, e.target.value)}
                  placeholder={`编辑场景 ${currentScene} 的剧本内容……`}
                />
                <div className="quick-scene-info">
                  <small>{quickSettings.segmentationMode==='auto'?'原文修改自动保存 · 自动分段稿另存，建议时长按内容估算。':'修改自动保存 · 切换场景或功能区后继续编辑。可用（1）（2）（3）划分提示词。'}</small>
                </div>
              </div>
            ) : (
              <div className="quick-scene-empty">
                <p>请从左侧选择一个场景</p>
              </div>
            )}
          </section>

          {/* 右栏：当前场景生成的提示词结果 */}
          <section className="quick-scene-prompts">
            <div className="quick-scene-prompts-title">
              <span className="director-duration-heading"><Sparkles size={15}/><span>{currentScene ? `场景 ${currentScene} 提示词` : '提示词结果'}</span></span>
              {scenePrompts.length>0&&quickGeneration?.estimateSaved&&<div className="director-duration-actions">
                {estimating?<><span role="status" className="director-duration-progress" title={sceneEstimateStatus?.retryId?`正在补试 ${sceneEstimateStatus.retryId}`:undefined}>{sceneEstimateStatus?`估时 ${sceneEstimateStatus.succeeded+sceneEstimateStatus.failed}/${sceneEstimateStatus.total}`:'估时中…'}</span><button type="button" className="ghost" onClick={()=>quickGeneration.cancelEstimate(project.id)}>取消估时</button></>:<>
                  <button type="button" className="secondary director-duration-reestimate" disabled={!canEstimate} onClick={()=>void reestimate({episodeId:episode.id,sceneLabel:currentScene,maxDurationSeconds:quickSettings.maxDurationSeconds})}>重估时长</button>
                  {pendingDurationCount>0&&<button type="button" className="primary director-duration-retry" disabled={!canEstimate} onClick={()=>void reestimate({episodeId:episode.id,sceneLabel:currentScene,onlyPending:true})}>仅补跑未估时</button>}
                </>}
              </div>}
            </div>
            {durationActionError&&<p className="director-duration-result prompt-audit-warning" role="alert">{durationActionError}</p>}
            {!durationActionError&&sceneEstimateStatus&&!sceneEstimateStatus.running&&<small role="status" className="director-duration-result">{sceneEstimateStatus.cancelled?'已取消':'估时完成'} · 成功 {sceneEstimateStatus.succeeded} 条 · 失败 {sceneEstimateStatus.failed} 条{sceneEstimateStatus.total>sceneEstimateStatus.succeeded+sceneEstimateStatus.failed?` · 未处理 ${sceneEstimateStatus.total-sceneEstimateStatus.succeeded-sceneEstimateStatus.failed} 条`:''}</small>}
            {scenePrompts.length > 0 && <div className="prompt-locator-toolbar"><nav className="prompt-locator" aria-label="提示词快速定位">{scenePrompts.map((prompt, index) => <button key={prompt.id} onClick={() => promptCardRefs.current[prompt.id]?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{index + 1}</button>)}</nav><div className="prompt-bulk-actions">{canResegment&&<button type="button" className="secondary director-duration-reestimate" onClick={()=>void resegment()}>重分本场</button>}{promptSelectionOpen ? <><button className="ghost" onClick={() => setSelectedPromptIds(new Set(scenePrompts.map((prompt) => prompt.id)))}>全选</button><button className="danger" disabled={!selectedPromptIds.size} onClick={() => setBulkDeleteOpen(true)}>删除选中（{selectedPromptIds.size}）</button><button className="ghost" onClick={closePromptSelection}>取消</button></> : <button className="ghost" onClick={() => setPromptSelectionOpen(true)}><Trash2 size={14}/>选择删除</button>}</div></div>}
            {scenePrompts.length > 0 ? (
              <div className="prompt-list compact">
                {scenePrompts.map((prompt, i) => (
                  <div key={prompt.id} className={`prompt-select-wrapper${selectedPromptIds.has(prompt.id) ? ' selected' : ''}`} ref={(node) => { if (node) promptCardRefs.current[prompt.id] = node; else delete promptCardRefs.current[prompt.id]; }}>{promptSelectionOpen && <label className="prompt-select-check"><input type="checkbox" checked={selectedPromptIds.has(prompt.id)} onChange={() => togglePromptSelection(prompt.id)}/>选择 {prompt.label}</label>}<PromptCard prompt={prompt} index={i} onDelete={handleSavePrompt} onEdit={handleEditPrompt} onReestimate={canEstimate&&prompt.generationComplete!==false?()=>void reestimate({episodeId:episode.id,sceneLabel:currentScene,promptId:prompt.id}):undefined} /></div>
                ))}
              </div>
            ) : (
              <div className="no-prompts compact" role="status">
                <Bot size={24} />
                <p>{isQuickRunActive(manualRun)||autoBusy?'正在生成本轮提示词…':activeRunId?'本轮暂无提示词。':'选择 Skill 并生成提示词。'}</p>
              </div>
            )}
            {scenePrompts.length>0&&<div className="quick-prompts-info"><small>已保存 {scenePrompts.length} 条提示词</small></div>}
          </section>
        </div>
      )}
      <DeleteConfirm open={bulkDeleteOpen} title="删除选中的提示词" name={`${selectedPromptIds.size} 条提示词`} detail="确定后会从当前导演项目中删除所选提示词，此操作无法恢复。" onCancel={() => setBulkDeleteOpen(false)} onConfirm={confirmBulkDelete}/>

      {/* 历史提示词：项目级永久保留，按集数分卡片，可导出文档 */}
      {mode === 'history' && (
        <PromptHistoryPanel project={project} api={api} onDeletePrompt={handleSavePrompt} onDeletePrompts={ids=>setState(s=>deleteDirectorPromptsEverywhere(s,project.id,ids))} onEditPrompt={handleEditPrompt} />
      )}
    </main>
  );
}

/* ================================================================
 * PromptHistoryPanel - 历史提示词（项目级，永不因剧本变动丢失）
 * ================================================================ */
function PromptHistoryPanel({ project, api, onDeletePrompt, onDeletePrompts, onEditPrompt }) {
  const [openGroup, setOpenGroup] = useState(null);
  const [exportNotice, setExportNotice] = useState('');
  const [exportMode, setExportMode] = useState(false); // 选集导出模式
  const [selectedKeys, setSelectedKeys] = useState(() => new Set());
  const [deleteTarget, setDeleteTarget] = useState(null);
  const allPrompts=React.useMemo(()=>directorEditionHistory(project,collectDirectorPromptHistory(project)),[project]);
  const groups=React.useMemo(()=>groupDirectorPromptHistory(allPrompts),[allPrompts]);
  const activeGroup = groups.find((group) => group.key === openGroup);

  const notice = (message) => { setExportNotice(message); setTimeout(() => setExportNotice(''), 5000); };
  const groupTitle = (group) => group.key === '未编号' ? '未编号提示词' : `第${group.key}集提示词`;
  const toggleKey = (key) => setSelectedKeys((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const pickedGroups = groups.filter((group) => selectedKeys.has(group.key));

  useEffect(()=>{setDeleteTarget(null);setOpenGroup(null);setExportMode(false);setSelectedKeys(new Set());},[project.id]);
  const requestDelete = (group) => setDeleteTarget({
    projectId: project.id,
    title: group ? '删除本集历史提示词' : '删除全部历史提示词',
    name: group ? groupTitle(group) : `《${project.name}》全部历史提示词`,
    ids: (group ? group.prompts : allPrompts).map(prompt=>prompt.id),
  });
  const confirmDelete = () => {
    if(!deleteTarget || deleteTarget.projectId!==project.id)return;
    onDeletePrompts(deleteTarget.ids);
    setDeleteTarget(null);
    setOpenGroup(null);
    setSelectedKeys(new Set());
    notice(`已删除 ${deleteTarget.ids.length} 条历史提示词`);
  };

  // 全部导出为一个文档
  const exportAllSingle = async () => {
    try {
      const saved = await api.saveTxt?.({ name: `《${project.name}》提示词全集`, content: buildPromptHistoryExport(project) });
      notice(saved ? `已导出：${saved}` : '');
    } catch (e) { notice(`导出失败：${e.message}`); }
  };
  // 全部导出：每集一个文档，放进同一个文件夹
  const exportAllSplit = async () => {
    try {
      const files = groups.map((group) => ({ name: groupTitle(group), content: buildPromptGroupExport(project, group) }));
      const dir = await api.saveTxtBatch?.({ folderName: `《${project.name}》提示词`, files });
      notice(dir ? `已导出 ${files.length} 个文档到：${dir}` : '');
    } catch (e) { notice(`导出失败：${e.message}`); }
  };
  // 选中的集数：每集一个文档，放进同一个文件夹
  const exportPickedSplit = async () => {
    if (!pickedGroups.length) return;
    try {
      const files = pickedGroups.map((group) => ({ name: groupTitle(group), content: buildPromptGroupExport(project, group) }));
      const dir = await api.saveTxtBatch?.({ folderName: `《${project.name}》提示词选集`, files });
      if (dir) { notice(`已导出 ${files.length} 个文档到：${dir}`); setExportMode(false); setSelectedKeys(new Set()); }
    } catch (e) { notice(`导出失败：${e.message}`); }
  };
  // 选中的集数：汇总为一个文档
  const exportPickedMerged = async () => {
    if (!pickedGroups.length) return;
    try {
      const content = [`《${project.name}》提示词选集`, '', ...pickedGroups.map((group) => buildPromptGroupExport(project, group))].join('\n');
      const saved = await api.saveTxt?.({ name: `《${project.name}》提示词选集`, content });
      if (saved) { notice(`已导出：${saved}`); setExportMode(false); setSelectedKeys(new Set()); }
    } catch (e) { notice(`导出失败：${e.message}`); }
  };

  return (
    <div className="prompt-history-container">
      <div className="prompt-history-toolbar">
        <div className="prompt-history-title"><Save size={16}/> 历史提示词 · {allPrompts.length} 条</div>
        <div className="prompt-history-export-actions">
          <button className="prompt-history-clear" aria-label="删除全部历史提示词" title="删除全部历史提示词" disabled={!allPrompts.length} onClick={()=>requestDelete(null)}><Trash2 size={14}/> 删除全部</button>
          {exportMode ? (
            <>
              <button className="ghost" onClick={() => setSelectedKeys(new Set(groups.map((group) => group.key)))}>全选</button>
              <button className="secondary" onClick={exportPickedSplit} disabled={!pickedGroups.length}><Upload size={14}/> 分开导出（{pickedGroups.length}）</button>
              <button className="secondary" onClick={exportPickedMerged} disabled={!pickedGroups.length}><Upload size={14}/> 汇总一个文档</button>
              <button className="ghost" onClick={() => { setExportMode(false); setSelectedKeys(new Set()); }}>取消</button>
            </>
          ) : (
            <>
              <button className="secondary" onClick={() => setExportMode(true)} disabled={!allPrompts.length}><Check size={14}/> 选集导出</button>
              <button className="secondary" onClick={exportAllSplit} disabled={!allPrompts.length}><Upload size={14}/> 全部分开导出</button>
              <button className="secondary" onClick={exportAllSingle} disabled={!allPrompts.length}><Upload size={14}/> 全部汇总导出</button>
            </>
          )}
        </div>
      </div>
      {exportNotice && <div className="collab-notice">{exportNotice}</div>}
      {!allPrompts.length && <div className="no-prompts"><Bot size={30}/><p>项目还没有生成过提示词。生成后会自动记录到这里。</p></div>}
      {!activeGroup && (
        <div className="prompt-history-grid">
          {groups.map((group) => (
            <article key={group.key} className={`prompt-history-card${exportMode && selectedKeys.has(group.key) ? ' selected' : ''}`}>
              <button className="prompt-history-open" aria-label={exportMode ? `选择${groupTitle(group)}` : `查看${groupTitle(group)}`} onClick={() => exportMode ? toggleKey(group.key) : setOpenGroup(group.key)}>
              {exportMode && <span className="prompt-history-check">{selectedKeys.has(group.key) ? '✓ 已选' : '点击选择'}</span>}
              <strong>{group.key === '未编号' ? '未编号' : `第 ${group.key} 集`}</strong>
              <span>{group.prompts.length} 条提示词</span>
              <small>{group.prompts.slice(0, 3).map((prompt) => prompt.label).join('、')}{group.prompts.length > 3 ? '…' : ''}</small>
              </button>
              <button className="prompt-history-delete" aria-label={`删除${groupTitle(group)}`} title={`删除${groupTitle(group)}`} onClick={()=>requestDelete(group)}><Trash2 size={15}/></button>
            </article>
          ))}
        </div>
      )}
      {activeGroup && !exportMode && (
        <div className="prompt-history-detail">
          <div className="prompt-history-detail-head">
            <button className="ghost" onClick={() => setOpenGroup(null)}><ArrowLeft size={15}/> 返回全部集数</button>
            <span>{activeGroup.key === '未编号' ? '未编号提示词' : `第 ${activeGroup.key} 集提示词`}（{activeGroup.prompts.length} 条）</span>
            <button className="ghost danger" onClick={()=>requestDelete(activeGroup)}><Trash2 size={14}/> 删除本集历史提示词</button>
          </div>
          <div className="prompt-list director-prompt-grid">
            {activeGroup.prompts.map((prompt, i) => (
              <PromptCard key={prompt.id} prompt={prompt} index={i} onDelete={onDeletePrompt} onEdit={onEditPrompt}/>
            ))}
          </div>
        </div>
      )}
      <DeleteConfirm open={Boolean(deleteTarget)&&deleteTarget.projectId===project.id} title={deleteTarget?.title} name={`${deleteTarget?.name||''}（${deleteTarget?.ids.length||0} 条）`} detail="确认后会删除这些历史提示词，并同步移除分集中的对应提示词。剧本正文、分集和已生成的图片、视频文件保留。此操作无法恢复。" onCancel={()=>setDeleteTarget(null)} onConfirm={confirmDelete}/>
    </div>
  );
}

function SettingEditor({ project, episode, setState }) {
  const [draft, setDraft] = useState(episode.content || '');
  React.useEffect(() => setDraft(episode.content || ''), [episode.id, episode.content]);
  const save = () => setState((state) => updateDirectorProject(state, project.id, {
    masterScript: replaceMasterSetting(project.masterScript || '', draft),
    episodes: (project.episodes || []).map((item) => item.id === episode.id ? { ...item, content: draft, kind: 'setting', status: draft.trim() ? '已保存设定' : '设定为空' } : item),
  }));
  return <main className="director-stage setting-editor"><header><div><span>导演项目 · 剧本前置资料</span><h1>设定和小传</h1></div><button className="primary" onClick={save}><Save size={16}/> 保存设定</button></header><textarea value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="剧本第一集之前没有内容时，这里保持为空。" /></main>;
}

/* ================================================================
 * DirectorWorkspace - 主组件
 * ================================================================ */
const subscribeNothing=()=>()=>{};
const initialProgressRevision=()=>0;
export function DirectorWorkspace({ state, setState, api, onAttach, accountId = 'local', quickGeneration, active = true }) {
  useSyncExternalStore(active?quickGeneration?.subscribe||subscribeNothing:subscribeNothing,active?quickGeneration?.getRevision||initialProgressRevision:initialProgressRevision,initialProgressRevision);
  const cloudSaving=quickGeneration?.isCloudSaving?.()===true;
  // 记住上次打开的项目与面板：离开导演工作台再回来时不再退回主页面。
  const projectMemory=`xz-director-last-project:${accountId}`,paneMemory=`xz-director-last-pane:${accountId}`;
  const [selectedProjectId, setSelectedProjectId] = useState(() => readRemembered(projectMemory,null));
  const [activePane, setActivePane] = useState(() => readRemembered(paneMemory,'master')); // 'master' | episodeId
  const [repairOpen,setRepairOpen]=useState(false);
  const [cloudProjects, setCloudProjects] = useState([]);
  const [cloudLoaded,setCloudLoaded]=useState(false);
  const [collaborationProjects, setCollaborationProjects] = useState([]);
  const [cloudManagement,setCloudManagement]=useState({verified:false,error:""});
  const [cloudManagerOpen, setCloudManagerOpen] = useState(false);
  const [isProducer, setIsProducer] = useState(false);
  const [collabTarget, setCollabTarget] = useState(null);
  const [masterDraft, setMasterDraft] = useState('');
  const masterDraftRef=useRef(masterDraft);masterDraftRef.current=masterDraft;
  const [masterSaving, setMasterSaving] = useState(false);
  const [masterNotice, setMasterNotice] = useState('');
  const [addEpisodeOpen, setAddEpisodeOpen] = useState(false);
  const [addingEpisode,setAddingEpisode]=useState(false),[addEpisodeError,setAddEpisodeError]=useState('');
  const [newEpisodeContent, setNewEpisodeContent] = useState('');
  const addAttemptRef=useRef(null),addContextRef=useRef(null);
  addContextRef.current={accountId,projectId:selectedProjectId};
  const [refreshingCloud, setRefreshingCloud] = useState(false);
  const [cloudRefreshNotice, setCloudRefreshNotice] = useState('');
  const [uploadingCloud,setUploadingCloud]=useState(false),[versionsOpen,setVersionsOpen]=useState(false),[dismissedConflict,setDismissedConflict]=useState('');
  const cloudActiveRef = useRef(active), cloudRequestRef = useRef(0), cloudManagerRef=useRef(cloudManagerOpen);
  cloudManagerRef.current=cloudManagerOpen;
  cloudActiveRef.current = active;

  const directorProjects=React.useMemo(()=>{
    const ids=new Set(),cloudIds=new Set(),visibleCloud=new Set(cloudProjects.map(row=>row.id));
    return (state.directorProjects||[]).filter(project=>{
      if(project.sourceType==='cloud'&&!visibleCloud.has(project.cloudProjectId))return false;
      const duplicate=ids.has(project.id)||project.cloudProjectId&&cloudIds.has(project.cloudProjectId);
      ids.add(project.id);if(project.cloudProjectId)cloudIds.add(project.cloudProjectId);
      return !duplicate;
    });
  },[state.directorProjects,cloudProjects]);
  const directorProjectsRef=useRef(directorProjects);directorProjectsRef.current=directorProjects;
  const directorGroups = state.directorGroups || [];
  const scriptLibrary = state.scriptLibrary || [];
  const selectedProject = directorProjects.find((p) => p.id === selectedProjectId);
  const realtime=useDirectorRealtime({project:selectedProject,accountId,active,api,setState,getProject:id=>quickGeneration?.getCloudProject(id)||directorProjectsRef.current.find(p=>p.id===id)});
  React.useEffect(()=>{setCloudRefreshNotice('');setMasterNotice('');},[selectedProjectId]);
  const masterSourceRef=useRef(null);
  const masterDraftKey=id=>`xz-director-master-draft:${accountId}:${id}`;
  React.useLayoutEffect(()=>{
    const incoming={id:selectedProject?.id,script:selectedProject?.masterScript||'',accountId},previous=masterSourceRef.current?.accountId===accountId?masterSourceRef.current:null;
    let recovery;
    if(incoming.id&&previous?.id!==incoming.id){try{const queued=readQueuedDraft(masterDraftKey(incoming.id));recovery=queued.found?queued.value:JSON.parse(localStorage.getItem(masterDraftKey(incoming.id))||'null');}catch{}}
    const nextDraft=recovery?.text??reconcileDirectorMasterDraft(masterDraftRef.current,previous,incoming);masterDraftRef.current=nextDraft;setMasterDraft(nextDraft);
    masterSourceRef.current=incoming;
  },[accountId,selectedProject?.id,selectedProject?.masterScript]);

  // 记忆持久化：选中项目/面板变化时写入，项目已不存在时清理记忆避免卡在空白页。
  React.useEffect(() => {
    if (selectedProjectId && selectedProject) rememberPreference(projectMemory, selectedProjectId);
    if (!selectedProjectId) localStorage.removeItem(projectMemory);
  }, [selectedProjectId, selectedProject,projectMemory]);
  React.useEffect(() => {
    if (activePane) rememberPreference(paneMemory, activePane);
    if (selectedProjectId && activePane) rememberPreference(`xz-director-pane:${accountId}:${selectedProjectId}`, activePane);
  }, [activePane, selectedProjectId, accountId,paneMemory]);
  React.useEffect(() => {
    const waitsForCloud=!cloudLoaded&&(state.directorProjects||[]).some(project=>project.id===selectedProjectId&&project.sourceType==='cloud');
    if (selectedProjectId && !selectedProject && !waitsForCloud && (directorProjects.length||cloudLoaded)) {
      localStorage.removeItem(projectMemory);
      setSelectedProjectId(null);
    }
  }, [selectedProjectId, selectedProject, directorProjects.length,projectMemory,cloudLoaded,state.directorProjects]);
  const activeEpisode = selectedProject?.episodes?.find((ep) => ep.id === activePane);
  useEffect(()=>{if(!selectedProject||activePane==='master'||activeEpisode)return;const canonical=selectedProject.episodes?.find(ep=>ep.id.repeat(2)===activePane);setActivePane(canonical?.id||'master');},[selectedProject?.id,selectedProject?.episodes,activePane,activeEpisode]);

  const loadCloudProjects = useCallback(async (refreshCloud=false) => {
    if (!cloudActiveRef.current) return;
    const requestId = ++cloudRequestRef.current;
    if(refreshCloud)setCloudManagement({verified:false,error:""});
    try {
      const associations=directorProjectsRef.current.filter(p=>p.collaborationProjectId&&!p.cloudProjectId&&p.sourceType!=='cloud').slice(0,200).map(p=>({projectId:p.id,collaborationProjectId:p.collaborationProjectId}));
      const [directorResult, collaborationResult, producerResult] = await Promise.allSettled([
        api.directorCollabListProjects({associations}),
        api.collabListProjects?.({refreshCloud}) || Promise.resolve([]),
        api.collabIsProducer(),
      ]);
      if (!cloudActiveRef.current || requestId !== cloudRequestRef.current) return;
      if(directorResult.status==='rejected')throw directorResult.reason;
      const response=directorResult.value;
      const collaborationRows=collaborationResult.status==='fulfilled'?collaborationResult.value:null;
      const producer=producerResult.status==='fulfilled'?producerResult.value:null;
      const rows=Array.isArray(response)?response:response?.projects;
      if(!Array.isArray(rows))throw new Error('云端导演项目返回格式异常');
      setCloudProjects(previous=>sameJson(previous,rows)?previous:rows);
      setCloudLoaded(true);
      if(Array.isArray(collaborationRows)){
       setCollaborationProjects(previous=>sameJson(previous,collaborationRows)?previous:collaborationRows);
       setState(current=>{
        const directorProjects=reconcileDirectorLinks(current.directorProjects||[],collaborationRows,Array.isArray(response?.associations)?response.associations:[]);
        return directorProjects===current.directorProjects?current:{...current,directorProjects};
       });
      }
      if(producer!==null)setIsProducer(producer);
      if(refreshCloud){
       if(!Array.isArray(collaborationRows))throw collaborationResult.reason||Error('云端关联返回格式异常');
       setCloudManagement({verified:true,error:''});
      }
      return {rows,collaborationRows,producer};
    } catch(error) {
      if(refreshCloud&&requestId===cloudRequestRef.current)setCloudManagement({verified:false,error:'云端项目未能核验：'+error.message});
    }
  }, [api]);
  React.useEffect(() => {
    if (!active) return;
    loadCloudProjects();
    const timer = setInterval(()=>{if(!directorProjectsRef.current.some(project=>project.id===selectedProjectId)&&!cloudManagerRef.current)return loadCloudProjects();}, 60000);
    return () => { clearInterval(timer); cloudRequestRef.current += 1; };
  }, [active, loadCloudProjects, selectedProjectId]);
  React.useEffect(()=>{
    if(!active||cloudSaving)return;
    setState(current=>{
      const directorProjects=reconcileDirectorCloudProjects(current.directorProjects||[],cloudProjects);
      return directorProjects===current.directorProjects?current:{...current,directorProjects};
    });
  },[active,cloudProjects,cloudSaving]);
  const cloudForProject = (project) => cloudProjects.find((p) => p.id === project.cloudProjectId || p.analysis_output === project.id);
  const changeCollab = async (mode) => { if (!collabTarget) return; if (mode === 'create') { const dp = collabTarget.project; const episodes = dp.episodes || []; const cloud = await api.directorCollabCreateProject({ name: dp.name, directorProjectId: dp.id, script: dp.masterScript || '', episodes }); setState((s) => updateDirectorProject(s, dp.id, { cloudProjectId: cloud.id, cloudRole: 'producer', cloudBase:{name:cloud.name,script:cloud.script||'',episodes:cloud.episodes||[]},cloudUpdatedAt:cloud.updated_at })); setCollabTarget({ project: { ...dp, cloudProjectId: cloud.id }, cloud: { ...cloud, locked: false } }); } await loadCloudProjects(); };
  const refreshDirectorCloud = async () => {
    if (!selectedProject?.cloudProjectId || refreshingCloud) return;
    if(selectedProject.cloudLive){await realtime.sync();setCloudRefreshNotice(realtime.ready()?'已请求同步实时协作改动；结果见顶部提示。':'当前协作尚未完成同步；请查看顶部提示。');return;}
    setRefreshingCloud(true); setCloudRefreshNotice('');
    try {
      await refreshDirectorCollaboration({
        getProject:()=>quickGeneration.getCloudProject(selectedProject.id),flushEdits:flushEditing,
        readCloud:projectId=>api.directorCollabGetProject({projectId}),
        applyCloud:cloud=>setState(current=>({...current,directorProjects:reconcileDirectorCloudProjects(current.directorProjects||[],[cloud])})),
      });
      setCloudRefreshNotice('已读取云端更新。本地未上传的修改已保留，点击“上传云端”后才会共享。');
      setMasterNotice('');
    } catch (error) {
      setCloudRefreshNotice(`刷新失败：${error.message || '网络连接异常'}`);
    } finally { setRefreshingCloud(false); }
  };
  const uploadDirectorCloud=async()=>{
    if(!selectedProject?.cloudProjectId||uploadingCloud)return;
    if(selectedProject.cloudLive){await realtime.sync({checkpoint:true});setCloudRefreshNotice('已请求保存协作检查点；同步状态见顶部提示。');return;}
    setUploadingCloud(true);setCloudRefreshNotice('');
    try{
      if(masterDraft!==selectedProject.masterScript&&!await saveMasterScript())return;
      await quickGeneration.uploadCloudProject(selectedProject.id);
      setCloudRefreshNotice('当前版本已上传云端，协作成员刷新可见；之后继续编辑仍仅保存在本地。');
    }catch(e){setCloudRefreshNotice(`上传未完成：${e.message}；本地版本已保留。`);}
    finally{setUploadingCloud(false);}
  };

  const masterIdentity=useRef(null);masterIdentity.current={accountId,projectId:selectedProject?.id};
  const flushMasterRef=useRef(()=>{});
  flushMasterRef.current=()=>{const p=directorProjectsRef.current.find(p=>p.id===selectedProjectId),text=masterDraftRef.current;if(!p?.cloudProjectId||p.cloudLocked||activePane!=='master'||text===p.masterScript)return;masterSourceRef.current={id:p.id,script:text,accountId};setState(s=>updateDirectorProject(s,p.id,{masterScript:text}));};
  useEffect(()=>{if(!selectedProject?.cloudProjectId)return;const id=selectedProject.id,who=accountId;const flush=()=>{if(masterIdentity.current?.accountId===who&&masterIdentity.current?.projectId===id)flushMasterRef.current();};const unregister=registerEditor(flush);return()=>{flush();unregister();};},[accountId,selectedProject?.id,selectedProject?.cloudProjectId]);
  useEffect(()=>{if(!selectedProject?.cloudLive||masterDraft===selectedProject.masterScript)return;const timer=setTimeout(()=>flushMasterRef.current(),1200);return()=>clearTimeout(timer);},[masterDraft,selectedProject?.id,selectedProject?.cloudLive]);

  // 处理打开项目
  const handleOpenProject = (id) => {
    setSelectedProjectId(id);
    const project = directorProjects.find((p) => p.id === id);
    const lastPane = readRemembered(`xz-director-pane:${accountId}:${id}`, null);
    setActivePane(lastPane === 'master' || project?.episodes?.some((ep) => ep.id === lastPane) ? lastPane : project?.episodes?.[0]?.id || 'master');
    setMasterDraft(project?.masterScript || '');
  };

  const saveMasterScript = async () => {
    if (!selectedProject || masterSaving) return;
    setMasterSaving(true); setMasterNotice('');
    try {
      const sourceDraft = masterDraftRef.current;
      if(selectedProject.cloudProjectId&&!selectedProject.cloudBase&&!selectedProject.cloudLive){
        const cloud=await api.directorCollabGetProject({projectId:selectedProject.cloudProjectId});
        setState(current=>({...current,directorProjects:reconcileDirectorCloudProjects(current.directorProjects||[],[cloud])}));
      }
      const currentProject=quickGeneration?.getCloudProject(selectedProject.id)||selectedProject;
      if(currentProject.cloudLocked)throw new Error('制片已锁定项目，输入草稿已保留');
      if(currentProject.canWrite===false||currentProject.permissions?.canWrite===false)throw new Error('当前成员没有写入权限，输入草稿已保留');
      const parsed = parseMasterScript(sourceDraft);
      const {episodes} = reconcileDirectorEpisodes(currentProject.episodes||[],parsed.episodes);
      setState((s) => updateDirectorProject(s, selectedProject.id, {masterScript:sourceDraft,...(sourceDraft.trim()?{episodes}:{})}));
      if(masterDraftRef.current===sourceDraft)queueDraft(masterDraftKey(selectedProject.id),null);
      setMasterNotice(`${sourceDraft.trim()?`已保存到本地并重新识别 ${episodes.length} 集`:'已保存空白总剧本'}${selectedProject.cloudProjectId?'；实时协作模式会自动共享；旧版草稿需先确认迁移。':''}`);
      return true;
    } catch (e) { setMasterNotice(`保存失败：${e.message}`);return false; } finally { setMasterSaving(false); }
  };

  const addEpisodeFromDialog = async () => {
    if (!selectedProject || !newEpisodeContent.trim()) return;
    if(addingEpisode)return;setAddingEpisode(true);setAddEpisodeError('');
    try{
      flushEditing();const currentProject=quickGeneration?.getCloudProject(selectedProject.id)||selectedProject;
      const baseScript = masterDraft.trim() ? masterDraft : (currentProject.masterScript || '');
      const attempt=prepareDirectorEpisodeAddition(addAttemptRef.current,currentProject,newEpisodeContent,baseScript,accountId);
      addAttemptRef.current=attempt;const result=attempt.result;
      if(!attempt.applied)setState(s=>updateDirectorProject(s,selectedProject.id,{masterScript:result.masterScript,episodes:result.episodes}));
      setMasterDraft(result.masterScript);setActivePane(result.added[0].id);
      await quickGeneration?.saveLocal?.();
      if(addContextRef.current.accountId!==accountId||addContextRef.current.projectId!==currentProject.id)return;
      addAttemptRef.current=null;
      setAddEpisodeOpen(false);setNewEpisodeContent('');setMasterNotice(`已添加 ${result.added.length} 集，共 ${directorEpisodeCount(result)} 集`);
    }catch(e){setAddEpisodeError(e.message);}finally{setAddingEpisode(false);}

  };

  // 处理上传剧本
  const handleUpload = async () => {
    if (!api.importFullScript) return;
    try {
      const result = await api.importFullScript();
      if (!result) return;

      const importedText = normalizeDirectorImportText(result.content);
      const parsed = { ...parseMasterScript(importedText), masterScript: importedText, detected: true };
      const episodes = parsed.episodes.map((ep, i) => ({
        id: `import-${Date.now()}-${i}`,
        title: ep.title,
        content: ep.content,
        kind: ep.kind || 'episode',
        prompts: [],
        status: '待导演处理',
      }));

      const newProject = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        name: result.fileName.replace(/\.[^.]+$/, ''),
        sourceId: null,
        sourceType: 'upload',
        masterScript: parsed.masterScript,
        episodes,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      setState((s) => ({
        ...s,
        directorProjects: [{ ...newProject, ...newDirectorSkillBinding(s.skills), groupId: 'director-workbench' }, ...s.directorProjects],
      }));
      setSelectedProjectId(newProject.id);
      setActivePane(newProject.episodes[0]?.id || 'master');
      setMasterDraft(newProject.masterScript || '');
      await showNotice(parsed.detected ? `已识别并导入 ${episodes.length} 集。` : '未识别到明确分集标题，已作为第 1 集完整导入。');
    } catch (e) {
      await showNotice(`导入失败：${e.message}`);
    }
  };

  // 处理从剧本库导入
  const resolveLibraryProject = item => {
    const prepared=prepareLibraryDirector(state,item);
    if(prepared.state!==state)setState(current=>current.directorProjects.some(p=>p.sourceType==='library'&&p.sourceId===item.id)?current:{...current,directorProjects:[prepared.project,...current.directorProjects]});
    return prepared.project;
  };
  const handleImportLibrary = async item => {
    try { const newProject=resolveLibraryProject(item);setSelectedProjectId(newProject.id);const remembered=readRemembered(`xz-director-pane:${accountId}:${newProject.id}`,null);setActivePane(remembered==='master'||newProject.episodes.some(ep=>ep.id===remembered)?remembered:newProject.episodes.find(ep=>ep.kind!=='setting')?.id||newProject.episodes[0]?.id||'master');setMasterDraft(newProject.masterScript || ''); }
    catch(error){await showNotice(error.message);}
  };
  const handleLibraryCollab = async item => {
    try {const p=resolveLibraryProject(item);setCollabTarget({project:p,cloud:cloudForProject(p)});}
    catch(error){await showNotice(error.message);}
  };

  // 处理添加分集
  const handleAddEpisode = useCallback(() => {
    if (!selectedProjectId||selectedProject?.cloudLocked) return;
    addAttemptRef.current=null;setNewEpisodeContent('');setAddEpisodeError('');setAddEpisodeOpen(true);
  },[selectedProjectId,selectedProject?.cloudLocked]);
  const handleDeleteEpisode=useCallback(episodeId=>setState(s=>deleteDirectorEpisode(s,selectedProjectId,episodeId)),[setState,selectedProjectId]);
  const returnToProjects=useCallback(()=>{setSelectedProjectId(null);setActivePane('master');},[]);

  // 处理删除项目
  const handleDeleteProject = async (id) => {
    const target = directorProjects.find((project) => project.id === id);
    if(!target||!isLocalRecyclableDirector(target))throw Error('项目已变化，或已关联云端协作，请刷新后重试');
    const jobPrefix=JSON.stringify([accountId,id]).slice(0,-1)+',';
    if(directorJobs.entries().some(([key,job])=>key.startsWith(jobPrefix)&&job.status==='running')||quickGeneration?.isProjectBatchActive(id)||quickGeneration?.runs.some(run=>run.snapshot.projectId===id&&isQuickRunActive(run)))throw new Error('本项目仍在生成，请先停止任务或等待完成，再移入回收站。');
    setState(s=>deleteDirectorProject(s,id));
    if (selectedProjectId === id) {
      setSelectedProjectId(null);
      setActivePane('master');
    }
  };

  const handleDeleteCloudProject = async (cloudProject) => {
    const current=await loadCloudProjects(true);
    if(!current?.producer)throw Error('云端状态或当前权限未核验，请刷新后重试');
    const fresh=directorCloudManagementRows({cloudProjects:current.rows,collaborationProjects:current.collaborationRows,directorProjects:directorProjectsRef.current,accountId,verified:true}).find(p=>p.key===cloudProject.key);
    if(!fresh)throw Error('项目状态已变化，请重新选择');
    if(fresh.kind==='local'){
      const jobPrefix=JSON.stringify([accountId,fresh.id]).slice(0,-1)+',';
      if(directorJobs.entries().some(([key,job])=>key.startsWith(jobPrefix)&&job.status==='running')||quickGeneration?.isProjectBatchActive(fresh.id)||quickGeneration?.runs.some(run=>run.snapshot.projectId===fresh.id&&isQuickRunActive(run)))throw Error('请先停止本项目的生成任务');
      setState(state=>{
        const detached={...state,directorProjects:state.directorProjects.map(p=>p.id===fresh.id?detachUnavailableDirector(p):p)};
        return cloudProject.recycleLocal?deleteDirectorProject(detached,fresh.id):detached;
      });
      return;
    }
    if(fresh.kind==='collab'){
      if(!fresh.canDelete)throw Error('协作项目当前无法删除');
      await api.collabDeleteProject({projectId:fresh.id});
      await loadCloudProjects(true);
      return;
    }
    if(fresh.collaborationLinked||fresh.locked)throw Error('导演云端项目仍受协作或锁定保护');
    cloudRequestRef.current+=1;
    try {
      await api.directorCollabDeleteProject({ projectId: fresh.id });
    } catch (error) {
      if (!String(error?.message || '').includes('director_project_not_found')) throw error;
    }
    setCloudProjects((rows) => rows.filter((row) => row.id !== fresh.id));
    setState((current) => ({ ...current, directorProjects: removeDirectorCloudProjection(current.directorProjects || [], fresh.id) }));
  };

  // 如果没有选中项目，显示项目选择页
  if (!selectedProject) {
    if (cloudManagerOpen) return <div className="director-shell"><DirectorCloudManager projects={directorCloudManagementRows({cloudProjects,collaborationProjects,directorProjects,accountId,verified:cloudManagement.verified})} verified={cloudManagement.verified} loadError={cloudManagement.error} onRefresh={()=>loadCloudProjects(true)} onBack={() => setCloudManagerOpen(false)} onDelete={handleDeleteCloudProject}/></div>;
    return (
      <div className="director-shell">
        <ProjectCards
          projects={directorProjects}
          groups={directorGroups}
          library={scriptLibrary}
          onOpen={handleOpenProject}
          onDelete={handleDeleteProject}
          deleteDetail={recycleDeleteDetail(state)}
          onRename={(id, name) => setState((s) => updateDirectorProject(s, id, { name }))}
          onMoveToGroup={(id, groupId) => setState((s) => updateDirectorProject(s, id, { groupId }))}
          onCreateGroup={(name) => setState((s) => createDirectorGroup(s, name))}
          onRenameGroup={(id, name) => setState((s) => renameDirectorGroup(s, id, name))}
          onDeleteGroup={(id) => setState((s) => deleteDirectorGroup(s, id))}
          onImportLibrary={handleImportLibrary}
          onLibraryCollab={handleLibraryCollab}
          canLibraryCollab={isProducer}
          onUpload={handleUpload}
          onManageCollab={(project) => setCollabTarget({ project, cloud: cloudForProject(project) })}
          canManageCollab={(project) => canManageDirectorCollab(project, isProducer)}
          canDeleteProject={isLocalRecyclableDirector}
          onOpenCloudManager={isProducer ? () => {setCloudManagerOpen(true);void loadCloudProjects(true);} : null}
        />
        {active && collabTarget && <DirectorCollabDialog project={collabTarget.project} cloudProject={collabTarget.cloud} canManage={isProducer && (!collabTarget.cloud || collabTarget.cloud.myRole === 'producer')} api={api} onClose={() => setCollabTarget(null)} onChanged={changeCollab} />}
      </div>
    );
  }

  const resolveCloudConflict=choice=>{
    const remote=selectedProject.cloudRemote;
    const local={name:selectedProject.name,script:selectedProject.masterScript||'',episodes:selectedProject.episodes||[]};
    setState(current=>updateDirectorProject(current,selectedProject.id,{localCollaborationVersions:[...(current.directorProjects.find(p=>p.id===selectedProject.id)?.localCollaborationVersions||[]),{id:crypto.randomUUID(),createdAt:new Date().toISOString(),document:local}]}));
    const merged=selectedProject.cloudBaselineMissing?(choice==='remote'?remote:local):threeWayMerge(selectedProject.cloudBase,local,remote,'文档',choice);
    setState(current=>updateDirectorProject(current,selectedProject.id,{name:merged.name,masterScript:merged.script,episodes:merged.episodes,cloudBase:remote,cloudBaselineMissing:false,cloudConflict:'',cloudSyncError:''}));
    setMasterDraft(merged.script);
  };
  const recoverLocalVersion=document=>{
    if(selectedProject.cloudLive){
      const copy={id:crypto.randomUUID(),name:`${document.name}（历史本地副本）`,masterScript:document.script,episodes:structuredClone(document.episodes||[]),promptHistory:structuredClone(document.promptHistory||[]),style:document.style||selectedProject.style,aspectRatio:document.aspectRatio||selectedProject.aspectRatio,sourceType:'upload',groupId:'director-workbench',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
      setState(current=>({...current,directorProjects:[copy,...current.directorProjects]}));setVersionsOpen(false);setSelectedProjectId(copy.id);setActivePane('master');setMasterDraft(copy.masterScript);return;
    }
    const previous={id:crypto.randomUUID(),createdAt:new Date().toISOString(),document:{name:selectedProject.name,script:masterDraft,episodes:structuredClone(selectedProject.episodes||[])},base:selectedProject.cloudBase};
    setState(current=>updateDirectorProject(current,selectedProject.id,{name:document.name,masterScript:document.script,episodes:structuredClone(document.episodes),localCollaborationVersions:[...(quickGeneration.getCloudProject(selectedProject.id)?.localCollaborationVersions||[]),previous]}));
    setMasterDraft(document.script);queueDraft(masterDraftKey(selectedProject.id),null);setVersionsOpen(false);
  };
  // 渲染项目编辑视图
  return (
    <div className="director-shell">
      {selectedProject.cloudProjectId&&<div className={`director-live-status ${['error','repair'].includes(realtime.stage)?'warning':''}`} role="status">{({connecting:'连接多人协作中…',synced:'多人协作 · 已同步',syncing:'多人协作 · 正在同步',locked:'多人协作 · 项目已锁定',repair:'多人协作 · 等待制片修复',error:'多人协作暂未同步'})[realtime.stage]}{realtime.message&&`：${realtime.message}`}<span> 修改先保留本地，再自动同步；无需手动上传。</span>{realtime.stage==='repair'&&selectedProject.cloudRole==='producer'&&<button className="secondary" onClick={()=>setRepairOpen(true)}>预览修复协作数据</button>}</div>}
      {repairOpen&&<DirectorLiveRepair key={`${accountId}:${selectedProject.cloudProjectId}`} realtime={realtime} onClose={()=>setRepairOpen(false)}/>}
      {selectedProject.cloudConflict&&dismissedConflict!==selectedProject.cloudConflict&&<Dialog open title="导演项目存在协作冲突" onClose={()=>setDismissedConflict(selectedProject.cloudConflict)}><p>{selectedProject.cloudConflict}</p><p>本地修改已保留。已上传的冲突版本可由项目制片在“协作版本”中选择。</p><button className="secondary" onClick={()=>{setDismissedConflict(selectedProject.cloudConflict);setVersionsOpen(true);}}>查看协作版本</button><button className="secondary" onClick={()=>resolveCloudConflict('remote')}>本地采用云端内容</button>{selectedProject.cloudRole==='producer'&&<button className="primary" onClick={()=>resolveCloudConflict('local')}>制片保留我的修改待上传</button>}</Dialog>}
      {versionsOpen&&<DirectorVersions key={`${accountId}:${selectedProject.cloudProjectId}`} project={selectedProject} api={api} onClose={()=>setVersionsOpen(false)} onCloud={cloud=>realtime.adoptRestored(cloud)} onLocal={recoverLocalVersion}/>}
      <DirectorRail
        project={selectedProject}
        active={activePane}
        setActive={setActivePane}
        onAdd={handleAddEpisode}
        onDeleteEpisode={handleDeleteEpisode}
        onBack={returnToProjects}
      />
      {activePane === 'master' ? (
        <main className={`director-master${selectedProject.cloudLocked ? ' cloud-project-locked' : ''}`}>
          {selectedProject.cloudLocked && <div className="cloud-project-lock-banner"><Lock size={16}/> 制片已锁定整个项目，当前仅可查看</div>}
          <header>
            <div className="master-title-tools">
              <span>导演项目 · 总剧本</span>
              <div><h1>{selectedProject.name}</h1>{selectedProject.cloudProjectId && <button className="director-cloud-refresh" onClick={refreshDirectorCloud} disabled={refreshingCloud}><RefreshCw size={15} className={refreshingCloud ? 'spin' : ''}/> {refreshingCloud ? '刷新中…' : '刷新云端'}</button>}{(cloudRefreshNotice||selectedProject.cloudSyncError) && <span className="director-refresh-notice">{selectedProject.cloudSyncError?`云端保存失败：${selectedProject.cloudSyncError}；本地修改已保留，请刷新重试。`:cloudRefreshNotice}</span>}</div>
            </div>
            <div className="master-editor-toolbar"><button className="primary" onClick={saveMasterScript} disabled={selectedProject.cloudLocked || masterSaving}><Save size={16}/> {masterSaving ? '保存中…' : '保存总剧本'}</button>{selectedProject.cloudProjectId&&<><button className="primary" disabled={uploadingCloud||selectedProject.cloudLocked} onClick={uploadDirectorCloud}><Upload size={15}/>{uploadingCloud?'上传中…':selectedProject.cloudLive?'保存协作版本':'上传云端'}</button><button className="secondary" onClick={()=>setVersionsOpen(true)}>协作版本</button></>}<button className="secondary" onClick={() => onAttach?.({ name: `《${selectedProject.name}》总剧本`, content: masterDraft })}><Bot size={16} /> 添加到 AI 对话</button></div>
          </header>
          <textarea
            className="master-editor"
            value={masterDraft}
            onChange={(e) => {masterDraftRef.current=e.target.value;setMasterDraft(e.target.value);queueDraft(masterDraftKey(selectedProject.id),{text:e.target.value,base:masterSourceRef.current?.script||''});}}
            readOnly={Boolean(selectedProject.cloudLocked)}
          />
          {masterNotice && <div className="collab-notice">{masterNotice}</div>}
        </main>
      ) : activeEpisode && (activeEpisode.kind === 'setting' || activeEpisode.title === '设定和小传') ? (
        <SettingEditor project={selectedProject} episode={activeEpisode} setState={setState}/>
      ) : activeEpisode ? (
        <EpisodeDirector
          key={`${selectedProject.id}:${activeEpisode.id}:${directorEditionKey(selectedProject)}`}
          accountId={accountId}
          quickGeneration={quickGeneration}
          onJumpToScene={(episodeId,sceneLabel)=>{rememberPreference(`xz-director-scene:${accountId}:${selectedProject.id}:${episodeId}`,sceneLabel);setActivePane(episodeId);}}
          project={selectedProject}
          episode={activeEpisode}
          episodeNumber={Math.max(1, (selectedProject.episodes || []).filter((episode) => episode.kind !== 'setting' && episode.title !== '设定和小传').findIndex((episode) => episode.id === activeEpisode.id) + 1)}
          state={state}
          setState={setState}
          api={api}
          onAttach={onAttach}
          onRefreshCloud={refreshDirectorCloud}
          onUploadCloud={uploadDirectorCloud} uploadingCloud={uploadingCloud} onVersions={()=>setVersionsOpen(true)}
          refreshingCloud={refreshingCloud}
          cloudRefreshNotice={selectedProject.cloudSyncError?`云端保存失败：${selectedProject.cloudSyncError}；本地修改已保留，请刷新重试。`:cloudRefreshNotice}
        />
      ) : null}

      {/* 添加集数弹窗：任何页面（总剧本/分集）点击“添加集数”都能立即弹出 */}
      {active && addEpisodeOpen && createPortal(<div className="veil"><div className="modal add-episode-dialog"><h2>添加第 {directorEpisodeCount(selectedProject) + 1} 集</h2><textarea value={newEpisodeContent} onChange={(e) => setNewEpisodeContent(e.target.value)} placeholder="请输入本集剧本内容…"/><div className="modal-actions">{addEpisodeError&&<p role="alert">{addEpisodeError}</p>}<button className="ghost" disabled={addingEpisode} onClick={() => setAddEpisodeOpen(false)}>取消</button><button className="primary" disabled={addingEpisode||!newEpisodeContent.trim()} onClick={addEpisodeFromDialog}>{addingEpisode?'正在添加…':'确定并识别'}</button></div></div></div>, document.body)}

    </div>
  );
}

export default DirectorWorkspace;
