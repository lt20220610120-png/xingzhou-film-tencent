import React,{useState} from 'react';
import {isDirectorBatchActive,MAX_DIRECTOR_SCENES_IN_FLIGHT} from '../../core/directorBatchGeneration.js';
import {useRememberedState} from '../useRememberedState.js';
import {DEFAULT_DIRECTOR_PACE,directorPaceLabel,normalizeDirectorPace} from '../../core/directorDurationPolicy.js';
import {directorBatchCalibration} from '../../core/directorSceneBudget.js';
import {normalizeVideoDurationLimit,VIDEO_DURATION_LIMITS} from '../../core/videoDurationMetadata.js';
import {Dialog} from './GlobalTools.jsx';
import {flushEditing} from '../editing.js';
import {FormattedText} from '../components/FormattedText.jsx';

export function DirectorBatchPanel({project,accountId,skill,profile,estimateProfileId,maxDurationSeconds,pace=DEFAULT_DIRECTOR_PACE,calibration,quickGeneration,onJump,onEstimatePending,estimateBusy=false,estimateStatus,durationSummary=[],disabled,segmentationMode='auto',sceneBusy=false}){
 const [opened,setOpened]=useState(false),[preparing,setPreparing]=useState(false);
 const [preview,setPreview]=useState(null),[policy,setPolicy]=useState('missing-only'),[error,setError]=useState('');
 const [settingsJson,setSettingsJson]=useRememberedState(`xz-director-batch-settings:${accountId||'local'}:${project.id}`,JSON.stringify({concurrency:segmentationMode==='manual'?2:'all'}));
 let settings;try{settings=JSON.parse(settingsJson);}catch{settings={};}
 const defaultDuration=normalizeVideoDurationLimit(maxDurationSeconds);
 const [durationOverride,setDurationOverride]=useState(null);
 const batchDuration=durationOverride??defaultDuration;
 const batchCalibration=directorBatchCalibration(calibration,batchDuration);
 const batchPace=normalizeDirectorPace(segmentationMode==='auto'?calibration?.pace:pace);
 const durationLabel=value=>value===0?'自动估算（单条最高35秒）':`最高 ${value} 秒`;
 const concurrency=Number.isInteger(settings.concurrency)&&settings.concurrency>0?Math.min(settings.concurrency,MAX_DIRECTOR_SCENES_IN_FLIGHT):'all';
 const concurrencyLabel=value=>value==='all'?`自动排队（最多 ${MAX_DIRECTOR_SCENES_IN_FLIGHT} 场并发）`:`${Math.min(value,MAX_DIRECTOR_SCENES_IN_FLIGHT)} 场并发`;
 const batch=quickGeneration?.getProjectBatch(project.id),active=isDirectorBatchActive(batch);
 const overloads=durationSummary.filter(row=>row.overload),overloadedPrompts=overloads.reduce((total,row)=>total+row.overload,0);
 const bookEstimate=estimateStatus&&!estimateStatus.episodeId?estimateStatus:null;
 const invoke=async operation=>{setError('');try{await operation();}catch(e){setError(e.message);}};
 const makePreview=(updates={})=>{flushEditing();return quickGeneration.previewBatch({project:quickGeneration.getCloudProject?.(project.id)||project,skill,profile,estimateProfileId,maxDurationSeconds:batchDuration,pace:batchPace,timingScale:segmentationMode==='auto'?batchCalibration?.timingScale:undefined,concurrency,existingPolicy:policy,segmentationMode,...updates});};
 const changeSettings=updates=>{setSettingsJson(JSON.stringify({concurrency,...updates}));setPreview(null);};
 const open=()=>{setDurationOverride(null);setOpened(true);setPreview(null);setError('');};
 const prepare=()=>invoke(async()=>{setPreparing(true);try{setPreview(await makePreview());}finally{setPreparing(false);}});
 const start=()=>invoke(async()=>{const plan=preview;setOpened(false);try{await quickGeneration.startBatch(plan);setPreview(null);}catch(e){setOpened(true);throw e;}});
 const status={preview:'待开始',running:'正在生成',pausing:'正在保存并发请求，完成后暂停',paused:'已暂停，可以继续',completed:'整本任务已完成','completed-with-errors':'本轮已结束，部分场景需处理',cancelled:'任务已结束'};
 const rowStatus={pending:'待处理',running:'处理中',completed:'已保存',skipped:'跳过',stale:'需重新建立任务',failed:'失败，可继续',paused:'已暂停'};
 return <div className="director-batch-launcher"><button className="primary" onClick={open} disabled={!quickGeneration}>{active?`整本生成 · ${batch.targets.filter(t=>t.status==='completed').length}/${batch.targets.filter(t=>t.status!=='skipped').length}`:batch&&['paused','completed-with-errors'].includes(batch.phase)?'继续整本任务':'一键生成整本提示词'}</button>
 {batch&&!active&&overloads.length>0&&<button type="button" className="secondary" title="定位首个超载场景" onClick={()=>onJump?.(overloads[0].episodeId,overloads[0].sceneLabel)}>超载 {overloads.length} 场 · 定位</button>}
 <Dialog open={opened} title="生成整本提示词" onClose={()=>setOpened(false)} className="director-batch-dialog"><section className="director-batch-panel" aria-label="整本剧本生成">
  <p>{segmentationMode==='manual'?'沿用人工划分的集、场景和（1）（2）分段；每场一次运行所选完整 Skill，不重新拆分。没有分段标记的场景生成一条。':'沿用已划分的集与场景，各场自动分析视频分段后生成提示词。'}生成结果先保存本地，实时协作连接后自动同步给项目成员。</p>
  <div className="director-batch-heading"><div className="director-batch-purpose"><strong>整本提示词</strong><small>按场景并发生成，进度自动保存，中断后可继续。</small></div>
   <div className="director-batch-settings">
    {segmentationMode==='auto'&&batchCalibration&&<p className="director-batch-calibration">基准 {calibration.episodeTitle} · 场景 {calibration.sceneLabel} · {directorPaceLabel(batchPace)} · {Math.round(batchCalibration.totalEstimatedSeconds)} 秒 / {batchCalibration.targetCount} 条 · {durationLabel(batchDuration)}</p>}
    {segmentationMode==='auto'&&!calibration&&<p>请先在具体场景调整预估，再点「应用到全剧」。</p>}
    <label><span>单条最高时长</span><select aria-label="整本最高视频时长" value={batchDuration} disabled={active||disabled||preparing} onChange={e=>{setDurationOverride(Number(e.target.value));setPreview(null);}}>{VIDEO_DURATION_LIMITS.map(n=><option key={n} value={n}>{n} 秒</option>)}</select></label>
    <label><span>场景并发</span><select aria-label="整本场景并发" value={concurrency} disabled={active||disabled||preparing} onChange={e=>changeSettings({concurrency:e.target.value==='all'?'all':Number(e.target.value)})}><option value="all">自动（最多 {MAX_DIRECTOR_SCENES_IN_FLIGHT} 场）</option>{[1,2,3,4,5,6].map(n=><option key={n} value={n}>{n} 场</option>)}</select></label>
   <button className="secondary" disabled={disabled||active||sceneBusy||preparing||!skill||!profile||(segmentationMode==='auto'&&!calibration)} onClick={prepare}>{preparing?'读取整本分段…':'预览整本任务'}</button>
   </div>
  </div>
  {(durationSummary.length>0||bookEstimate)&&<div className="director-batch-progress"><div className="director-batch-heading"><strong>{overloads.length?`超载 ${overloads.length} 场 · ${overloadedPrompts} 条`:'时长待处理'}</strong>{bookEstimate?.running?<button type="button" className="ghost" onClick={()=>quickGeneration.cancelEstimate(project.id)}>取消估时</button>:durationSummary.some(row=>row.pending)&&<button className="secondary" disabled={disabled||active||sceneBusy||estimateBusy} onClick={onEstimatePending}>仅补跑未估时场次</button>}</div>
   {bookEstimate&&<small role="status">{bookEstimate.running?`估时 ${bookEstimate.succeeded+bookEstimate.failed}/${bookEstimate.total}`:`${bookEstimate.cancelled?'已取消':'估时完成'} · 成功 ${bookEstimate.succeeded} 条 · 失败 ${bookEstimate.failed} 条`}</small>}
   <div className="director-batch-scenes">{durationSummary.map(row=><div key={`${row.episodeId}:${row.sceneLabel}`}><button className="ghost" onClick={()=>{setOpened(false);onJump?.(row.episodeId,row.sceneLabel);}}>场景 {row.sceneLabel}</button>{row.overload>0&&<strong className="prompt-audit-warning" role="status">超载需重分 · {row.overload} 条</strong>}{row.pending>0&&<small>待估时 {row.pending} 条</small>}</div>)}</div></div>}
  {preview&&<div className="director-batch-preview">
   <p>{preview.episodeCount} 集 · {preview.targets.length} 场 · 将生成 {preview.targets.filter(t=>t.status==='pending').length} 场 · 跳过 {preview.targets.filter(t=>t.status==='skipped').length} 场</p>
   <p>模型：{preview.modelName} · Skill：{preview.skillName} · {concurrencyLabel(preview.concurrency??'all')}。{preview.snapshot.segmentationMode==='manual'?`按人工划分生成 ${preview.manualPromptCount} 条提示词。`:`${durationLabel(preview.snapshot.maxDurationSeconds)} · ${directorPaceLabel(preview.snapshot.pace)}，各场条数在分析后确定。`}</p>
   <label>已有提示词<select aria-label="整本已有结果处理" value={policy} disabled={preparing} onChange={e=>{const next=e.target.value;setPolicy(next);setPreview(null);setPreparing(true);invoke(async()=>{try{setPreview(await makePreview({existingPolicy:next}));}finally{setPreparing(false);}});}}><option value="missing-only">跳过已有结果的场景</option><option value="append-all">全部重新生成，保留旧结果</option></select></label>
   <p>开始后各场会并发调用所选模型，按接口规则计费。暂停会先保存所有正在处理的请求；关闭软件后，下次打开点击继续。</p>
   <div className="director-batch-actions"><button className="ghost" onClick={()=>setPreview(null)}>收起</button><button className="primary" disabled={disabled||active||sceneBusy||preparing||!preview.targets.some(t=>t.status==='pending')} onClick={start}>确认开始整本生成</button></div>
  </div>}
  {batch&&<div className="director-batch-progress" role="status">
   <div className="director-batch-heading"><span>{status[batch.phase]} · 已保存 {batch.targets.filter(t=>t.status==='completed').length}/{batch.targets.filter(t=>t.status!=='skipped').length} 场{batch.activeSceneCount?` · 同时生成 ${batch.activeSceneCount} 场`:''}</span><div className="director-batch-actions">
    {batch.phase==='running'&&<button className="secondary" onClick={()=>invoke(()=>quickGeneration.pauseBatch(batch.id))}>暂停整本任务</button>}
    {['paused','completed-with-errors'].includes(batch.phase)&&batch.targets.some(t=>['pending','running','paused','failed'].includes(t.status))&&<button className="primary" disabled={disabled||sceneBusy} onClick={()=>invoke(()=>quickGeneration.resumeBatch(batch.id))}>继续整本任务</button>}
    {['running','pausing','paused'].includes(batch.phase)&&<button className="ghost" onClick={()=>invoke(()=>quickGeneration.cancelBatch(batch.id))}>结束任务</button>}
   </div></div>
   <small>本批：{batch.modelName} · {batch.skillName} · {durationLabel(batch.snapshot.maxDurationSeconds)} · {directorPaceLabel(batch.snapshot.pace)} · {concurrencyLabel(batch.concurrency??1)} · 跳过 {batch.targets.filter(t=>t.status==='skipped').length} 场</small>
   <details><summary>查看各场进度和中断记录</summary><div className="director-batch-scenes">{batch.targets.map((target,i)=><div key={i}><button className="ghost" onClick={()=>onJump?.(target.episodeId,target.sceneLabel)}>场景 {target.sceneLabel}</button><span>{rowStatus[target.status]}</span><small>{target.reason}</small></div>)}</div></details>
   {batch.errors?.map((item,i)=><p className="quick-run-warning" key={i}>{item.sceneLabel?`场景 ${item.sceneLabel}：`:''}{item.message}</p>)}
   {batch.targets.filter(t=>t.status!=='completed'&&t.sceneRunId).map(t=>{const r=quickGeneration.getManualSceneRun?.(t.sceneRunId);return r&&(r.output||r.partialOutput)?<details key={t.sceneRunId}><summary>场景 {t.sceneLabel} · 查看已保存的原始回包</summary><FormattedText text={r.output||r.partialOutput}/></details>:null;})}
    {batch.errorHistory?.length>0&&<details><summary>查看此前中断记录（{batch.errorHistory.length} 条）</summary>{batch.errorHistory.map((item,i)=><p key={i}><small>{item.sceneLabel?`场景 ${item.sceneLabel}：`:''}{item.message}</small></p>)}</details>}
  </div>}
  {(error||quickGeneration?.restoreError)&&<p role="alert" className="quick-run-warning">{error||quickGeneration.restoreError}</p>}
 {sceneBusy&&!active&&<p>本项目有单场任务正在生成，请完成或停止后再建立整本任务。</p>}
 </section></Dialog></div>;
}
