import {libtvDispatchLabel} from '../../core/libtv.js';
import {refreshLibTVResults} from './libtvResultRefresh.js';
import {useStoryboardVideoImport} from './useStoryboardVideoImport.js';
import {storyboardVideoMatcher} from '../../core/storyboardWorkspaces.js';
import {useWorkspacePolling} from './useWorkspacePolling.js';
import React,{useEffect,useRef,useState} from 'react';
import {Film,RefreshCw,Download,Trash2,CloudUpload,Plus} from 'lucide-react';
import {projectVideoRows,filterProjectVideos,videoLabelCompare,groupProjectVideos,selectedProjectVideos,isFullVideoDownload,shareableProjectVideos,videoResultKey,videoExportId} from '../../core/projectVideoPool.js';
import {generationMediaProfiles} from '../../core/canvasStore.js';
import {GenerationResults} from './GenerationResults.jsx';
import './ProjectVideoPool.css';
import {DeleteConfirm} from './DeleteConfirm.jsx';
import {Dialog} from './GlobalTools.jsx';
import {JianyingDraftExport} from './JianyingDraftExport.jsx';
function poolStatus(row){
 if(row.latest)return '已完成';
 if(row.results.some(task=>task.remoteStatus==='awaiting-confirmation'))return '官网待确认';
 if(row.status==='not-started')return '未生成';
 if(['failed','uncertain'].includes(row.status))return '待处理';
 const active=row.results.filter(task=>['submitting','submitted','downloading'].includes(task.status));
 const phase=active[0]?.provider==='libtv'&&active[0].status==='submitting'&&libtvDispatchLabel(active[0]);
 return phase&&active.every(task=>task.provider==='libtv'&&task.status==='submitting'&&libtvDispatchLabel(task)===phase)?phase:'生成中';
}
export function ProjectVideoPool({project,api,state,accountId,onOpenStoryboard,canDelete=false}){
 const [rows,setRows]=useState([]),[episodes,setEpisodes]=useState(null),[scene,setScene]=useState(''),[automatic,setAutomatic]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const [checking,setChecking]=useState(false);
 const [status,setStatus]=useState('all'),[page,setPage]=useState(1),[opened,setOpened]=useState(null),[selections,setSelections]=useState(()=>new Map()),[deleting,setDeleting]=useState(null),[deleteError,setDeleteError]=useState('');
 const [downloadReport,setDownloadReport]=useState(null),[progress,setProgress]=useState(null),[backgroundDownload,setBackgroundDownload]=useState(false),[uploadConfirm,setUploadConfirm]=useState(null);
 const downloadRequest=useRef(null);
 const [uploading,setUploading]=useState(0),[uploadErrors,setUploadErrors]=useState([]);
 const hiddenKeys=useRef(new Set()),sharedJobs=useRef(new Map()),scope=useRef(null);
 const scopeKey=JSON.stringify([project.id,accountId,project.storyboardVersionId]);scope.current=scopeKey;
 const preferenceKey='xz-video-download-layout:'+String(accountId||'local');
 const [layout,setLayout]=useState(()=>{try{return localStorage.getItem(preferenceKey)==='flat'?'flat':'episodes';}catch{return 'episodes';}});
 const chooseLayout=value=>{setLayout(value);try{localStorage.setItem(preferenceKey,value);}catch{}};
 const imported=useStoryboardVideoImport({api,project,onImported:()=>window.dispatchEvent(new Event('xz-video-pool-refresh'))});
 const remove=async records=>{const result=await api.projectVideoDelete({projectId:project.id,storyboardVersionId:project.storyboardVersionId,ids:records.map(videoExportId)});for(const key of result.removedKeys||[])hiddenKeys.current.add(key);setSelections(old=>new Map([...old].flatMap(([id,keys])=>{const kept=keys.filter(key=>!hiddenKeys.current.has(key));return kept.length!==keys.length&&!kept.length?[]:[[id,kept]];})));setRows(old=>old.map(g=>{const kept=g.results.filter(r=>!hiddenKeys.current.has(videoResultKey(r)));return groupProjectVideos(kept.length?kept:[{...g,status:'not-started'}])[0];}));setNotice(`已删除 ${result.removed} 条${result.errors?.length?'；'+result.errors.join('；'):''}`);window.dispatchEvent(new Event('xz-video-pool-refresh'));return result;};
 useEffect(()=>{
  setSelections(new Map());hiddenKeys.current.clear();sharedJobs.current.clear();setDeleting(null);setOpened(null);
  setRows([]);setEpisodes(null);setScene('');setChecking(false);setUploading(0);setUploadErrors([]);setUploadConfirm(null);
  downloadRequest.current=null;setBusy(false);setBackgroundDownload(false);setDownloadReport(null);setProgress(null);setNotice('');
 },[scopeKey]);
 useEffect(()=>api.onProjectVideoExportProgress?.(value=>{
  if(value.requestId===downloadRequest.current)setProgress(value);
 }),[api]);
 useEffect(()=>{
  let closed=false,timer;
  const input={projectId:project.id,storyboardVersionId:project.storyboardVersionId};
  const read=async()=>{
   try{
    const status=await api.projectVideoDownloadStatus?.(input);
    if(closed||downloadRequest.current)return;
    setBackgroundDownload(!!status?.running);
    if(status?.retryToken&&!status.running)setDownloadReport(status);
    if(status?.running)timer=setTimeout(read,1200);
   }catch(error){if(!closed&&!downloadRequest.current)setError(error.message);}
  };
  void read();
  return()=>{closed=true;clearTimeout(timer);};
 },[scopeKey,api]);
 const latest=useRef({state,project});latest.current={state,project};
 const reads=useRef(null);
 if(reads.current?.scope!==scopeKey)reads.current={scope:scopeKey,tasks:[],cloudMedia:[],mediaAt:0,mediaPending:false,querying:new Set(),waken:false};
 const load=useWorkspacePolling(async current=>{
  const view=reads.current;
  const display=()=>{
   if(!current())return;
   const tasks=view.tasks.map(task=>!task.mediaId&&sharedJobs.current.has(task.id)?{...task,mediaId:sharedJobs.current.get(task.id)}:task);
   setRows(groupProjectVideos(projectVideoRows(latest.current.project,tasks,view.cloudMedia).filter(row=>!hiddenKeys.current.has(videoResultKey(row)))));
  };
  try{
   const tasks=await api.generationList({includeArchived:true,domain:'storyboard',projectId:project.id});
   if(!current())return;
   view.tasks=tasks;display();
   const matchesVersion=storyboardVideoMatcher(latest.current.project);
   if(!view.waken){view.waken=true;void refreshLibTVResults(api,tasks.filter(matchesVersion),{sleepingOnly:true}).catch(()=>{});}
   for(const task of tasks.filter(t=>t.provider!=='libtv'&&t.projectId===project.id&&matchesVersion(t)&&!['success','failed'].includes(t.status)&&t.remoteStatus!=='awaiting-confirmation'&&(t.jobId||t.status==='downloading'))){
    if(view.querying.has(task.id)||task.nextPollAt&&task.nextPollAt>Date.now())continue;
    const profile=generationMediaProfiles(latest.current.state,'video').find(p=>p.id===task.profileId);
    if(!profile&&task.provider!=='libtv')continue;
    view.querying.add(task.id);
    void api.generationRefresh({id:task.id,background:true,apiKey:profile?.apiKey,endpoint:profile?.endpoint}).then(updated=>{
     if(current()&&updated?.id===task.id){view.tasks=view.tasks.map(row=>row.id===updated.id?updated:row);display();}
    }).catch(e=>{if(current())setError('原任务查询暂未完成：'+e.message);}).finally(()=>view.querying.delete(task.id));
   }
   if(!view.mediaPending&&Date.now()-view.mediaAt>30000){
    view.mediaPending=true;
    void api.collabListMedia({projectId:project.id}).then(media=>{
     view.cloudMedia=media;view.mediaAt=Date.now();display();
    }).catch(e=>{if(current())setError('云端视频读取暂未完成，本机提交记录仍正常显示：'+e.message);}).finally(()=>{view.mediaPending=false;});
   }
  }catch(e){if(current())setError(e.message);}
 },{scope:scopeKey,delay:4000,repeat:automatic});
 useEffect(()=>{
  setError('');
  const reload=()=>{reads.current.mediaAt=0;void load({afterCurrent:true});};
  window.addEventListener('xz-video-pool-refresh',reload);
  return()=>window.removeEventListener('xz-video-pool-refresh',reload);
 },[scopeKey,load]);
 useEffect(()=>api.onLibTVResult?.(row=>{
  if(row.kind==='video'&&row.projectId===project.id&&String(row.referenceAccountId)===String(accountId))void load({afterCurrent:true});
 }),[api,project.id,accountId,load]);
 const refreshOriginalVideos=async()=>{
  setChecking(true);setError('');
  const expected=scopeKey;
  try{
   reads.current.mediaAt=0;
   await load({afterCurrent:true});
   if(scope.current!==expected)return;
   await refreshLibTVResults(api,reads.current.tasks.filter(storyboardVideoMatcher(project)));
  }catch(error){if(scope.current===expected)setError(error.message);}
  finally{if(scope.current===expected){setChecking(false);void load({afterCurrent:true});}}
 };
 const scoped=filterProjectVideos(rows,{episodes,scene}),active=rows.find(row=>row.id===opened);
 const episodeOptions=[...new Set(rows.map(row=>row.episode).filter(Boolean))].sort((a,b)=>a-b);
 const singleEpisode=episodes?.length===1?episodes[0]:null;
 const selectEpisodes=next=>{setEpisodes(next);setScene('');};
 const toggleEpisode=value=>{
  setEpisodes(previous=>{
   const selected=previous??episodeOptions;
   return selected.includes(value)?selected.filter(ep=>ep!==value):[...selected,value];
  });
  setScene('');
 };
 const groups=[['all','全部',()=>true],['success','已完成',r=>r.status==='success'],['active','生成中',r=>r.results.some(t=>['submitted','submitting','downloading'].includes(t.status))],['failed','待处理',r=>r.results.some(t=>['failed','uncertain'].includes(t.status))],['not-started','未生成',r=>r.status==='not-started']];
 const shown=scoped.filter(groups.find(g=>g[0]===status)[2]);
 const successful=selectedProjectVideos(shown,selections),activeSuccessful=active?selectedProjectVideos([active],selections):[];
 const fullDownload=isFullVideoDownload(rows,successful,{episodes,scene,status});
 const rangeName=scene?'本场':singleEpisode?'本集':'所选';
 const draftShotIds=[...new Set(scoped.filter(group=>!group.successful.length||selectedProjectVideos([group],selections).length).map(group=>group.shotId).filter(Boolean))];
 const uploadable=shareableProjectVideos(shown,selections),activeUploadable=active?shareableProjectVideos([active],selections):[];
 const canImport=canDelete&&typeof api.projectVideoImport==='function';
 const canUpload=canDelete&&project.storageMode!=='local'&&!project.locked;
 const chooseAll=groups=>setSelections(old=>{const next=new Map(old);for(const group of groups)next.delete(group.id);return next;});
 const clearSelection=groups=>setSelections(old=>{const next=new Map(old);for(const group of groups)next.set(group.id,[]);return next;});
 const chooseLatest=group=>setSelections(old=>new Map(old).set(group.id,group.latest?[videoResultKey(group.latest)]:[]));
 const toggleResult=(group,result)=>setSelections(old=>{
  const keys=old.get(group.id)??group.successful.map(videoResultKey),key=videoResultKey(result);
  return new Map(old).set(group.id,keys.includes(key)?keys.filter(value=>value!==key):[...keys,key]);
 });
 const pages=Math.max(1,Math.ceil(shown.length/60)),currentPage=Math.min(page,pages),visible=shown.slice((currentPage-1)*60,currentPage*60);
 const deletableRecords=shown.flatMap(group=>{
  if(!group.successful.length)return [];
  return group.results.filter(row=>selections.has(group.id)
   ?selections.get(group.id).includes(videoResultKey(row))
   :row.status==='success');
 });
 useEffect(()=>setPage(1),[episodes,scene,status,scopeKey]);
 const download=async({target=successful,wrapProject=fullDownload,retry}={})=>{
  if(downloadRequest.current||backgroundDownload)return;
  const previous=downloadReport,requestId=crypto.randomUUID();
  downloadRequest.current=requestId;
  setBusy(true);setNotice('');setError('');setUploadErrors([]);setDownloadReport(null);
  setProgress({total:retry?retry.failures.length:target.length,completed:0,failed:0,label:''});
  try{
   const input={projectId:project.id,storyboardVersionId:project.storyboardVersionId,requestId};
   const result=await api.projectVideoExport(retry?{...input,retryToken:retry.retryToken}:{...input,ids:target.map(videoExportId),labels:target.map(row=>row.label),layout,wrapProject});
   if(scope.current!==scopeKey||downloadRequest.current!==requestId)return;
   if(!result){setDownloadReport(previous);return;}
   const failures=(result.failures??[]).map(row=>({...row,label:row.label||'未标号'}));
   setDownloadReport({...result,failures});
  }catch(error){
   if(scope.current===scopeKey&&downloadRequest.current===requestId){
    setError(error.message);
    try{
     const pending=await api.projectVideoDownloadStatus?.({projectId:project.id,storyboardVersionId:project.storyboardVersionId});
     if(scope.current===scopeKey&&downloadRequest.current===requestId)setDownloadReport(pending?.retryToken?pending:previous);
    }catch{if(scope.current===scopeKey&&downloadRequest.current===requestId)setDownloadReport(previous);}
   }
  }finally{
   if(downloadRequest.current===requestId){downloadRequest.current=null;setBusy(false);setProgress(null);}
  }
 };
 const clearDownload=async()=>{
  if(!downloadReport?.retryToken||busy||backgroundDownload)return;
  try{
   await api.projectVideoDownloadClear({projectId:project.id,storyboardVersionId:project.storyboardVersionId,retryToken:downloadReport.retryToken});
   if(scope.current===scopeKey)setDownloadReport(value=>value?.retryToken===downloadReport.retryToken?null:value);
  }catch(error){if(scope.current===scopeKey)setError(error.message);}
 };
 const upload=async(target)=>{
  const requestScope=scopeKey;
  setUploading(target.length);setError('');setNotice('');setUploadErrors([]);
  try{
   const result=await api.projectVideoShare({projectId:project.id,storyboardVersionId:project.storyboardVersionId,jobIds:target.map(row=>row.id)});
   if(scope.current!==requestScope)return;
   const published=new Map(result.shared.map(row=>[row.jobId,row.mediaId]));
   for(const [jobId,mediaId] of published)sharedJobs.current.set(jobId,mediaId);
   setRows(old=>groupProjectVideos(old.flatMap(group=>group.results.length?group.results.map(row=>row.localResult&&published.has(row.id)?{...row,mediaId:published.get(row.id)}:row):[group])));
   setNotice('已上传 '+result.shared.length+' 条'+(result.errors.length?'，'+result.errors.length+' 条失败':''));
   setUploadErrors(result.errors.map(({jobId,message})=>({jobId,label:target.find(row=>row.id===jobId)?.label,message})));
   window.dispatchEvent(new Event('xz-video-pool-refresh'));
  }catch(error){
   if(scope.current===requestScope)setError(error.message);
  }finally{
   if(scope.current===requestScope)setUploading(0);
  }
 };
 const uploadButton=(target,label)=>canUpload&&<button className="secondary" disabled={busy||!!uploading||!target.length} onClick={()=>setUploadConfirm({target,label})}><CloudUpload size={15}/>{uploading?'上传中（'+uploading+'）':'上传到云端（'+target.length+'）'}</button>;
 const deleteLabels=[...new Set((deleting||[]).map(row=>row.label||row.shotLabel).filter(Boolean))];
 const deleteRange=deleteLabels.length>3?deleteLabels.slice(0,3).join('、')+' 等 '+deleteLabels.length+' 个镜头':deleteLabels.join('、');
 const failureGroups=Map.groupBy(downloadReport?.failures||[],row=>row.reason);
 const feedback=<>{backgroundDownload&&!progress&&<p role="status" className="video-pool-download-progress">已有下载进行中</p>}{progress&&<p role="status" className="video-pool-download-progress">
  正在下载 {progress.completed+progress.failed}/{progress.total} · 已完成 {progress.completed}{progress.label?' · '+progress.label:''}
 </p>}{downloadReport&&<div className="video-pool-download-report">
  <div className="video-pool-download-summary"><span role="status">{downloadReport.failures.length?'':'下载齐全 · '}已下载 {downloadReport.downloaded??downloadReport.completed} 条{downloadReport.skipped?'，已存在跳过 '+downloadReport.skipped+' 条':''}{downloadReport.failures.length?'，'+downloadReport.failures.length+' 条未完成':''}</span>
  {downloadReport.retryToken&&<button disabled={busy||backgroundDownload||!!uploading} onClick={()=>download({retry:downloadReport})}>仅重试未完成</button>}{downloadReport.retryToken&&<button disabled={busy||backgroundDownload} onClick={clearDownload}>忽略未完成</button>}</div>
  {downloadReport.watermarkNotice&&<p>{downloadReport.watermarkNotice}</p>}
  {!!failureGroups.size&&<details><summary>查看未完成镜头</summary><ul>{[...failureGroups].map(([reason,items])=><li key={reason}><strong>{reason}</strong><span>{[...new Set(items.map(row=>row.label))].join('、')}</span></li>)}</ul></details>}
 </div>}{error&&<p role="alert" className="collab-error">{error}</p>}{notice&&<p role="status">{notice}</p>}{!!uploadErrors.length&&<details className="video-pool-upload-errors"><summary>查看上传失败原因</summary><ul>{uploadErrors.map(row=><li key={row.jobId}>{row.label} · {row.message}</li>)}</ul></details>}</>;
 return <section className="project-video-pool"><header><h2>视频池</h2><div className="video-pool-header-actions"><label className="video-pool-check"><input type="checkbox" checked={automatic} onChange={e=>setAutomatic(e.target.checked)}/>自动刷新</label><button aria-label="刷新视频状态" disabled={checking} aria-busy={checking} onClick={refreshOriginalVideos}><RefreshCw size={15}/>{checking?'核验中…':'刷新'}</button><button className="secondary" disabled={busy||!shown.some(g=>g.successful.length)} onClick={()=>chooseAll(shown)}>全选分镜</button><button className="secondary" disabled={busy||!successful.length} onClick={()=>clearSelection(shown)}>取消全选</button>{canDelete&&<button className="danger secondary" disabled={busy||!!uploading||!deletableRecords.length} onClick={()=>{setDeleteError('');setDeleting(deletableRecords);}}><Trash2 size={15}/>删除所选（{deletableRecords.length}）</button>}{uploadButton(uploadable,fullDownload?'全剧':rangeName)}
  <JianyingDraftExport key={scopeKey} api={api} label="导出剪映草稿" disabled={busy||!draftShotIds.length} help selection={{projectId:project.id,storyboardVersionId:project.storyboardVersionId,ids:selectedProjectVideos(scoped,selections).map(videoExportId),scopeShotIds:draftShotIds}}/>
  <button className="primary" disabled={busy||backgroundDownload||!!uploading||!successful.length} onClick={()=>download()}><Download size={15}/>{progress?'正在下载…':`下载${fullDownload?'全剧':rangeName}（${successful.length}）`}</button></div></header>
 <div className="video-pool-toolbar"><div className="video-pool-status-tabs" role="group" aria-label="视频状态">{groups.map(([key,label,matches])=><button key={key} aria-pressed={key===status} onClick={()=>setStatus(key)}>{label}<span>{scoped.filter(matches).length}</span></button>)}</div><details className="video-pool-episode-picker"><summary aria-label="视频池集数">
  {episodes===null?'全剧':singleEpisode?'第 '+singleEpisode+' 集':'已选 '+episodes.length+' 集'}
 </summary><div className="video-pool-episode-options">
  <div><button type="button" onClick={()=>selectEpisodes(null)}>全剧</button><button type="button" onClick={()=>selectEpisodes(episodeOptions)}>全选</button><button type="button" onClick={()=>selectEpisodes([])}>清空</button></div>
  <fieldset><legend className="sr-only">选择集数</legend>{episodeOptions.map(ep=><label key={ep}><input type="checkbox" checked={episodes===null||episodes.includes(ep)} onChange={()=>toggleEpisode(ep)}/>第 {ep} 集</label>)}</fieldset>
 </div></details><label>场景<select aria-label="视频池场景" value={scene} disabled={!singleEpisode} onChange={e=>setScene(e.target.value)}><option value="">全部场景</option>{singleEpisode&&[...new Set(filterProjectVideos(rows,{episodes:[singleEpisode]}).map(r=>r.scene).filter(Boolean))].sort(videoLabelCompare).map(s=><option key={s}>{s}</option>)}</select></label><label>下载方式<select aria-label="视频下载方式" value={layout} onChange={event=>chooseLayout(event.target.value)}><option value="episodes">按集分文件夹</option><option value="flat">平铺文件</option></select></label></div>
 {!active&&feedback}
 {!shown.length&&<div className="video-pool-empty"><Film size={30} aria-hidden="true"/><p>{!rows.length?'暂无分镜':'没有符合筛选的视频'}</p></div>}
 <div className="video-pool-grid">{visible.map(row=><article className="video-pool-row video-pool-row--waiting" key={row.id}><button className="video-pool-placeholder" aria-label={`查看 ${row.label} 的生成结果`} onClick={()=>setOpened(row.id)}><Film size={27} aria-hidden="true"/><span>{row.successful.length?`已有生成结果 ${row.successful.length}`:row.results.length?`生成记录 ${row.results.length}`:'未生成'}</span></button><header><label className="video-pool-shot-check"><input type="checkbox" aria-label={'选择分镜 '+row.label} checked={selectedProjectVideos([row],selections).length>0} disabled={busy||!!uploading||!row.successful.length} onChange={event=>event.target.checked?chooseAll([row]):clearSelection([row])}/><h3>{row.label}</h3></label>{canDelete&&selectedProjectVideos([row],selections).length>0&&<button className="video-pool-delete" aria-label={'删除 '+row.label+' 的所选生成记录'} disabled={busy||!!uploading} onClick={()=>{setDeleteError('');setDeleting(selectedProjectVideos([row],selections));}}><Trash2 size={14}/></button>}<span>{poolStatus(row)}</span></header></article>)}</div>
 {active&&<Dialog open title={`${active.label} · 生成结果 ${active.results.length}`} className="video-pool-results-dialog" onClose={()=>setOpened(null)}><div className="video-pool-dialog-actions"><button disabled={!active.results.length} onClick={()=>chooseAll([active])}>全部成功视频</button><button disabled={!activeSuccessful.length} onClick={()=>clearSelection([active])}>取消全选</button><button disabled={!active.successful.length} onClick={()=>chooseLatest(active)}>仅选最新</button><button onClick={()=>onOpenStoryboard?.(active)}>前往分镜</button>{canImport&&active.shotId&&<button type="button" className="video-pool-import" aria-label="导入本地视频" disabled={imported.busy} aria-busy={imported.busy} onClick={()=>imported.importVideo(active.shotId)}><Plus size={15}/>导入视频</button>}{uploadButton(activeUploadable,active.label)}<button className="primary" disabled={busy||backgroundDownload||!!uploading||!activeSuccessful.length} onClick={()=>download({target:activeSuccessful,wrapProject:false})}><Download size={15}/>下载所选（{activeSuccessful.length}）</button></div><div className="video-pool-download-feedback">{feedback}{imported.error&&<p role="alert" className="collab-error">{imported.error}</p>}{imported.notice&&<p role="status">{imported.notice}</p>}</div><GenerationResults tasks={active.results} api={api} canStartOriginal={canImport} onRefresh={()=>window.dispatchEvent(new Event('xz-video-pool-refresh'))} selectedKeys={selections.get(active.id)??active.successful.map(videoResultKey)} deleteScope={`当前镜头 ${active.label}`} onSelect={r=>toggleResult(active,r)} onDeleteMany={canDelete&&!uploading&&!busy?remove:undefined} latestId={active.latest?.id}/></Dialog>}
 <DeleteConfirm open={!!deleting} title={`删除所选生成记录（${deleting?.length||0} 条）？`} detail={`将从当前提示词版本的 ${deleteRange}中移除 ${deleting?.length||0} 条所选记录及其已共享的云端视频。本机原片、托管文件和分镜提示词保留。已提交任务仍可能继续处理和计费。`} busy={busy} error={deleteError} onCancel={()=>!busy&&setDeleting(null)} onConfirm={async()=>{if(busy)return;setBusy(true);setDeleteError('');try{const result=await remove(deleting);setDeleting(null);setNotice(`已删除 ${result.removed} 条${result.errors?.length?'；'+result.errors.join('；'):''}`);}catch(e){setDeleteError(e.message);}finally{setBusy(false);}}}/>
 {uploadConfirm&&<Dialog open title={'上传所选视频（'+uploadConfirm.target.length+' 条）'} onClose={()=>setUploadConfirm(null)}>
  <p>将「{uploadConfirm.label}」所选的 {uploadConfirm.target.length} 条视频共享给当前项目成员。</p>
  <div className="modal-actions"><button onClick={()=>setUploadConfirm(null)}>取消</button><button className="primary" onClick={()=>{const {target}=uploadConfirm;setUploadConfirm(null);void upload(target);}}>确认上传</button></div>
 </Dialog>}
 {pages>1&&<nav className="video-pool-pagination" aria-label="视频池分页"><button disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>上一页</button><span>{currentPage} / {pages}</span><button disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)}>下一页</button></nav>}
 </section>;
}
