const fs = require('fs');
const path = require('path');
const {projectMediaMime} = require('./local-project-media.cjs');
const {sendCosUpload,createCosUploadSafety} = require('./cos-upload.cjs');
let protectCosUpload;
function configureCosUploadSafety(options){protectCosUpload=options?createCosUploadSafety(options):undefined;}
// 复用带端点回退的 gateway：域名被拦截时自动切到服务器 IP。
const { gateway: sharedGateway } = require('./cloud-access-service.cjs');
const gateway = (action, payload = {}, token = '') => sharedGateway(action, payload, token);
// 通过服务端签名直传腾讯云 COS：大文件不再经过 JSON base64，避免内存暴涨与请求体超限。
async function uploadToBucket(projectId, filePath, kindHint, token, onUploaded, {
  requestSignature=gateway, putObject=require('./win-ai-api-fetch.cjs').winAIFetch, localShareRequestId,purpose,signal,
  filename:displayFilename,clock,wait,timeoutSignal,uploadSafety=protectCosUpload,validatedAudio,voiceUpload,
}={}) {
  signal?.throwIfAborted();
  const stat=filePath&&path.isAbsolute(filePath)?await fs.promises.stat(filePath,{bigint:true}).catch(()=>null):null;
  if(!stat?.isFile())throw new Error('素材文件不存在');
  const ext = (path.extname(filePath) || '.bin').toLowerCase();
  const mime = validatedAudio?.mime || projectMediaMime(ext, kindHint);
  const filename = displayFilename ? path.basename(displayFilename) : path.basename(filePath);
  const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'doc';
  if(validatedAudio && (Number(stat.size)!==validatedAudio.size || stat.size>64n*1024n*1024n))throw Error('样音文件已更改，请重新选择');
  const body = validatedAudio || (kind!=='image'&&kind!=='audio')
    ? await fs.openAsBlob(filePath,{type:mime})
    : await fs.promises.readFile(filePath);
  const request = {projectId,filename,kind,mime,
    ...(kindHint==='asset'?{purpose:'asset-image'}:purpose?{purpose}:{}),...(localShareRequestId?{localShareRequestId}:{})};
  const send=guard=>sendCosUpload({
    getSignature:()=>voiceUpload?requestSignature('voice-slot-upload-url',{...request,...voiceUpload},token):requestSignature('media-upload-url',request,token),
    putObject,body,mime,signal,clock,wait,timeoutSignal,...guard,
  });
  const identity=[request,voiceUpload,path.normalize(filePath),String(stat.size),String(stat.mtimeNs),String(stat.ctimeNs)];
  const signed=await (uploadSafety?uploadSafety({token,identity,signal},send):send());
  if (onUploaded && Buffer.isBuffer(body)) {
    try { await onUploaded(signed.url,{bytes:body,mime}); } catch {}
  }
  return { url: signed.url || '', objectPath: signed.objectKey, objectKey: signed.objectKey, filename, mime, kind };
}
const timingWriteActions = new Set([
  'storyboard-patch','project-update','project-local-share','director-project-update',
  'director-live-sync','director-version-publish','director-version-restore','prompt-binding-save',
]);
function createCollabService(getSession, {callGateway=gateway, upload=uploadToBucket, verifyStoryboardAudio, validateVoiceAudio, fetchFn=require('./win-ai-api-fetch.cjs').winAIFetch} = {}) {
  const session = () => getSession() || {};
  const account = () => { const a = session().account || session(); if (!a?.id) throw new Error('请先登录账号'); return a; };
  const send = (action, payload, token, options) => {
    const input=timingWriteActions.has(action)?{...payload,storyboardDurationProtocol:1,storyboardVoiceProtocol:1}:payload;
    return options?callGateway(action,input,token,options):callGateway(action,input,token);
  };
  const call = (action, payload = {}) => send(action,payload,session().token || '');
  const reviewCall=async(action,{accountId:expected,...payload})=>{
    const matches=()=>expected===undefined||String(session().account?.id||session().id||'')===String(expected);
    if(!matches())throw Error('账号已变化，请回到原账号继续发布');
    const result=await call(action,payload);
    if(!matches())throw Error('账号已变化，发布回执已保留，请回到原账号重试');
    return result;
  };
  const attaching = new Map();
  const sharingAudio = new Map();
  async function shareStoryboardAudio(p, token, sameSession) {
    const publishing = p.operation === 'publish';
    const shots = publishing ? p.prompts : !p.operation && p.editPolicy === 'direct' ? [p.updates] : [];
    if (!verifyStoryboardAudio || !shots?.some(shot=>shot?.generationConfig?.references?.some(
      ref=>ref.kind==='audio'&&ref.filePath,
    ))) return p;
    const {findStoryboardAudioMedia,storyboardAudioNote,characterVoiceFilename} = await import('../core/storyboardAudioReferences.js');
    const projectId = p.projectId;
    const guard = () => { if (!sameSession()) throw Error('账号已变化，音频共享已停止'); };
    guard();
    const media = [...await callGateway('media-list', {projectId}, token)];
    let permission;
    const roles = publishing ? ['producer','artist','artist_collaborator'] : ['producer','collaborator','artist_collaborator'];
    async function share(ref) {
      const note = storyboardAudioNote(ref);
      if (ref.kind !== 'audio' || !ref.filePath || !note || [ref.projectId,ref.project_id].some(id=>id&&id!==projectId)) {
        return ref;
      }
      let row = findStoryboardAudioMedia(ref, media, projectId);
      const verified = row ? null : await verifyStoryboardAudio(ref.filePath,{projectId,reference:ref});
      const filePath = typeof verified === 'string' ? verified : verified?.filePath;
      if (filePath) {
        permission ||= callGateway('project-get', {projectId}, token);
        const project = await permission;
        if (project.locked || project.deleted_at || !roles.includes(project.myRole)) {
          throw Error('项目已锁定或没有编辑权限');
        }
        guard();
        const key = JSON.stringify([account().id,projectId,note]);
        let work = sharingAudio.get(key);
        if (!work) {
          work = (async()=>{
            const filename=characterVoiceFilename(verified.name,verified.filename,filePath);
            const uploaded = await upload(projectId,filePath,'audio',token,undefined,verified.name?{filename}:undefined);
            guard();
            if (uploaded.kind !== 'audio') throw Error('参考文件的类型不属于音频');
            return callGateway('media-record', {projectId,note,...uploaded,...(verified.name?{filename}:{})}, token);
          })();
          sharingAudio.set(key,work);
          void work.finally(()=>sharingAudio.delete(key)).catch(()=>{});
        }
        try { row = await work; }
        catch(error) { throw Error(`「${ref.name||'参考音频'}」共享失败：${error.message}`); }
        if (row?.id) media.push(row);
      }
      guard();
      if (!row?.id || !row.objectKey) return ref;
      const {filePath:localPath,url,...portable} = ref;
      return {...portable,projectId,mediaId:row.id,objectKey:row.objectKey,filename:row.filename,mime:row.mime};
    }
    const updated = [];
    for (const shot of shots) {
      const config = shot?.generationConfig;
      if (!Array.isArray(config?.references)) { updated.push(shot); continue; }
      const references = [];
      for (const ref of config.references) references.push(await share(ref));
      updated.push({...shot,generationConfig:{...config,references}});
    }
    return publishing ? {...p,prompts:updated} : {...p,updates:updated[0]};
  }
  const attachGenerated = p => {
    const owner = account().id;
    const token = session().token || '';
    const guard = () => {
      if ((p.accountId!==undefined&&String(owner)!==String(p.accountId)) ||
          String(session().account?.id||session().id||'')!==String(owner) || (session().token||'')!==token) {
        throw new Error('账号已变化，已停止保存图片');
      }
    };
    guard();
    const key = `${owner}:${p.projectId}:${p.assetId}:${p.filePath}`;
    if (attaching.has(key)) return attaching.get(key);
    const work = (async () => {
      // Generated filenames are unique and retained during recovery. Reconcile a
      // previous successful record whose response was lost before uploading again.
      const rows = await callGateway('assets-list', {projectId:p.projectId},token);
      guard();
      const existing = rows.find(a=>a.id===p.assetId)?.images?.find(i=>i.filename===path.basename(p.filePath));
      if (existing) return existing;
      const uploaded = await upload(p.projectId,p.filePath,'asset',token);
      guard();
      return callGateway('asset-image-record',{projectId:p.projectId,assetId:p.assetId,episode:p.episode||0,...uploaded},token);
    })().finally(()=>attaching.delete(key));
    attaching.set(key,work); return work;
  };
  return {
    isProducer: () => call('producer-status').then(r => r.isProducer === true),
    adminSetProducer: (p) => call('admin-set-producer', p),
    publishAnalysis:p=>call('analysis-publish',{...p,ackOnly:true}),
    saveArtReview:p=>reviewCall('art-review-save',p),
    savePromptBinding:p=>call('prompt-binding-save',p),
    publishArtReview:p=>reviewCall('art-review-publish',p),
    appendEpisode:p=>call('art-episode-append',p),
    resolveEpisodeIdentity:p=>call('episode-identity-resolve',p),
    async patchStoryboard(p) {
      const expectedToken=session().token||'';
      const expectedAccount=String(session().account?.id||session().id||'');
      const sameSession=()=>String(session().token||'')===String(expectedToken)&&String(session().account?.id||session().id||'')===expectedAccount;
      const {shareableStoryboardPatch}=await import('../core/storyboardBillingPrivacy.js');
      p=await shareStoryboardAudio(shareableStoryboardPatch(p),expectedToken,sameSession);
      if(!sameSession())throw Error('账号已变化，分镜保存已停止');
      try {
        const result=await send('storyboard-patch',p,expectedToken);
        if(!sameSession())throw Error('账号已变化，保存回执已保留，请回到原账号继续');
        return result;
      }
      catch(error) {
        if(!sameSession()||!p.ackOnly||p.operation||!/未确认本次保存/.test(error.message))throw error;
        const saved=await call('project-get',{projectId:p.projectId,episodeId:p.episodeId,shotId:p.shotId,workspaceVersionId:p.workspaceVersionId,shotReceipt:true}).catch(()=>null);
        if(!sameSession())throw Error('账号已变化，保存回执已保留，请回到原账号继续');
        const shot=saved?.storyboardReceipt?.shot;
        if(shot&&(shot.storyboardPublicationId||'')===(p.storyboardPublicationId||'')&&Object.entries(p.updates||{}).every(([key,value])=>require('node:util').isDeepStrictEqual(shot[key],value)))return saved;
        throw error;
      }
    },
    localProjectState: p => call('project-local-state',p),
    prepareLocalShare: p => call('project-local-share-prepare',p),
    readLocalShareReceipt: p => call('project-local-share-receipt',p),
    recoverLocalShare: p => call('project-local-share-recover',p),
    commitLocalShare: p => send('project-local-share',p,session().token || '',{timeoutMs:120000}),
    createProject: (p) => call('project-create', p), listProjects: () => call('project-list', {summary:true}), getProject: (p) => call('project-get', p), updateProject: (p) => call('project-update', p), linkDirector: (p) => call('project-link-director', p), setProjectLocked: (p) => call('project-lock', p), deleteProject: (p) => call('project-delete', p), restoreProject: (p) => call('project-restore', p), purgeProject: p => call('project-purge',p),
    createDirectorProject: (p) => call('director-project-create', p), listDirectorProjects: (p={}) => call('director-project-list',p), getDirectorProject: (p) => call('director-project-get', p), updateDirectorProject: (p) => call('director-project-update', p), deleteDirectorProject: (p) => call('director-project-delete', p), setDirectorProjectLocked: (p) => call('director-project-lock', p),
    directorListMembers: (p) => call('director-members-list', p), directorAddMember: (p) => call('director-member-add', p), directorRemoveMember: (p) => call('director-member-remove', p),
    directorSyncLive:p=>call('director-live-sync',p),
    directorListVersions:p=>call('director-version-list',p),directorGetVersion:p=>call('director-version-get',p),directorPublishVersion:p=>call('director-version-publish',p),directorRestoreVersion:p=>call('director-version-restore',p),
    createAsset: (p) => call('asset-create', p), listAssets: (p) => call('assets-list', p), updateAsset: (p) => call('asset-update', p),
    setAssetReferenceImagePreference: p => call('asset-reference-image-preference', p),
    resolveAssetImage: (p) => call('asset-image-url', p),
    attachAssetImage: async (p) => { const uploaded = await upload(p.projectId, p.filePath, 'asset', session().token || ''); return call('asset-image-record', { ...p, ...uploaded }); },
    attachGeneratedAssetImage: attachGenerated,
    deleteAssetImage: (p) => call('asset-image-delete', p), clearAssetImages: (p) => call('asset-images-clear', p),
    listMembers: (p) => call('members-list', p), addMember: (p) => call('member-add', p), updateMemberRole: (p) => call('member-role', p), removeMember: (p) => call('member-remove', p),
    listTasks: (p) => call('tasks-list', p), assignTask: (p) => call('task-assign', p), updateTask: (p) => call('task-update', p), deleteTask: (p) => call('task-delete', p),
    listVoiceSlots: p => call('voice-slots-list',p),
    updateVoiceSlot: p => reviewCall('voice-slot-update',p),
    resolveVoiceAudio: p => call('voice-slot-audio',p),
    async uploadVoiceSample(p,{signal}={}) {
      const owner=account().id, token=session().token;
      const check=()=>{signal?.throwIfAborted();if(!token||session().token!==token||owner!==account().id||p.accountId&&p.accountId!==owner)throw Error('账号已变化，样音上传已停止');};
      check();
      const {projectId,key,candidateId,sourceId,identity,legacyAdopted}=p;
      if(!validateVoiceAudio || !candidateId || !sourceId)throw Error('样音来源无效');
      const metadata={projectId,key,candidateId,sourceId,identity,legacyAdopted:legacyAdopted===true};
      try {
        const prior=await send('voice-slot-register',metadata,token);
        check();
        return prior;
      } catch(error) {
        check();
        if(error.status!==404)throw error;
      }
      const verified=await validateVoiceAudio(p.source?.filePath,{signal,projectId});
      check();
      const filename=(String(identity?.name||'人物').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,130)||'人物')+'音色'+verified.extension;
      const uploaded=await upload(projectId,verified.filePath,'audio',token,undefined,{filename,validatedAudio:verified,voiceUpload:{key,candidateId},signal,requestSignature:callGateway});
      check();
      const result=await send('voice-slot-register',{...metadata,objectKey:uploaded.objectKey},token);
      check();
      return result;
    },
    listMedia: (p) => call('media-list', p),
    uploadMedia: async (p) => { const uploaded = await upload(p.projectId, p.filePath, p.kind, session().token || ''); return call('media-record', { ...p, ...uploaded }); },
    recordGeneratedMedia: async (p) => { const uploaded = await upload(p.projectId, p.filePath, p.kind || 'media', session().token || ''); return call('media-record', { ...p, ...uploaded }); },
    deleteMedia: async ({accountId:expected,...p}) => {
      if(expected!==undefined&&String(account().id)!==String(expected))throw Error('账号已切换，删除已停止');
      const result=await call('media-delete',p);
      // The record is already gone: report cleanup separately so callers always
      // remove stale draft references even when COS is temporarily unreachable.
      if(!result?.remove?.url)return result;
      try {
        const response=await fetchFn(result.remove.url,{method:'DELETE',headers:{Authorization:result.remove.authorization},redirect:'error',signal:AbortSignal.timeout(15000)});
        await response.body?.cancel?.();
        if(!response.ok&&response.status!==404)throw Error('object cleanup failed');
        return {...result,objectDeleted:true};
      } catch {return {...result,objectDeleted:false,cleanupWarning:'素材记录已删除，云端文件清理暂未完成'};}
    }, listMessages: (p) => call('messages-list', p), sendMessage: async (p) => { const uploaded = p.imagePath ? await upload(p.projectId, p.imagePath, 'chat', session().token || '') : null; return call('message-send', { projectId:p.projectId,content:p.content,imageUrl:uploaded?.url||'' }); }, getStats: (p) => call('stats-get', p),
    _account: account,
  };
}
module.exports = { createCollabService, uploadToBucket, gateway, configureCosUploadSafety };
