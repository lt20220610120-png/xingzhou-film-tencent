const {isStoryboardVideoJob,isGenerationWorkspaceJob}=require('../cloud-backend/shared/storyboard-workspaces.cjs');
const fnko=require('./fnko-client.cjs');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const client = require('./feituo-client.cjs');
const { generateImage, generateVideo, downloadToFile, retryImageDownload } = require('./media-service.cjs');
function generationRetainedPaths(value) {
  if (typeof value === 'string') return path.isAbsolute(value) ? [value] : [];
  if (!value || typeof value !== 'object') return [];
  return Object.values(value).flatMap(generationRetainedPaths);
}
function createGenerationManagers(options={}) {
  const managers = new Map();
  return dir => {
    const resolved = path.resolve(dir), key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (!managers.has(key)) managers.set(key, createGenerationJobs(resolved,options));
    return managers.get(key);
  };
}
function createGenerationJobs(dir,options={}) {
  const file = path.join(dir, 'generation-jobs.json');
  const {createJobHistory}=require('./generation-job-storage.cjs');
  const {read,write}=createJobHistory(file,{onIsolated:options.onHistoryIsolated});
  // 2.8.32's local-URL guard ran before the paid POST but its catch called it
  // uncertain. Correct only that exact legacy case, never a real remote task.
  if(fs.existsSync(file)){
    const rows=read();let changed=false;
    const repaired=rows.map(job=>{let niney=false;try{niney=new URL(job.endpoint).hostname==='9yapi.shop';}catch{}
      if(fnko.isFnkoEndpoint(job.endpoint)&&job.status==='uncertain'&&!job.jobId&&!job.url&&/^FT请求失败[（(]402[）)]/.test(String(job.error))){changed=true;return {...job,status:'failed',submissionAttempted:false,warning:'上游明确余额拒绝，未创建生成任务；充值后可继续。'};}
      if(niney&&job.status==='uncertain'&&!job.jobId&&!job.url&&String(job.error).includes('9Y 视频只接受公网 HTTPS 素材地址')&&job.references?.some(r=>r.filePath&&!/^https:\/\//i.test(r.url||''))){changed=true;return {...job,status:'failed',submissionAttempted:false,error:'参考素材尚未完成上传，生成请求未发出；可复用此条目后重新生成。'};}return job;
    });
    if(changed)write(repaired);
  }
  const canLink=(url,endpoint)=>{try{const address=new URL(url);return ['https:','http:'].includes(address.protocol)&&!address.username&&!address.password&&!(address.pathname.endsWith('/content')&&endpoint&&address.origin===new URL(endpoint).origin);}catch{return false;}};
  const linkResult=(job,urls,persist=save)=>urls?.every(url=>canLink(url,job.endpoint))&&job.kind==='video'&&!job.storyboardBatchRunId&&!job.workflowRunId&&job.autoDownload!==true&&urls?.length?persist({...job,status:'success',url:urls[0],urls,storage:'link',warning:'',error:''}):null;
  const save = (job,base) => {
    const rows=[...read()];
    const index=rows.findIndex(row=>row.id===job.id);
    const previous=rows[index];
    if(index<0&&base)throw Error('任务记录已移除');
    if(previous&&base){
      job={...previous,...Object.fromEntries(Object.entries(job).filter(([key,value])=>!Object.is(value,base[key])))};
    }
    if(previous?.archived){
      const {archived,archivedAt,clearedWhileActive,projectVideoDeleted}=previous;
      job={...job,archived,archivedAt,clearedWhileActive,projectVideoDeleted};
    }
    const libtv=job.provider==='libtv';
    const progressChanged=libtv&&['status','remoteStatus','libtvProgress'].some(key=>previous?.[key]!==job[key]);
    if(progressChanged)job.libtvLastChangeAt=Date.now();
    if(index<0)rows.unshift(job);else rows[index]=job;
    write(rows);
    if(progressChanged||libtv&&['warning','error','filePath','libtvNodeId','libtvIdleVerified'].some(key=>previous?.[key]!==job[key])){
      try{options.onLibTVUpdate?.(job,dir);}catch{}
    }
    if(['success','failed'].includes(job.status)){
      libtvTerminal.get(job.id)?.resolve();
      Promise.resolve().then(()=>options.referenceLifecycle?.(job)).catch(()=>{});
    }
    return job;
  };
  const inFlight = new Map();
  const likeSubmitting = new Set();
  function currentLikeService(){
    return typeof options.likeService==='function'?options.likeService():options.likeService;
  }
  async function finishLikeResult(service,job,result,signal,persist=save){
    const url=result.url||result.videoUrl;
    if(url&&!isStoryboardVideoJob(job)){
      const linked=linkResult(job,[url],persist);
      if(linked)return linked;
    }
    const pending=persist({...job,status:'downloading',url:url||job.url,error:'',warning:''});
    const media=await service.download({...pending,signal},dir);
    return persist({...pending,...media,storage:'local',status:'success'});
  }
  const libtvRunning=new Map(),libtvRetrieving=new Map(),libtvTerminal=new Map();
  const libtvPreparing=new Map();
  const libtvReads=new Map();
  const libtv=()=>typeof options.libtvService==='function'?options.libtvService():options.libtvService;
  const libtvSafeMessage=value=>String(value||'')
    .replace(/https?:\/\/[^\s"'<>]+/gi,'[地址已隐藏]')
    .replace(/\bBearer\s+[^\s"',;]+|\bsk-[a-z0-9_-]{8,}/gi,'[凭据已隐藏]')
    .replace(/\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*[:=]\s*[^\r\n]*/gi,'[凭据已隐藏]')
    .replace(/\b(token|api[_-]?key|secret|password)\s*[:=]\s*["']?[^\s"',;]+/gi,'$1=[已隐藏]')
    .replace(/[\x00-\x1f]/g,' ').trim().slice(0,400);
  const preparationFailure=error=>{
    const reason=libtvSafeMessage(error?.message)||'请检查 LibTV 连接后重试';
    const message=/未提交生成/.test(reason)?reason:'LibTV 准备失败，未提交生成。'+reason;
    const network=error?.code==='LIBTV_NETWORK';
    return Object.assign(new Error(network?message+'。可在 LibTV 连接设置运行连接测试':message),{
      beforeSubmission:true,...(network?{code:error.code,networkCode:error.networkCode}:{}),
    });
  };
  const {libtvNodes,libtvResultURLs}=require('./libtv-service.cjs');
  const resultUrls=(raw,job)=>libtvResultURLs(raw,job.libtvNodeId).filter(url=>!(job.libtvInitialUrls||[]).includes(url));
  const libtvStatus=node=>String(node?.data?.taskInfo?.status??node?.taskInfo?.status??node?.status??node?.data?.status??'').toLowerCase();
  const generated=(raw,job)=>resultUrls(raw,job).length>0||libtvNodes(raw,job.libtvNodeId).some(node=>['2','success','completed'].includes(libtvStatus(node)));
  const libtvFailure=(raw,job)=>{
    for(const node of libtvNodes(raw,job.libtvNodeId)){
      const status=libtvStatus(node);
      if(!['3','4','failed','timeout','error','canceled','cancelled'].includes(status))continue;
      const detail=node?.data?.taskInfo?.failedReason||node?.taskInfo?.failedReason||node?.failedReason;
      const reason=typeof detail==='string'?libtvSafeMessage(detail).slice(0,240):'';
      return reason?'LibTV 生成失败 · '+reason:status==='4'?'LibTV 原节点生成超时':'LibTV 生成失败，请在原画布核对';
    }
    return '';
  };
  const latestLibTV=id=>read().find(row=>row.id===id);
  const finished=job=>!job||['success','failed'].includes(job.status);
  function finishLibTV(accountId,id,raw,signal){
    if(libtvRetrieving.has(id))return libtvRetrieving.get(id);
    const work=(async()=>{
      let job=latestLibTV(id);
      if(finished(job))return job;
      const hasResource=resultUrls(raw,job).length>0;
      job=save({...job,status:'downloading',remoteStatus:'success',libtvProgress:100,libtvRunStarted:true,libtvConfirmedStarted:true,
        warning:hasResource?'官网已完成，正在校验原文件。':'官网已完成，正在等官方下载资源。'},job);
      try{
        const downloaded=await libtv().download(accountId,job,dir,{signal});
        signal?.throwIfAborted();
        const current=latestLibTV(id);
        return finished(current)?current:save({...current,...downloaded,status:'success',warning:downloaded.watermarkNotice||'',error:''},current);
      }catch(error){
        signal?.throwIfAborted();
        const current=latestLibTV(id);
        return finished(current)?current:save({...current,warning:'官网已完成 · '+libtvSafeMessage(error.message)+'。将继续复查，可打开原画布核对。'},current);
      }
    })();
    libtvRetrieving.set(id,work);
    work.finally(()=>libtvRetrieving.delete(id)).catch(()=>{});
    return work;
  }
  const isCanvasOnly=job=>job.libtvSubmissionMode==='canvas';
  const confirmed=job=>job.libtvConfirmedStarted||['queued','running','success'].includes(job.remoteStatus);
  const awaiting=(job,reason,idle=false)=>save({...job,status:'uncertain',remoteStatus:'awaiting-confirmation',libtvIdleVerified:idle,
    nextPollAt:null,error:'',warning:[job.libtvLaunchError,reason].filter(Boolean).join('；')},job);
  function nodeStartState(raw,job) {
    const exact=libtvNodes(raw,job.libtvNodeId).find(node=>node?.nodeKey===job.libtvNodeId);
    for(const node of libtvNodes(raw,job.libtvNodeId)){
      const info=node?.data?.taskInfo??node?.taskInfo, status=libtvStatus(node);
      // LibTV reports loading for queued jobs as well as running jobs.
      if(status==='0')return info?.taskId?'queued':'unknown';
      if(['queued','pending','waiting'].includes(status))return 'queued';
      if((!status&&info?.loading===true&&info.taskId)||['1','running','processing','in_progress','generating'].includes(status))return 'running';
      if(info?.taskId||libtvResultURLs(node,job.libtvNodeId).length)return 'unknown';
    }
    // CLI 1.2.0 returns the original node's data verbatim. A real
    // generation has taskInfo. A missing taskInfo alone does not rule out a
    // successful submit followed by a failed canvas update.
    const data=exact?.data;
    if(exact?.nodeType!==job.kind||!data||typeof data.params!=='object'||!data.params||Array.isArray(data.params))return 'unknown';
    const status=libtvStatus(exact);
    if(data.taskInfo!=null||exact.taskInfo!=null||exact.error||data.error||data.loading||
       data.taskId||exact.taskId||data.progressPercent||exact.progressPercent||
       status&&!['idle','not_started','awaiting_confirmation'].includes(status))return 'unknown';
    return 'idle';
  }
  function readLibTVNode(accountId,job,signal,verifyLaunch){
    const key=JSON.stringify([accountId,job.id,job.libtvLaunchAttemptId]);
    let read=libtvReads.get(key);
    if(!read){
      read=Promise.resolve().then(()=>libtv().query(accountId,job,{signal,verifyLaunch}));
      libtvReads.set(key,read);
      read.finally(()=>libtvReads.delete(key)).catch(()=>{});
    }
    return read;
  }
  const waitingToSendLibTV=job=>job.remoteStatus==='waiting-send'&&(libtvPreparing.has(job.id)||libtvRunning.has(job.id));
  async function checkLibTV(accountId,id,{signal,startOriginal=false,automatic=false,insideLaunch=false,manual=false,verifyLaunch=false}={}){
    let job=latestLibTV(id),raw;
    if(finished(job))return job;
    if(!job.libtvNodeId){
      if(!job.libtvNodeLabel||libtvPreparing.has(id))return job;
      let receipt;
      try{receipt=await libtv().recoverUnconfirmedNode?.(accountId,job,{signal});}
      catch(error){signal?.throwIfAborted();return awaiting(job,libtvSafeMessage(error.message));}
      signal?.throwIfAborted();
      if(!receipt)return awaiting(job,'暂未在原画布确认节点，请核对后再操作。');
      const current=latestLibTV(id);
      if(finished(current)||current.libtvNodeId||current.libtvNodeLabel!==job.libtvNodeLabel)return current;
      return awaiting(save({...current,...receipt,libtvAutomaticStopped:true,libtvKnownUnsent:true},current),'已找回原节点，请核对原画布。');
    }
    if(!insideLaunch&&waitingToSendLibTV(job))return job;
    const attempt=job.libtvLaunchAttemptId;
    const at=Date.now();
    job=save({...job,checkedAt:new Date(at).toISOString(),libtvLastQueryAt:at,...(manual?{libtvWakeAt:at}:{})},job);
    try{
      raw=await readLibTVNode(accountId,job,signal,verifyLaunch||job.remoteStatus==='verifying-start');
      signal?.throwIfAborted();
    }catch(error){
      signal?.throwIfAborted();
      job=latestLibTV(id);
      if(finished(job)||job.libtvLaunchAttemptId!==attempt)return job;
      const warning=libtvSafeMessage(error.message);
      if(isCanvasOnly(job)||confirmed(job)||job.status==='downloading'||!insideLaunch&&libtvRunning.has(id))return save({...job,warning,nextPollAt:Date.now()+30000},job);
      return awaiting(job,warning||'官网节点状态暂无法核验，请打开原画布确认。');
    }
    job=latestLibTV(id);
    if(finished(job)||job.libtvLaunchAttemptId!==attempt)return job;
    if(generated(raw,job)){
      acknowledgeLaunch(accountId,job);
      return finishLibTV(accountId,id,raw,signal);
    }
    if(job.status==='downloading')return job;
    const failure=libtvFailure(raw,job);
    if(failure){acknowledgeLaunch(accountId,job);return save({...job,status:'failed',remoteStatus:'failed',warning:'',error:failure},job);}
    const state=nodeStartState(raw,job);
    if(state==='queued'||state==='running'){
      acknowledgeLaunch(accountId,job);
      const percent=libtvNodes(raw,job.libtvNodeId).find(node=>node?.data?.taskInfo)?.data.taskInfo.progressPercent;
      return save({...job,status:'submitted',remoteStatus:state,libtvProgress:Number.isFinite(percent)?Math.max(0,Math.min(100,percent)):job.libtvProgress,
        libtvConfirmedStarted:true,libtvRunStarted:true,libtvIdleVerified:false,libtvKnownUnsent:false,error:'',warning:'',nextPollAt:Date.now()+5000},job);
    }
    if(isCanvasOnly(job)&&!job.submissionAttempted&&!startOriginal&&!confirmed(job))return save({...job,remoteStatus:'awaiting-canvas',libtvIdleVerified:state==='idle'&&job.libtvKnownUnsent===true,
      warning:state==='idle'?'官网确认原节点尚未启动，请在原画布生成。':'官网暂未确认启动，请核对原画布。',nextPollAt:Date.now()+5000},job);
    if(confirmed(job))return save({...job,nextPollAt:Date.now()+5000,warning:'官网暂未返回任务进度，上次已确认启动。'},job);
    if(!insideLaunch&&libtvRunning.has(id))return job;
    if(state==='idle'&&job.libtvKnownUnsent===true&&(startOriginal||automatic&&!job.libtvAutomaticStopped&&(job.libtvAutoRestarts||0)<1)){
      try{
        const guard=await options.beforeLibTVRestart?.(job,{signal,manual:startOriginal,directory:dir});
        signal?.throwIfAborted();
        const live=latestLibTV(id);
        if(finished(live)||confirmed(live)||live.archived||live.libtvKnownUnsent!==true)return live;
        // A parallel query or website update can change eligibility while permission is checked.
        if(!insideLaunch&&libtvRunning.has(id))return live;
        const verify=await libtv().query(accountId,live,{signal});
        signal?.throwIfAborted();
        const current=latestLibTV(id);
        if(finished(current)||confirmed(current)||current.archived||current.libtvKnownUnsent!==true||current.libtvLaunchAttemptId!==live.libtvLaunchAttemptId)return current;
        if(!insideLaunch&&libtvRunning.has(id))return current;
        if(nodeStartState(verify,current)!=='idle'||generated(verify,current)||libtvFailure(verify,current)){
          const evidence=nodeStartState(verify,current);
          if(generated(verify,current))return finishLibTV(accountId,id,verify,signal);
          const error=libtvFailure(verify,current);
          if(error)return save({...current,status:'failed',remoteStatus:'failed',error,warning:''},current);
          if(['running','queued'].includes(evidence))return save({...current,status:'submitted',remoteStatus:evidence,libtvConfirmedStarted:true,libtvRunStarted:true,nextPollAt:Date.now()+30000,warning:''},current);
          return awaiting(current,'官网未能重新确认原节点尚未启动，请打开原画布核对。');
        }
        guard?.();
        if(startOriginal)return trackLibTV(id,()=>runLibTV(accountId,id,{signal,guard,automatic:false}));
        const next=save({...current,libtvAutoRestarts:1},current);
        if(insideLaunch)return runLibTV(accountId,next.id,{signal,guard,automatic:false});
        return trackLibTV(id,()=>runLibTV(accountId,next.id,{signal,guard,automatic:false}));
      }catch(error){
        signal?.throwIfAborted();
        const live=latestLibTV(id);
        return finished(live)?live:awaiting(live,libtvSafeMessage(error.message));
      }
    }
    return awaiting(job,state==='idle'
      ?job.libtvKnownUnsent?'官网确认原节点尚未启动。':'官网仍显示空闲，之前的提交是否受理尚未确认，请核对原画布。'
      :'官网未返回可确认的启动状态，请打开原画布核对。',state==='idle'&&job.libtvKnownUnsent===true);
  }
  const acknowledgeLaunch=(accountId,job)=>{void Promise.resolve(libtv()?.acknowledgeLaunch?.(accountId,job)).catch(()=>{});};
  function trackLibTV(id,run) {
    if(libtvRunning.has(id))return libtvRunning.get(id);
    const terminal=Promise.withResolvers();
    const work=Promise.resolve().then(run);
    libtvTerminal.set(id,terminal);
    libtvRunning.set(id,work);
    work.finally(()=>{libtvRunning.delete(id);libtvTerminal.delete(id);}).catch(()=>{});
    return work;
  }
  function verifyLibTVLaunch(accountId,task,signal){
    const needsRead=()=>{
      const job=latestLibTV(task.id);
      return !signal?.aborted&&!finished(job)&&!job.archived&&!confirmed(job)&&!job.libtvKnownUnsent&&
        job.libtvLaunchAttemptId===task.libtvLaunchAttemptId;
    };
    // The CLI can stay open for the entire generation. Verify the original
    // node independently, then leave further polling to the normal monitor.
    const probe=async followUp=>{
      if(!needsRead())return;
      await checkLibTV(accountId,task.id,{signal,verifyLaunch:true});
      if(!needsRead())return;
      if(!followUp){
        setTimeout(()=>probe(true).catch(()=>{}),2000).unref();
        return;
      }
      const current=latestLibTV(task.id);
      if(current.remoteStatus==='verifying-start')awaiting(current,current.warning||'官网尚未确认是否受理，将继续核对原节点。');
    };
    setTimeout(()=>probe(false).catch(()=>{}),1500).unref();
  }
  async function runLibTV(accountId,id,{signal,guard,onDispatch,automatic,prepared}){
    let launched=false;
    const sessionSignal=options.libtvSessionSignal?.();
    if(sessionSignal)signal=signal?AbortSignal.any([signal,sessionSignal]):sessionSignal;
    const original=latestLibTV(id);
    if(!original&&!prepared)return;
    if(original&&(finished(original)||confirmed(original)||original.archived))return original;
    const attempt=save({...original,...prepared,libtvLaunchAttemptId:crypto.randomUUID(),status:'submitting',remoteStatus:'waiting-send',
      submissionAttempted:false,libtvKnownUnsent:true,libtvIdleVerified:false,warning:'',error:'',libtvLaunchError:''},original);
    try{
      const result=await libtv().run(accountId,attempt,{signal,beforeRunCheck:attempt.storyboardVoiceSelection?.length?()=>options.beforeDispatch?.({...attempt,signal}):undefined,beforeRun(){
        signal?.throwIfAborted();
        guard?.();
        const live=latestLibTV(id);
        if(finished(live)||confirmed(live)||live.archived||live.libtvLaunchAttemptId!==attempt.libtvLaunchAttemptId)throw Error('原节点状态已变化，未发送启动指令');
        const task=save({...live,status:'submitting',remoteStatus:'verifying-start',submissionAttempted:true,libtvKnownUnsent:false,libtvDispatchAt:Date.now()},live);
        launched=true;
        verifyLibTVLaunch(accountId,task,signal);
        onDispatch?.(task);
      }});
      const live=latestLibTV(id);
      if(finished(live)||live.status==='downloading'||live.libtvLaunchAttemptId!==attempt.libtvLaunchAttemptId)return live;
      if(signal?.aborted){
        const stopped=save({...live,libtvAutomaticStopped:true},live);
        return confirmed(stopped)?stopped:awaiting(stopped,'本地等待已停止，请核对原画布。');
      }
      const failure=libtvFailure(result,live);
      if(failure)return save({...live,status:'failed',remoteStatus:'failed',warning:'',error:failure},live);
      if(generated(result,live))return finishLibTV(accountId,id,result,signal);
      return checkLibTV(accountId,id,{signal,automatic,insideLaunch:true});
    }catch(error){
      const live=latestLibTV(id);
      if(finished(live)||live.status==='downloading'||live.libtvLaunchAttemptId!==attempt.libtvLaunchAttemptId)return live;
      if(signal?.aborted){
        const stopped=save({...live,libtvAutomaticStopped:true},live);
        return confirmed(stopped)?stopped:awaiting(stopped,'本地等待已停止，请核对原画布。');
      }
      const message=libtvSafeMessage(error.message);
      if(confirmed(live))return live;
      if(error.code==='VOICE_SLOT_CHANGED')return awaiting({...live,libtvAutomaticStopped:true},message);({...live,status:'failed',remoteStatus:'failed',warning:'',error:message},live);
      save({...live,libtvKnownUnsent:!launched||error.launchNotSent===true,libtvLaunchError:message},live);
      return checkLibTV(accountId,id,{signal,automatic:automatic&&((!launched&&error.retryable===true)||error.launchNotSent===true),insideLaunch:true});
    }
  }
  return {
    waitingToSendLibTV,
    list: ({includeArchived=false,includePreparing=false,domain}={}) => [
      ...(includePreparing===true?libtvPreparing.values():[]),
      ...read().filter(j=>includeArchived===true||!j.archived),
    ].filter(job=>domain==='generation'?isGenerationWorkspaceJob(job):domain==='storyboard'?isStoryboardVideoJob(job):true),
    claimLibTVJob(original, owner, scope){
      const job=read().find(row=>row.id===original.id);
      if(!job || job.provider!=='libtv' || job.libtvIdentity!==original.libtvIdentity ||
         job.libtvProjectId!==original.libtvProjectId || job.libtvNodeId!==original.libtvNodeId ||
         job.referenceAccountId && String(job.referenceAccountId)!==owner)throw Error('原任务归属已变化，请重新核对');
      return save({...job,referenceAccountId:owner,libtvOwnerKey:scope.libtvOwnerKey,libtvSlotId:scope.libtvSlotId});
    },
    recordImportedVideos(rows){write([...rows,...read()]);return rows;},
    hideProjectVideos({projectId,ids}){const selected=new Set(ids),archivedAt=new Date().toISOString();let count=0;const rows=read().map(job=>{if(job.projectId!==projectId||!isStoryboardVideoJob(job)||!selected.has(job.id))return job;count++;return {...job,archived:true,projectVideoDeleted:true,archivedAt};});if(count)write(rows);return count;},
    async localizeLibTV({id,accountId,signal,invalidFilePath}){
      signal?.throwIfAborted();
      const job=latestLibTV(id);
      if(!accountId||job?.provider!=='libtv'||job.kind!=='video'||job.status!=='success'||job.archived||job.projectVideoDeleted)throw Error('可下载的 LibTV 视频任务不存在');
      if(job.referenceAccountId&&String(job.referenceAccountId)!==String(accountId))throw Error('请切回原行舟账号下载视频');
      const service=libtv();
      // Authorize every caller before even sharing an in-flight promise or a cached file.
      const scope=await service.claim(accountId,job,{signal,allowReconnectedSlot:true});
      signal?.throwIfAborted();
      if(!scope?.libtvIdentity||scope.libtvIdentity!==job.libtvIdentity)throw Error('请切回原 LibTV 账号与空间下载视频');
      const current=latestLibTV(id);
      if(!current||current.archived||current.projectVideoDeleted)throw Error('视频记录已移除');
      if(current.filePath&&current.filePath!==invalidFilePath){
        try{
          await require('./workspace-file.cjs').verifiedDataFile(current.filePath,dir);
          signal?.throwIfAborted();
          return current;
        }catch(error){if(error.code!=='ENOENT')throw error;}
      }
      if(libtvRetrieving.has(id))return libtvRetrieving.get(id);
      const work=(async()=>{
        const download=await service.download(accountId,{...job,...scope},dir,{signal});
        signal?.throwIfAborted();
        const live=latestLibTV(id);
        if(!live||live.archived||live.projectVideoDeleted)throw Error('视频记录已移除');
        return save({...live,...download,warning:download.watermarkNotice||''},live);
      })();
      libtvRetrieving.set(id,work);
      try{return await work;}finally{libtvRetrieving.delete(id);}
    },
    async waitForCompletion(id,signal){signal?.throwIfAborted();if(libtvRunning.has(id)&&!finished(latestLibTV(id)))await Promise.race([libtvRunning.get(id),libtvTerminal.get(id).promise]);signal?.throwIfAborted();const job=read().find(r=>r.id===id);if(job?.status!=='success')throw Error(job?.warning||job?.error||'LibTV 原任务已保留，请在图视生成结果中刷新或打开原画布');return job;},
    archive({id}) {const job=read().find(j=>j.id===id);if(!job)return; if(['submitting','submitted','downloading'].includes(job.status))throw new Error('运行中的任务请等待完成后移除');save({...job,archived:true});},
    clear({ ids = [], retainedPaths = [], includeActive = false, domain } = {}) {
      if (!Array.isArray(ids) || !Array.isArray(retainedPaths) || typeof includeActive !== 'boolean') throw new Error('清理参数无效');
      const selected = new Set(ids), rows = read(), targets = rows.filter(job => selected.has(job.id) && !job.archived);
      if(domain==='generation'&&targets.some(job=>!isGenerationWorkspaceJob(job)))throw Error('只能清理图视生成的结果');
      if (!includeActive && targets.some(job => !['success', 'failed', 'uncertain'].includes(job.status) || (job.status !== 'uncertain' && inFlight.has(job.id)))) {
        throw new Error('运行中的任务暂不可清理，请等待提交、生成或下载完成后重试。');
      }
      const pending = targets.filter(job => !['success','failed'].includes(job.status)||inFlight.has(job.id)), pendingIds = new Set(pending.map(job => job.id));
      const result = { removed: targets.length, archived: pending.length, filesDeleted: 0, bytesFreed: 0, filesRetained: 0 };
      if (!targets.length) return result;
      const key = value => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
      // Hiding live/unknown work never cancels it or removes files used by an in-flight writer.
      const removing = new Set(targets.map(job => job.id));
      const remaining = rows.filter(job => !removing.has(job.id) || pendingIds.has(job.id)).map(job => pendingIds.has(job.id) ? {...job, archived:true, archivedAt:new Date().toISOString(),clearedWhileActive:true} : job);
      const retained = new Set([...retainedPaths, ...generationRetainedPaths(remaining)].filter(value => typeof value === 'string').map(key));
      // A collaborator upload may still be using a finished local file.
      for (const job of targets.filter(job => job.projectId && !job.mediaId)) {
        for (const value of [job.filePath, ...(job.files || [])].filter(Boolean)) retained.add(key(value));
      }
      const root = fs.realpathSync(dir), seen = new Set(), backups = [];
      try {
       for (const value of targets.filter(job => !pendingIds.has(job.id)).flatMap(job => [job.filePath, ...(job.files || [])]).filter(value => typeof value === 'string')) {
        const target = path.resolve(value), relative = path.relative(root, target);
        if (seen.has(key(target))) continue;
        seen.add(key(target));
        // Only generated media inside our directory; never metadata, sources or directories.
        if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || !/\.(mp4|webm|mov|png|jpe?g|webp|gif)$/i.test(target) || retained.has(key(target))) {
          result.filesRetained++; continue;
        }
        try {
          const stat = fs.lstatSync(target), resolved = path.relative(root, fs.realpathSync(target));
          if (!stat.isFile() || stat.isSymbolicLink() || !resolved || resolved.startsWith('..') || path.isAbsolute(resolved)) {
            result.filesRetained++; continue;
          }
          // Keep bytes recoverable without copying large videos, including on FAT/exFAT disks.
          const backup = path.join(root, `.xz-clear-${crypto.randomUUID()}.bak`);
          let moved = false;
          try { fs.linkSync(target, backup); }
          catch (error) { if (error.code === 'ENOENT') throw error; fs.renameSync(target, backup); moved = true; }
          backups.push({ target, backup, size: stat.size, moved });
          if (!moved) fs.unlinkSync(target);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
       write(remaining);
      } catch (error) {
        for (const item of backups) {
          if (!fs.existsSync(item.target)) {
            if (item.moved) fs.renameSync(item.backup, item.target);
            else fs.linkSync(item.backup, item.target);
          }
          if (!item.moved) try { fs.unlinkSync(item.backup); } catch { /* Original file is restored; a duplicate link is harmless. */ }
        }
        throw new Error(`本地文件清理失败，原有结果已保留，请关闭预览后重试：${error.message}`);
      }
      for (const item of backups) {
        try { fs.unlinkSync(item.backup); result.filesDeleted++; result.bytesFreed += item.size; }
        catch { result.filesRetained++; result.warning = '部分本地文件被占用，暂未释放空间。'; }
      }
      return result;
    },
    async submit(input) {
      const {normalizeGenerationReferences}=await import('../core/generationReferences.js');input={...input,references:normalizeGenerationReferences(input.references)};
      await options.beforeSubmit?.();const dispatchGuard=async()=>{try{await options.beforeDispatch?.(input);}catch(e){e.beforeSubmission=true;throw e;}};
      const { apiKey, endpoint, signal, accountId,onLibTVProgress,onLibTVCommitted, ...snapshot } = input;
      if(snapshot.storyboardVoiceSelection?.length)snapshot.references=snapshot.references.map(ref=>{
        if(!ref.voiceSlotKey)return ref;
        const {url,...identity}=ref;
        return identity;
      });
      // Reuse carries generation settings, never a previous paid task's identity.
      for(const field of ['jobId','filePath','files','url','urls','mediaId','downloadReceiptId','costYuan','warning','error','checkedAt','nextPollAt','archived','archivedAt','clearedWhileActive','projectVideoDeleted','likeJobId','likeCanvasUrl','nodeId','taskId','libtvNodeId','libtvNodeLabel','libtvProjectId','libtvCanvasUrl','libtvInitialUrls','libtvRunStarted','libtvIdentity','libtvKnownUnsent','libtvLaunchError','libtvLaunchAttemptId','libtvDispatchAt','libtvAutoRestarts','libtvAutomaticStopped','libtvConfirmedStarted','libtvIdleVerified','libtvProgress','libtvLastQueryAt','libtvLastChangeAt','libtvWakeAt','remoteStatus'])delete snapshot[field];
      let persistedEndpoint=endpoint;if(input.kind==='video'){const address=new URL(endpoint);address.search='';address.hash='';persistedEndpoint=address.href.replace(/\/$/,'');}
      const job = { ...snapshot, ...((input.kind==='video'||fnko.isFnkoEndpoint(endpoint))?{endpoint:persistedEndpoint}:{}), id: crypto.randomUUID(), createdAt:new Date().toISOString(), status:'submitting' };
      if(input.provider==='likeai'){
        const service=currentLikeService();
        if(!service)throw Error('UStori 连接组件尚未就绪');
        if(job.shotId&&read().some(row=>row.provider==='likeai'&&!row.archived&&
          !['success','failed'].includes(row.status)&&row.referenceAccountId===job.referenceAccountId&&
          row.projectId===job.projectId&&row.storyboardVersionId===job.storyboardVersionId&&row.shotId===job.shotId)){
          throw Error('此分镜已有 UStori 原任务待完成，请等待原结果。');
        }
        let saved=save({...job,likeJobId:job.id,nextPollAt:Date.now()+15000});
        likeSubmitting.add(job.id);
        try{
          await dispatchGuard();
          const result=await service.submit({...input,id:job.id});
          saved=save({...saved,likeCanvasUrl:result.canvasUrl,jobId:result.taskId,nodeId:result.nodeId,
            status:result.status==='failed'?'failed':result.status==='uncertain'?'uncertain':'submitted',warning:result.message||''});
          if(result.status!=='success')return saved;
          try{return await finishLikeResult(service,saved,result,signal,next=>{saved=save(next);return saved;});}
          catch(e){return save({...saved,warning:e.message});}
        }catch(e){
          save({...saved,likeCanvasUrl:e.likeCanvasUrl||saved.likeCanvasUrl,status:e.beforeSubmission?'failed':'uncertain',
            submissionAttempted:!e.beforeSubmission,error:e.message});
          throw e;
        }finally{likeSubmitting.delete(job.id);}
      }
      if(input.provider==='libtv'){
        const service=libtv();
        if(!service)throw preparationFailure(Error('LibTV 连接器尚未就绪，请先连接账号'));
        if(job.projectId&&job.shotId&&[...libtvPreparing.values()].some(row=>row.projectId===job.projectId&&row.shotId===job.shotId)){
          throw preparationFailure(Error('此分镜正在准备素材，请稍候'));
        }
        libtvPreparing.set(job.id,{...job,preflightOnly:true});
        const canvasOnly=input.kind==='video'&&!input.workflowRunId&&input.libtvSubmissionMode==='canvas';
        try{
          if(options.beforeDispatch)await dispatchGuard();
          const prepared=await service.prepare(accountId,{...input,id:job.id,
            onNodeCreating:receipt=>save({...job,...receipt,status:'uncertain',remoteStatus:'awaiting-confirmation',
              libtvAutomaticStopped:true,submissionAttempted:false,warning:'正在核对官网原节点',nextPollAt:Date.now()+30000}),
            onNodeCreated:receipt=>save({...job,...receipt,
            status:canvasOnly?'submitted':'submitting',remoteStatus:canvasOnly?'awaiting-canvas':'waiting-send',
            libtvRunStarted:false,libtvKnownUnsent:true,submissionAttempted:false})});
          signal?.throwIfAborted();
          const task={...job,...prepared,status:'submitted',libtvRunStarted:false};
          if(canvasOnly)return save({...task,libtvKnownUnsent:true,submissionAttempted:false,remoteStatus:'awaiting-canvas',warning:'素材已上传，请在 LibTV 原画布点击生成',nextPollAt:Date.now()+30000});
          onLibTVProgress?.({stage:'waiting-send'});
          if(options.beforeDispatch)await dispatchGuard();
          const dispatch=Promise.withResolvers();
          const work=trackLibTV(task.id,()=>runLibTV(accountId,task.id,{signal,automatic:true,prepared:task,onDispatch:started=>{
            onLibTVCommitted?.();dispatch.resolve(started);
          }}));
          return await Promise.race([dispatch.promise,work]);
        }catch(error){
          if(!signal?.aborted){
            const original=latestLibTV(job.id);
            if(original?.libtvNodeId&&!finished(original))return awaiting({...original,...(error.code==='VOICE_SLOT_CHANGED'?{libtvAutomaticStopped:true}:{})},'已保留原节点，启动前复核未完成。'+libtvSafeMessage(error.message));
          }
          if(error.libtvCreatePending){
            const current=latestLibTV(job.id)||{...job,...error.libtvCreatePending,submissionAttempted:false};
            return awaiting({...current,libtvAutomaticStopped:true},'节点创建结果未确认，请核对原画布。');
          }
          throw preparationFailure(error);
        }
        finally{libtvPreparing.delete(job.id);}
      }
      if(fnko.isFnkoEndpoint(endpoint)){
        save(job);
        try{
          if(options.beforeDispatch)await dispatchGuard();
          const result=await fnko.submit({...input,idempotencyKey:job.id,beforePaidDispatch:options.beforeDispatch?dispatchGuard:undefined});
          const saved=save({...job,jobId:result.jobId,status:result.status==='failed'?'failed':result.status==='success'?'downloading':'submitted',url:result.videoUrl,urls:result.resultUrls,error:result.errorMessage,costYuan:result.costYuan,nextPollAt:Date.now()+30000});
          if(result.status==='success'&&result.resultUrls?.length){const linked=linkResult(saved,result.resultUrls);if(linked)return linked;try{const files=[];for(const url of result.resultUrls)files.push(await fnko.download({...saved,apiKey,url,signal},dir));return save({...saved,status:'success',filePath:files[0],files});}catch{return save({...saved,warning:'原任务已完成，下载未完成；刷新仅下载原结果，不重新生成。'});}}
          return saved;
        }catch(e){save({...job,status:e.beforeSubmission?'failed':'uncertain',submissionAttempted:!e.beforeSubmission,error:String(e.message).replaceAll(apiKey?.trim()||'\u0000','[密钥已隐藏]').slice(0,500)});if(!e.beforeSubmission)e.generationJobId=job.id;throw e;}
      }
      const ftHost=(()=>{try{return new URL(endpoint).origin==='https://feituokuajing.com';}catch{return false;}})();
      if (input.kind==='video'&&(!ftHost||!['auto','feituo',undefined].includes(input.videoProtocol))) {
        const provider=require('./video-provider.cjs');await provider.validate(input);await provider.config(input);
        save(job);
        try{
          let prepared=input;try{await provider.preflight(input,{allowLocal:!!options.prepareVideoReferences});if(options.prepareVideoReferences)prepared=await options.prepareVideoReferences({...input,referenceTaskId:job.id});await provider.preflight(prepared);}catch(e){const detail=String(e.message||'素材准备失败').replaceAll(apiKey?.trim()||'\u0000','[密钥已隐藏]').slice(0,500);save({...job,status:'failed',submissionAttempted:false,error:detail});throw Object.assign(new Error(detail),{beforeSubmission:true});}
          if(options.beforeDispatch)await dispatchGuard();const result=await provider.submit({...prepared,idempotencyKey:job.id});const saved=save({...job,jobId:result.jobId,remoteStatus:result.remoteStatus||result.status,status:result.status==='failed'?'failed':result.videoUrl?'downloading':'submitted',url:result.videoUrl,error:result.errorMessage,nextPollAt:Date.now()+(result.pollAfterSeconds||30)*1000});
          if(result.videoUrl){const linked=linkResult(saved,[result.videoUrl]);if(linked)return linked;try{const filePath=await provider.download({...saved,signal},apiKey,dir);return save({...saved,status:'success',filePath});}catch(e){return save({...saved,warning:'结果已保留，重试查询下载即可'});}}return saved;
        }catch(e){if(e.beforeSubmission){if(read().find(r=>r.id===job.id)?.status!=='failed')save({...job,status:'failed',submissionAttempted:false,error:String(e.message).replaceAll(apiKey?.trim()||'\u0000','[密钥已隐藏]').slice(0,500)});throw e;}const detail=String(e.message||'网络或响应异常').replaceAll(apiKey?.trim()||'\u0000','[密钥已隐藏]').slice(0,500);const message='提交未确认，请先核对上游任务日志；不会自动重复提交。'+detail;save({...job,status:'uncertain',error:message});throw new Error(message);}
      }
      if (input.model?.startsWith('ft-')||ftHost) {
        if(new URL(input.endpoint).origin !== 'https://feituokuajing.com')throw new Error('飞拓模型必须使用 https://feituokuajing.com 接口');
        try{client.validate(input);}catch(error){error.beforeSubmission=true;throw error;}
        save(job);
        try {
          const result = await client.submit({...input,referenceTaskId:job.id,beforePaidDispatch:options.beforeDispatch?dispatchGuard:undefined});
          const saved=save({...job, jobId:result.jobId, status:input.kind==='image'?'downloading':'submitted', urls:result.resultUrls, costYuan:result.costYuan, normalizedPrompt:result.normalizedPrompt, referenceMappings:result.referenceMappings});
          if(input.kind==='image') {
            if(!result.resultUrls?.length) throw new Error('未返回图片结果地址');
            const files=[];for(const url of result.resultUrls) files.push(await downloadToFile(url,dir,'png',{signal}));
            return save({...saved,status:'success',filePath:files[0],files});
          }
          return saved;
        }
        catch (error) { if(error.beforeSubmission){save({...job,status:'failed',submissionAttempted:false,error:error.message});throw error;}const existing=read().find(r=>r.id===job.id); if(existing?.jobId){save({...existing,warning:error.message});return existing;} save({...job,status:'uncertain',error:`提交未确认：${error.message}。请先核对飞拓任务日志，避免重复扣费。`}); throw error; }
      }
      save(job);
      try {
        if(options.beforeDispatch)await dispatchGuard();const filePath = await (input.kind === 'image' ? generateImage : generateVideo)({...input,destDir:dir});
        return save({...job,status:'success',filePath});
      } catch(error) { if(error.downloadReceiptId)return save({...job,status:'downloading',downloadReceiptId:error.downloadReceiptId,error:error.message}); save({...job,status:'failed',error:error.message}); throw error; }
    },
    async refresh({id,apiKey,endpoint,accountId,signal,manual=false,startOriginal=false}) {
      signal?.throwIfAborted();
      if(startOriginal&&libtvRunning.has(id))return latestLibTV(id);
      if(inFlight.has(id)){
        const active=inFlight.get(id);
        const libtvDownload=manual&&!startOriginal&&libtvRetrieving.has(id)&&latestLibTV(id);
        if(libtvDownload?.provider==='libtv'&&Date.now()-(libtvDownload.libtvLastQueryAt||0)>=5000)
          return checkLibTV(accountId,id,{signal,manual});
        return startOriginal?active.then(()=>this.refresh({id,apiKey,endpoint,accountId,signal,manual,startOriginal})):active;
      }
      const work = (async () => {
        let job=read().find(r=>r.id===id);
        if (!job) throw new Error('任务不存在');
        let base=job;
        const saveRefresh=next=>{signal?.throwIfAborted();base=save(next,base);return base;};
        const linkRefresh=(job,urls)=>linkResult(job,urls,saveRefresh);
        if(job.status==='success'&&job.storage==='link'&&job.url)return job;
        if(!['success','failed'].includes(job.status))job={...job,checkedAt:new Date().toISOString(),pollCount:(job.pollCount||0)+1,nextPollAt:Date.now()+(job.workflowRunId?5000:30000)};
        if(job.provider==='likeai'){
          if(likeSubmitting.has(id)||['success','failed'].includes(job.status))return job;
          const service=currentLikeService();
          if(!service)return saveRefresh({...job,warning:'UStori 连接组件尚未就绪'});
          try{
            const result=await service.query({...job,signal});
            job={...job,likeCanvasUrl:result.canvasUrl||job.likeCanvasUrl,nodeId:result.nodeId||job.nodeId,jobId:result.taskId||job.jobId};
            if(result.status==='failed')return saveRefresh({...job,status:'failed',error:result.message||'UStori 原任务失败'});
            if(result.status!=='success')return saveRefresh({...job,status:result.status==='uncertain'?'uncertain':'submitted',
              warning:result.message||'',error:'',nextPollAt:Date.now()+15000});
            return await finishLikeResult(service,job,result,signal,next=>{job=saveRefresh(next);return job;});
          }catch(e){return saveRefresh({...job,warning:e.message});}
        }
        if(job.provider==='libtv')return checkLibTV(accountId,id,{signal,startOriginal,manual});
        if(fnko.isFnkoEndpoint(job.endpoint)){
          if(job.status==='success'||job.status==='failed')return job;
          if(!endpoint||new URL(endpoint).origin!==new URL(job.endpoint).origin)return saveRefresh({...job,warning:'请使用原站新Key查询；未向其他站点发送密钥'});
          if(job.status==='downloading'&&job.urls?.length){const linked=linkRefresh(job,job.urls);if(linked)return linked;
            try{const files=[];for(const url of job.urls)files.push(await fnko.download({...job,apiKey,url,signal},dir));return saveRefresh({...job,status:'success',filePath:files[0],files,warning:'',error:''});}
            catch(e){job={...job,warning:String(e.message).replaceAll(apiKey?.trim()||'\u0000','[密钥已隐藏]').slice(0,500)};if(!job.jobId)return saveRefresh(job);}
          }
          if(!job.jobId)return saveRefresh({...job,warning:'提交尚未确认，请用原请求编号核对站点任务日志，不自动重发'});
          try{
            const result=await fnko.status({...job,apiKey,signal});
            job={...job,remoteStatus:result.status,costYuan:result.costYuan??job.costYuan};
            if(result.status==='failed')return saveRefresh({...job,status:'failed',error:result.errorMessage||'原任务失败'});
            if(result.status!=='success')return saveRefresh({...job,status:'submitted',warning:result.warning||'',error:'',nextPollAt:Date.now()+(job.workflowRunId?5000:30000)});
            const urls=result.resultUrls?.length?result.resultUrls:[result.videoUrl].filter(Boolean);
            if(!urls.length)throw Error('原任务结果尚未就绪');
            const linked=linkRefresh(job,urls);if(linked)return linked;job=saveRefresh({...job,status:'downloading',url:urls[0],urls});const files=[];for(const url of urls)files.push(await fnko.download({...job,apiKey,url,signal},dir));return saveRefresh({...job,status:'success',filePath:files[0],files,warning:'',error:''});
          }catch(e){return saveRefresh({...job,warning:String(e.message).replaceAll(apiKey?.trim()||'\u0000','[密钥已隐藏]').slice(0,500)});}
        }
        const generic=job.kind==='video'&&job.endpoint&&(new URL(job.endpoint).origin!=='https://feituokuajing.com'||!['auto','feituo',undefined].includes(job.videoProtocol));
        const credentialOrigin=job.endpoint?new URL(job.endpoint).origin:job.model?.startsWith('ft-')?'https://feituokuajing.com':null;
        if((generic&&!endpoint)||(credentialOrigin&&endpoint&&new URL(endpoint).origin!==credentialOrigin))return saveRefresh({...job,warning:'接口地址已变化，请使用原服务商配置查询这个任务，未发送密钥'});
        if(generic&&!job.jobId&&job.url&&job.status==='downloading'){const linked=linkRefresh(job,[job.url]);if(linked)return linked;
          try{const filePath=await require('./video-provider.cjs').download({...job,signal},apiKey,dir);return saveRefresh({...job,status:'success',filePath,warning:''});}catch{return saveRefresh({...job,warning:'结果地址下载暂未完成，请稍后重试下载'});}
        }
        if(job.downloadReceiptId){try{const filePath=await retryImageDownload(job.downloadReceiptId,dir,{signal});return saveRefresh({...job,status:'success',filePath,downloadReceiptId:null,error:'',warning:''});}catch(error){return saveRefresh({...job,warning:error.message});}}
        if (!job.jobId || (job.status === 'success' && job.filePath) || job.status === 'failed') return job;
        try {
          if(job.kind==='image' && job.urls?.length) {const files=[];for(const url of job.urls)files.push(await downloadToFile(url,dir,'png',{signal}));return saveRefresh({...job,status:'success',filePath:files[0],files,warning:''});}
          const result=generic?await require('./video-provider.cjs').status({...job,apiKey,signal}):await client.status({jobId:job.jobId,apiKey,signal});
          job={...job,remoteStatus:result.remoteStatus||result.status,checkedAt:result.checkedAt || new Date().toISOString(),costYuan:result.costYuan ?? job.costYuan};
          if (result.status === 'failed') return saveRefresh({...job,status:'failed',error:result.errorMessage || '生成失败'});
          if (result.status !== 'success') return saveRefresh({...job,status:'submitted',nextPollAt:Date.now()+(result.pollAfterSeconds||30)*1000,warning:result.warning || '',error:''});
          if (!result.videoUrl) throw new Error('任务完成但视频地址尚未返回');
          const linked=linkRefresh(job,[result.videoUrl]);if(linked)return linked;job=saveRefresh({...job,status:'downloading',url:result.videoUrl});
          const filePath=generic?await require('./video-provider.cjs').download({...job,signal},apiKey,dir):await downloadToFile(result.videoUrl,dir,'mp4',{signal});
          return saveRefresh({...job,status:'success',filePath,error:'',warning:''});
        } catch(error) { return saveRefresh({...job,warning:error.message}); }
      })();
      inFlight.set(id,work); try{return await work;}finally{inFlight.delete(id);}
    },
    markLocal({id,filePath}) {const job=read().find(r=>r.id===id);if(!job)throw new Error('任务不存在');return save({...job,filePath});},
    markRecorded({id,mediaId}) {const job=read().find(r=>r.id===id);if(!job)throw new Error('任务不存在');return save({...job,mediaId});},
  };
}
module.exports={createGenerationJobs,createGenerationManagers,generationRetainedPaths};
