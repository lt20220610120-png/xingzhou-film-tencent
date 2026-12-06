import {refreshLibTVResults} from './libtvResultRefresh.js';
import {libtvDispatchLabel} from '../../core/libtv.js';
import {ustoriMigrationUrl,LEGACY_USTORI_MESSAGE} from '../../core/likeConnector.js';
import React, { useCallback, useState, useEffect, useMemo, useRef } from 'react';
import { RefreshCw, Download, Copy, Film, Trash2, ChevronDown, ExternalLink, CircleAlert, CloudUpload } from 'lucide-react';
import {videoResultKey} from '../../core/projectVideoPool.js';
import HoverInfo from './HoverInfo.jsx';
import models from '../../core/feituo-models.json';
import { mediaSource } from '../../core/generationReferences.js';
import { DeleteConfirm } from './DeleteConfirm.jsx';
import { MediaPreview } from './MediaPreview.jsx';
import { useWorkspaceActive } from '../components/WorkspacePresence.jsx';
import './GenerationResults.css';

const names = { submitting: '提交中', submitted: '排队 / 生成中', downloading: '已生成 · 下载中', success: '已成功', failed: '失败', uncertain: '待核对' };
const libtvSubmittedNames={'awaiting-canvas':'待在 LibTV 生成',queued:'官网排队中',running:'官网生成中'};
const resultStatus=task=>{
 if(task.remoteStatus==='awaiting-confirmation')return '官网待确认';
 if(task.provider==='libtv'&&task.status==='submitting')return libtvDispatchLabel(task)||names.submitting;
 if(task.provider==='libtv'&&task.status==='submitted'&&libtvSubmittedNames[task.remoteStatus])return libtvSubmittedNames[task.remoteStatus];
 return names[task.status]||task.status;
};
const clearable = task => ['success', 'failed', 'uncertain'].includes(task.status);
const resultPageSize = 48;
const cardKey=task=>task.localResult===undefined?task.id:videoResultKey(task);
function storageSize(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function GenerationResults({ tasks, api, onReuse, onRefresh, onDelete, onDeleteMany, onClear, compact=tasks.every(t=>t.kind==='video'),square=false,inline=false,headerAction,feedback,onShare,selectedKeys,onSelect,latestId,deleteScope,canStartOriginal=true }) {
  const active=useWorkspaceActive();
  const [preview, setPreview] = useState(null), [error, setError] = useState('');
  const [checking,setChecking]=useState(false);
  const checkedOnOpen=useRef(false);
  useEffect(()=>{
   if(!active){checkedOnOpen.current=false;return;}
   if(!tasks.length||checkedOnOpen.current)return;
   checkedOnOpen.current=true;
   void refreshLibTVResults(api,tasks,{sleepingOnly:true}).catch(()=>{});
  },[active,api,tasks]);
  const [cleanup, setCleanup] = useState(null), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
  const [menuOpen,setMenuOpen]=useState(false),menu=useRef(null),trigger=useRef(null);
  const deleting=useRef(false);
  const [checked,setChecked]=useState([]);
  const canDelete=Boolean(onClear||onDeleteMany||onDelete);
  const selection=selectedKeys??checked,selected=tasks.filter(task=>selection.includes(cardKey(task)));
  const toggle=task=>onSelect?onSelect(task):setChecked(old=>old.includes(cardKey(task))?old.filter(key=>key!==cardKey(task)):[...old,cardKey(task)]);
  const [limit,setLimit]=useState(resultPageSize), moreResults=useRef(null);
  const hasMore=tasks.length>limit;
  const showMore=useCallback(()=>setLimit(value=>value+resultPageSize),[]);
  useEffect(()=>{
    if(!active||!hasMore||!moreResults.current||typeof IntersectionObserver==='undefined')return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();showMore();}
    },{rootMargin:'240px'});
    observer.observe(moreResults.current);
    return()=>observer.disconnect();
  },[active,hasMore,limit,showMore]);
  useEffect(()=>{if(!active){setPreview(null);setMenuOpen(false);setCleanup(null);}},[active]);
  const cleanupChoices=useMemo(()=>[
    {label:'清除失败',rows:tasks.filter(t=>t.status==='failed')},
    {label:'清除已完成',rows:tasks.filter(t=>t.status==='success')},
    {label:'清除待核对',rows:tasks.filter(t=>t.status==='uncertain')},
    {label:'清空当前界面',rows:tasks,includeActive:true},
  ],[tasks]);
  useEffect(()=>{if(!menuOpen)return;const outside=e=>{if(!menu.current?.contains(e.target))setMenuOpen(false);};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);},[menuOpen]);

  const closePreview = useCallback(() => setPreview(null), []);
  const askClear = (rows,label='清除这条生成结果',includeActive=false) => { setMenuOpen(false);setPreview(null); setError(''); setNotice(''); setCleanup({rows,label,includeActive}); };
  const confirmClear = async () => {
    if (busy || deleting.current || !cleanup?.rows.length) return;
    deleting.current=true;
    setBusy(true); setError('');
    try {
      const result = onDeleteMany?await onDeleteMany(cleanup.rows):onClear?await onClear(cleanup.rows.map(task => task.id),{includeActive:cleanup.includeActive}):await onDelete(cleanup.rows[0]);
      setCleanup(null);
      const removed=new Set(result?.removedKeys||cleanup.rows.map(cardKey));
      setChecked(old=>old.filter(key=>!removed.has(key)));
      setNotice(onDeleteMany||onDelete?`已删除 ${result?.removed??cleanup.rows.length} 条。${result?.errors?.join('；')||''}`:`已清理 ${result.removed} 条，释放 ${storageSize(result.bytesFreed)}。${result.warning||''}`);
    } catch (cause) { setError(cause.message || '清理失败，请重试'); }
    finally { deleting.current=false;setBusy(false); }
  };
  const exportTask = async task => {
    let saved = false, watermarkNotice=task.watermarkNotice||'';
    const files = task.files?.length ? task.files : [task.filePath];
    for (const [index, filePath] of files.entries()) {
      const label=task.shotLabel||task.promptLabel;
      const result = await api.mediaExportFile({ filePath, url: task.urls?.[index] || task.url, kind: task.kind, ...(task.provider==='libtv'&&!filePath?{libtvJobId:task.id}:{}), formatHint:task.filename, ...(label?{filename:label+(files.length>1?`-${index+1}`:'')}:{}) });
      if (!result) break;
      saved = true;
      watermarkNotice ||= result.watermarkNotice;
    }
    return saved&&(watermarkNotice||true);
  };
  const download = async task => {
    setError('');
    try { const result=await exportTask(task);if(result)setNotice(typeof result==='string'?'文件已保存 · '+result:'文件已保存'); }
    catch (cause) { setError(cause.message); }
  };
  return <section className={`generation-results generation-results-refined${compact?' generation-results-compact':''}${square?' generation-results-square':''}${inline?' generation-results-storyboard':''}`}>
    <header><div><h3>生成结果 <small>{tasks.length}</small></h3></div>
      <div className="generation-result-actions">
        <button className="secondary" disabled={busy||checking} aria-busy={checking} onClick={async () => { setError('');setChecking(true);try { await refreshLibTVResults(api,tasks); } catch (cause) { setError(cause.message); } finally { try{await onRefresh();}catch(cause){setError(cause.message);}finally{setChecking(false);} } }}><RefreshCw size={15}/>{checking?'核验中…':'刷新结果'}</button>
        {headerAction}
        {(onClear||onDeleteMany)&&selected.length>0&&<button className="danger" disabled={busy} onClick={()=>askClear(selected,'删除所选生成记录',selected.some(task=>!clearable(task)))}><Trash2 size={15}/>删除所选（{selected.length}）</button>}
        {(onClear||onDeleteMany)&&<button className="danger" disabled={busy||!tasks.length} onClick={()=>askClear(tasks,'删除全部生成记录',true)}><Trash2 size={15}/>删除全部</button>}
        {onClear && <div className="generation-cleanup" ref={menu} onKeyDown={e=>{if(e.key==='Escape'){setMenuOpen(false);trigger.current?.focus();}if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();const buttons=[...menu.current.querySelectorAll('[role="menuitem"]:not(:disabled)')],index=buttons.indexOf(document.activeElement),next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;buttons[next]?.focus();}}}>
          <button ref={trigger} className="danger" disabled={busy||!tasks.length} aria-haspopup="menu" aria-expanded={menuOpen} onClick={()=>setMenuOpen(open=>!open)}><Trash2 size={15}/>清理结果<ChevronDown size={14}/></button>
          {menuOpen&&<div className="generation-cleanup-menu" role="menu" aria-label="清理生成结果">{cleanupChoices.map(choice=><button type="button" role="menuitem" key={choice.label} disabled={!choice.rows.length} className={choice.includeActive?'cleanup-all':''} onClick={()=>askClear(choice.rows,choice.label,choice.includeActive)}><span>{choice.label}</span><b>{choice.rows.length}</b></button>)}</div>}
        </div>}
      </div>
    </header>
    {error && !cleanup && <p className="collab-error" role="alert">{error}</p>}
    {notice && <p className="generation-cleanup-notice" role="status">{notice}</p>}
    {feedback}
    <div className="generation-result-grid">{tasks.slice(0,limit).map(task => <article key={cardKey(task)} data-result-id={task.id} data-awaiting-original={task.remoteStatus==='awaiting-confirmation'||undefined}>
      <header>{(onSelect||canDelete)&&<label className="generation-result-select"><input type="checkbox" aria-label={`选择结果 ${task.id}`} checked={selection.includes(cardKey(task))} disabled={busy} onChange={()=>toggle(task)}/>{!inline&&(latestId===task.id?'最新':'选择')}</label>}<span className={`status-${task.status}`} title={task.watermarkNotice||undefined}>{resultStatus(task)}{task.status==='success'&&task.watermarkNotice?' · 社区水印':''}</span>{square&&task.remoteStatus!=='awaiting-confirmation'&&(task.error||task.warning)&&<HoverInfo label="查看任务提示" content={task.error||task.warning}><CircleAlert size={14}/></HoverInfo>}<small>{task.kind === 'video' ? task.duration?`${task.duration} 秒`:'' : '图片'}</small></header>
      {(task.filePath || task.url) ? <button className="generation-result-preview" aria-label="预览生成结果" onClick={() => setPreview(task)}>
        {task.kind === 'image' ? <img loading="lazy" decoding="async" src={mediaSource(task)} alt="生成图片"/> : <video src={mediaSource(task)} preload={square?'metadata':'none'} muted/>}<span>点击预览</span>
      </button> : <div className="generation-result-placeholder"><Film/><span>{resultStatus(task)}</span>
        {square&&task.remoteStatus==='awaiting-confirmation'&&(task.error||task.warning)&&<HoverInfo label="查看核验提示" content={task.error||task.warning}><CircleAlert size={14}/></HoverInfo>}</div>}
      <p className="generation-result-prompt" title={task.importedFilename||task.originalPrompt||task.prompt}>{task.importedFilename||task.originalPrompt||task.prompt}</p>
      {!square&&<><small>{models.find(model => model.id === task.model)?.name || task.model}</small>
      {task.jobId && <small title={task.jobId}>任务 {task.jobId}</small>}
      {Number.isFinite(task.libtvProgress)&&task.remoteStatus==='running'&&<small>{task.libtvProgress}%</small>}{task.checkedAt&&<small>最近检测 {new Date(task.checkedAt).toLocaleTimeString('zh-CN',{hour12:false})}{task.status==='success'?' · 结果已就绪':''}</small>}
      {(task.error || task.warning) && <details className="generation-result-error"><summary>{task.status === 'failed' ? '查看失败原因' : '查看任务提示'}</summary><p>{task.error || task.warning}</p></details>}</>}
      <footer><div className="generation-card-actions">
        {task.likeCanvasUrl&&<button className="secondary" aria-label={ustoriMigrationUrl(task.likeCanvasUrl)?LEGACY_USTORI_MESSAGE:'UStori 原画布'} title={ustoriMigrationUrl(task.likeCanvasUrl)?LEGACY_USTORI_MESSAGE:'UStori 原画布'} onClick={()=>api.openExternal(ustoriMigrationUrl(task.likeCanvasUrl)||task.likeCanvasUrl)}>{square?<ExternalLink size={14}/>:ustoriMigrationUrl(task.likeCanvasUrl)?'迁移至 UStori':'UStori 原画布'}</button>}
        {canStartOriginal&&(task.libtvIdleVerified||task.libtvIdleVerified===undefined&&task.remoteStatus==='awaiting-confirmation')&&<button className="secondary" disabled={busy} onClick={async()=>{
          setBusy(true);setError('');
          try{await api.generationRefresh({id:task.id,startOriginal:true});await onRefresh?.();}
          catch(cause){setError(cause.message);}finally{setBusy(false);}
        }}>启动原节点</button>}
        {task.libtvCanvasUrl&&<button className="secondary" aria-label={task.remoteStatus==='awaiting-confirmation'?'打开原画布':'LibTV 原画布'} title={task.remoteStatus==='awaiting-confirmation'?'打开原画布':'LibTV 原画布'} onClick={()=>api.openExternal(task.libtvCanvasUrl)}>{task.remoteStatus==='awaiting-confirmation'&&!square?'打开原画布':square?<ExternalLink size={14}/>:(task.remoteStatus==='awaiting-canvas'?'打开 LibTV 生成':'LibTV 原画布')}</button>}
        {onReuse && task.source!=='imported' && <button className="secondary" aria-label="复用" title="复用" onClick={() => onReuse(task)}><Copy size={14}/>{!square&&'复用'}</button>}
        {onShare&&task.localResult&&!task.mediaId&&task.status==='success'&&<button className="secondary" aria-label="上传到云端" title="上传到云端" disabled={busy} onClick={async()=>{setBusy(true);setError('');try{await onShare(task);setNotice('已上传到云端');await onRefresh?.();}catch(e){setError(e.message);}finally{setBusy(false);}}}>{inline?<CloudUpload size={14}/>:'上传到云端'}</button>}
        {(task.filePath || task.url) && <button className="secondary" aria-label="下载" title="下载" onClick={() => download(task)}><Download size={14}/>下载</button>}
        {(onClear || onDelete || onDeleteMany) && <button className="card-delete" title="清除这条结果" aria-label={`清除结果 ${task.promptLabel || task.shotLabel || task.id}`} disabled={busy} onClick={() => askClear([task],'删除这条生成记录',!clearable(task))}><Trash2 size={15}/></button>}
      </div>{task.costYuan != null && <small>¥{Number(task.costYuan).toFixed(2)}</small>}</footer>
    </article>)}</div>
    {hasMore&&<button ref={moreResults} type="button" className="secondary generation-result-more" onClick={showMore}>显示更多结果</button>}
    {!tasks.length && !inline && <div className="generation-empty"><Film/><p>还没有生成结果</p></div>}
    {preview && <MediaPreview key={preview.id} item={preview} onClose={closePreview} onDownload={exportTask}/>}
    <DeleteConfirm open={!!cleanup} title={`${cleanup?.label||'清理结果'}（${cleanup?.rows.length||0} 条）？`}
      detail={onDeleteMany||onDelete?`将从${deleteScope||'当前镜头'}移除 ${cleanup?.rows.length||0} 条视频记录及其已共享的云端视频。本机原片、托管文件和分镜提示词保留。已提交任务仍可能继续处理和计费。`:`将从图视生成移除 ${cleanup?.rows.length||0} 条记录。运行中及待核对任务继续后台处理，已完成和失败结果清理本地缓存。另存文件与项目协作视频保留。`}
      confirmLabel="确认删除" busy={busy} error={error} onCancel={() => { if (!busy) { setCleanup(null); setError(''); } }} onConfirm={confirmClear}/>
  </section>;
}
