import {useStoryboardVideoImport} from './useStoryboardVideoImport.js';
import {storyboardVideoMatcher} from '../../core/storyboardWorkspaces.js';
import {useWorkspacePolling} from './useWorkspacePolling.js';
import React,{useEffect,useRef,useState} from 'react';
import {Film,RefreshCw,Download,Trash2,CloudUpload,Plus} from 'lucide-react';
import {projectVideoRows,filterProjectVideos,videoLabelCompare,groupProjectVideos,selectedProjectVideos,shareableProjectVideos,videoResultKey,videoExportId} from '../../core/projectVideoPool.js';
import {generationMediaProfiles} from '../../core/canvasStore.js';
import {GenerationResults} from './GenerationResults.jsx';
import './ProjectVideoPool.css';
import {DeleteConfirm} from './DeleteConfirm.jsx';
import {Dialog} from './GlobalTools.jsx';
import {JianyingDraftExport} from './JianyingDraftExport.jsx';
export function ProjectVideoPool({project,api,state,accountId,onOpenStoryboard,canDelete=false}){
 const [rows,setRows]=useState([]),[episode,setEpisode]=useState(''),[scene,setScene]=useState(''),[automatic,setAutomatic]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const [status,setStatus]=useState('all'),[page,setPage]=useState(1),[opened,setOpened]=useState(null),[selections,setSelections]=useState(()=>new Map()),[deleting,setDeleting]=useState(null),[deleteError,setDeleteError]=useState('');
 const [uploading,setUploading]=useState(0),[uploadErrors,setUploadErrors]=useState([]);
 const hiddenKeys=useRef(new Set()),sharedJobs=useRef(new Map()),scope=useRef(null);
 const scopeKey=JSON.stringify([project.id,accountId,project.storyboardVersionId]);scope.current=scopeKey;
 const preferenceKey='xz-video-download-layout:'+String(accountId||'local');
 const [layout,setLayout]=useState(()=>{try{return localStorage.getItem(preferenceKey)==='flat'?'flat':'episodes';}catch{return 'episodes';}});
 const chooseLayout=value=>{setLayout(value);try{localStorage.setItem(preferenceKey,value);}catch{}};
 const imported=useStoryboardVideoImport({api,project,onImported:()=>window.dispatchEvent(new Event('xz-video-pool-refresh'))});
 const remove=async records=>{const result=await api.projectVideoDelete({projectId:project.id,storyboardVersionId:project.storyboardVersionId,ids:records.map(videoExportId)});for(const key of result.removedKeys||[])hiddenKeys.current.add(key);setSelections(old=>new Map([...old].flatMap(([id,keys])=>{const kept=keys.filter(key=>!hiddenKeys.current.has(key));return kept.length!==keys.length&&!kept.length?[]:[[id,kept]];})));setRows(old=>old.map(g=>{const kept=g.results.filter(r=>!hiddenKeys.current.has(videoResultKey(r)));return groupProjectVideos(kept.length?kept:[{...g,status:'not-started'}])[0];}));setNotice(`已删除 ${result.removed} 条${result.errors?.length?'；'+result.errors.join('；'):''}`);window.dispatchEvent(new Event('xz-video-pool-refresh'));return result;};
 useEffect(()=>{setSelections(new Map());hiddenKeys.current.clear();sharedJobs.current.clear();setDeleting(null);setOpened(null);setRows([]);setEpisode('');setScene('');setUploading(0);setUploadErrors([]);},[project.id,accountId]);
 const latest=useRef({state,project});latest.current={state,project};
 const reads=useRef(null);
 if(reads.current?.scope!==scopeKey)reads.current={scope:scopeKey,tasks:[],cloudMedia:[],mediaAt:0,mediaPending:false,querying:new Set()};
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
   for(const task of tasks.filter(t=>t.projectId===project.id&&matchesVersion(t)&&!['success','failed'].includes(t.status)&&(t.jobId||t.status==='downloading'))){
    if(view.querying.has(task.id)||task.nextPollAt&&task.nextPollAt>Date.now())continue;
    const profile=generationMediaProfiles(latest.current.state,'video').find(p=>p.id===task.profileId);
    if(!profile&&task.provider!=='libtv')continue;
    view.querying.add(task.id);
    void api.generationRefresh({id:task.id,apiKey:profile?.apiKey,endpoint:profile?.endpoint}).then(updated=>{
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
 const scoped=filterProjectVideos(rows,{episode,scene}),successful=selectedProjectVideos(scoped,selections),active=rows.find(r=>r.id===opened);
 const draftShotIds=[...new Set(scoped.filter(group=>!group.successful.length||!selections.has(group.id)||selections.get(group.id).length).map(group=>group.shotId).filter(Boolean))];
 const uploadable=shareableProjectVideos(scoped,selections),activeUploadable=active?shareableProjectVideos([active],selections):[];
 const canImport=canDelete&&typeof api.projectVideoImport==='function';
 const canUpload=canDelete&&project.storageMode!=='local'&&!project.locked;
 const chooseAll=(groups,includeUnfinished=false)=>setSelections(old=>{const next=new Map(old);for(const g of groups)next.set(g.id,(includeUnfinished?g.results:g.successful).map(videoResultKey));return next;});
 const chooseLatest=group=>setSelections(old=>{const next=new Map(old);if(group)next.delete(group.id);else next.clear();return next;});
 const toggleResult=(group,result)=>setSelections(old=>{const next=new Map(old),keys=old.get(group.id)||group.latest&&[videoResultKey(group.latest)]||[],key=videoResultKey(result);next.set(group.id,keys.includes(key)?keys.filter(k=>k!==key):[...keys,key]);return next;});
 const groups=[['all','全部',()=>true],['success','已完成',r=>r.status==='success'],['active','生成中',r=>r.results.some(t=>['submitted','submitting','downloading'].includes(t.status))],['failed','待处理',r=>r.results.some(t=>['failed','uncertain'].includes(t.status))],['not-started','未生成',r=>r.status==='not-started']];
 const shown=scoped.filter(groups.find(g=>g[0]===status)[2]),pages=Math.max(1,Math.ceil(shown.length/60)),currentPage=Math.min(page,pages),visible=shown.slice((currentPage-1)*60,currentPage*60);
 const deletableRecords=shown.flatMap(g=>g.results.filter(r=>status==='success'?r.status==='success':status==='active'?['submitted','submitting','downloading'].includes(r.status):status==='failed'?['failed','uncertain'].includes(r.status):true));
 useEffect(()=>setPage(1),[episode,scene,status,project.id]);
 const download=async(target=successful)=>{setBusy(true);setError('');try{const result=await api.projectVideoExport({projectId:project.id,storyboardVersionId:project.storyboardVersionId,ids:target.map(videoExportId),layout});if(result)setNotice(`已下载 ${result.completed} 条${result.errors.length?`，${result.errors.length} 条未完成：${result.errors.join('；')}`:''}${result.watermarkNotice?' · '+result.watermarkNotice:''}`);}catch(e){setError(e.message);}finally{setBusy(false);}};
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
 const uploadButton=target=>canUpload&&<button className="secondary" disabled={busy||!!uploading||!target.length} onClick={()=>upload(target)}><CloudUpload size={15}/>{uploading?'上传中（'+uploading+'）':'上传到云端（'+target.length+'）'}</button>;
 const feedback=<>{error&&<p role="alert" className="collab-error">{error}</p>}{notice&&<p role="status">{notice}</p>}{!!uploadErrors.length&&<details className="video-pool-upload-errors"><summary>查看上传失败原因</summary><ul>{uploadErrors.map(row=><li key={row.jobId}>{row.label} · {row.message}</li>)}</ul></details>}</>;
 return <section className="project-video-pool"><header><h2>视频池</h2><div className="video-pool-header-actions"><label className="video-pool-check"><input type="checkbox" checked={automatic} onChange={e=>setAutomatic(e.target.checked)}/>自动刷新</label><button aria-label="刷新视频状态" onClick={()=>window.dispatchEvent(new Event('xz-video-pool-refresh'))}><RefreshCw size={15}/>刷新</button><button className="secondary" disabled={busy||!scoped.some(g=>g.successful.length)} onClick={()=>chooseAll(scoped)}>一键全选</button><button className="secondary" disabled={busy} onClick={()=>chooseLatest()}>恢复最新</button>{canDelete&&<button className="danger secondary" disabled={busy||!!uploading||!deletableRecords.length} onClick={()=>{setDeleteError('');setDeleting(deletableRecords);}}><Trash2 size={15}/>删除全部</button>}{uploadButton(uploadable)}
  <JianyingDraftExport key={scopeKey} api={api} label="导出剪映草稿" disabled={busy||!draftShotIds.length} help selection={{projectId:project.id,storyboardVersionId:project.storyboardVersionId,ids:successful.map(videoExportId),scopeShotIds:draftShotIds}}/>
  <button className="primary" disabled={busy||!successful.length} onClick={()=>download()}><Download size={15}/>{busy?'正在下载…':`下载${scene?'本场':episode?'本集':'全剧'}（${successful.length}）`}</button></div></header>
 <div className="video-pool-toolbar"><div className="video-pool-status-tabs" role="group" aria-label="视频状态">{groups.map(([key,label,matches])=><button key={key} aria-pressed={key===status} onClick={()=>setStatus(key)}>{label}<span>{scoped.filter(matches).length}</span></button>)}</div><label>集数<select aria-label="视频池集数" value={episode} onChange={e=>{setEpisode(e.target.value);setScene('');}}><option value="">全剧</option>{[...new Set(rows.map(r=>r.episode).filter(Boolean))].sort((a,b)=>a-b).map(ep=><option key={ep} value={ep}>第 {ep} 集</option>)}</select></label><label>场景<select aria-label="视频池场景" value={scene} disabled={!episode} onChange={e=>setScene(e.target.value)}><option value="">全部场景</option>{[...new Set(filterProjectVideos(rows,{episode}).map(r=>r.scene).filter(Boolean))].sort(videoLabelCompare).map(s=><option key={s}>{s}</option>)}</select></label><label>下载方式<select aria-label="视频下载方式" value={layout} onChange={event=>chooseLayout(event.target.value)}><option value="episodes">按集分文件夹</option><option value="flat">平铺项目文件夹</option></select></label></div>
 {!active&&feedback}
 {!shown.length&&<div className="video-pool-empty"><Film size={30} aria-hidden="true"/><p>{!rows.length?'暂无分镜':'没有符合筛选的视频'}</p></div>}
 <div className="video-pool-grid">{visible.map(row=><article className="video-pool-row video-pool-row--waiting" key={row.id}><button className="video-pool-placeholder" aria-label={`查看 ${row.label} 的生成结果`} onClick={()=>setOpened(row.id)}><Film size={27} aria-hidden="true"/><span>{row.successful.length?`已有生成结果 ${row.successful.length}`:row.results.length?`生成记录 ${row.results.length}`:'未生成'}</span></button><header><h3>{row.label}</h3>{canDelete&&!!row.results.length&&<button className="video-pool-delete" aria-label={`删除 ${row.label} 的全部生成记录`} disabled={!!uploading} onClick={()=>{setDeleteError('');setDeleting(row.results);}}><Trash2 size={14}/></button>}<span>{row.latest?'已完成':row.status==='not-started'?'未生成':['failed','uncertain'].includes(row.status)?'待处理':'生成中'}</span></header></article>)}</div>
 {active&&<Dialog open title={`${active.label} · 生成结果 ${active.results.length}`} className="video-pool-results-dialog" onClose={()=>setOpened(null)}><div className="video-pool-dialog-actions"><button disabled={!active.results.length} onClick={()=>chooseAll([active],true)}>一键全选</button><button disabled={!active.successful.length} onClick={()=>chooseLatest(active)}>采用最新</button><button onClick={()=>onOpenStoryboard?.(active)}>前往分镜</button>{canImport&&active.shotId&&<button type="button" className="video-pool-import" aria-label="导入本地视频" disabled={imported.busy} aria-busy={imported.busy} onClick={()=>imported.importVideo(active.shotId)}><Plus size={15}/>导入视频</button>}{uploadButton(activeUploadable)}<button className="primary" disabled={busy||!selectedProjectVideos([active],selections).length} onClick={()=>download(selectedProjectVideos([active],selections))}><Download size={15}/>下载所选（{selectedProjectVideos([active],selections).length}）</button></div><div className="video-pool-download-feedback">{feedback}{imported.error&&<p role="alert" className="collab-error">{imported.error}</p>}{imported.notice&&<p role="status">{imported.notice}</p>}</div><GenerationResults tasks={active.results} api={api} onRefresh={()=>window.dispatchEvent(new Event('xz-video-pool-refresh'))} selectedKeys={selections.get(active.id)??(active.latest?[videoResultKey(active.latest)]:[])} deleteScope={`当前镜头 ${active.label}`} onSelect={r=>toggleResult(active,r)} onDeleteMany={canDelete&&!uploading?remove:undefined} latestId={active.latest?.id}/></Dialog>}
 <DeleteConfirm open={!!deleting} title={`删除所选生成记录（${deleting?.length||0} 条）？`} detail={`将从当前提示词版本的${scene?'本场':episode?'本集':'全剧'}移除 ${deleting?.length||0} 条所选记录及其已共享的云端视频。本机原片、托管文件和分镜提示词保留。已提交任务仍可能继续处理和计费。`} busy={busy} error={deleteError} onCancel={()=>!busy&&setDeleting(null)} onConfirm={async()=>{if(busy)return;setBusy(true);setDeleteError('');try{const result=await remove(deleting);setDeleting(null);setNotice(`已删除 ${result.removed} 条${result.errors?.length?'；'+result.errors.join('；'):''}`);}catch(e){setDeleteError(e.message);}finally{setBusy(false);}}}/>
 {pages>1&&<nav className="video-pool-pagination" aria-label="视频池分页"><button disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>上一页</button><span>{currentPage} / {pages}</span><button disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)}>下一页</button></nav>}
 </section>;
}
