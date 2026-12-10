const {roleFor,memberView}=require('../shared/collab-access.cjs');
const {workspaceForPayload}=require('./storyboard-merge.cjs');
const {storyboardWorkspaceEpisode}=require('../shared/storyboard-workspaces.cjs');
const {sourceProtection,referencesDirector}=require('./cloud-recycle.cjs');
const {validateImageComposition}=require('./image-composition.cjs');
const {ART_ROLES,isPendingLocalShare,assetImageObject,objectFromLink}=require('./project-media-policy.cjs');
const {parseAssetReferencePreference}=require('../shared/asset-reference-preference.cjs');
const {assetImageLink}=require('./asset-image-links.cjs');
const adoptedImageSelector=import('../shared/adopted-asset-image.mjs');
const DENY = { status: 403, body: { error: '你没有这个项目的操作权限' } };
const NOT_FOUND = { status: 404, body: { error: '项目不存在或无权访问' } };
const LOCKED = { status: 423, body: { error: '项目已锁定，暂不可编辑' } };
const DELETED = { status: 410, body: { error: '项目已删除，请先在回收站恢复' } };
const STATE_UNAVAILABLE = { status: 503, body: { error: '暂时无法确认项目锁定状态，请稍后重试' } };
const ok = (body) => ({ status: 200, body });
const actionError=error=>({status:error.status,body:{error:error.message,...(error.code==='STORYBOARD_DURATION_UPGRADE_REQUIRED'?{code:error.code}:{})}});

// 统一处理：仓储返回 null 表示无权限或不存在。
const guard = (value) => (value === null || value === undefined ? null : value);

// 与 Supabase 版一致的内部标记：不能泄露给客户端，且要从中提取导演项目关联。
const COLLAB_SENTINEL = '[COLLAB_PROJECT]';
const DIRECTOR_SENTINEL = '[DIRECTOR_PROJECT]';
const ordinaryCollab = row => Boolean(row && !isPendingLocalShare(row) && !String(row.genre || '').includes(DIRECTOR_SENTINEL));
const recycled=row=>Boolean(row?.deleted_at||String(row?.genre||'').includes('[RECYCLE_UNTIL:'));
const LOCK_SENTINEL = '[PROJECT_LOCKED]';
const recycleUntil = (genre) => (String(genre || '').match(/\[RECYCLE_UNTIL:([^\]]+)\]/) || [])[1] || '';
const collabSource = (genre) => (String(genre || '').match(/\[COLLAB_SOURCE:([^\]]+)\]/) || [])[1] || '';
const stripInternalGenre = (genre) => String(genre || '')
  .replace(/\n?\[(?:COLLAB_PROJECT|DIRECTOR_PROJECT|PROJECT_LOCKED|COLLAB_LOCAL_SOURCE|COLLAB_SOURCE:[^\]]+|RECYCLE_UNTIL:[^\]]+|LOCAL_SHARE_(?:PENDING|RECEIPT):[^\]]+)\]/g, '')
  .trim();

// 协作者统一开放业务区，兼容旧桌面客户端中认识的完整业务身份。
function present(row, myRole) {
  const {viewer_role,...fields}=row;
  const legacyPurge = recycleUntil(row.genre);
  const marked = String(row.genre||'').includes('[RECYCLE_UNTIL:');
  const parseDate = value => value ? new Date(value).getTime() : NaN;
  const removedAt=parseDate(row.deleted_at);
  const explicit=parseDate(row.purge_after ?? legacyPurge);
  const purgeTime=Number.isFinite(explicit)?explicit:removedAt+3*86400000;
  const legacyDeleted = purgeTime - 3 * 86400000;
  return {
    ...fields,
    genre: stripInternalGenre(row.genre),
    director_project_id: row.director_project_id || collabSource(row.genre),
    locked: String(row.genre || '').includes(LOCK_SENTINEL),
    // 回收站：Supabase 用 genre 里的 RECYCLE_UNTIL 标记表达删除态，
    // 客户端靠 deleted_at 显示“恢复项目”，靠 purge_after 显示到期时间。
    deleted_at: Number.isFinite(parseDate(row.deleted_at)) ? row.deleted_at
      : marked ? new Date(Number.isFinite(legacyDeleted) && Math.abs(legacyDeleted) <= 8.64e15 ? legacyDeleted : 0).toISOString() : null,
    purge_after: Number.isFinite(purgeTime) ? new Date(purgeTime).toISOString() : null,
    myRole,
  };
}

async function roleOf(pid,user,repo,row) {
  row ||= await (repo.getProjectAccess || repo.getProject).call(repo,pid,user.id);
  if (!row) return null;
  if (row.owner_id===user.id || row.viewer_role) return roleFor(row,user.id,row.viewer_role);
  const member=repo.findMembership ? await repo.findMembership(pid,user.id) :
    (await repo.listMembers?.(pid,user.id))?.find(item=>item.user_id===user.id);
  return roleFor(row,user.id,member?.role);
}

async function attachRole(row,user,repo) {
  if(!row)return row;
  const role=await roleOf(row.id,user,repo,row);
  return role?present(row,role):null;
}

function storyboardReceipt(row,payload) {
  const raw=(row.episodes||[]).find(value=>value.id===payload.episodeId);
  const workspaceVersionId=workspaceForPayload(payload),episode=raw&&storyboardWorkspaceEpisode(raw,workspaceVersionId);
  const shot=(episode?.storyboardPrompts||episode?.prompts||[]).find(value=>value.id===payload.shotId);
  if(!shot)return null;
  return {id:row.id,storyboardReceipt:{episodeId:episode.id,shot,...(payload.workspaceVersionId?{workspaceVersionId}:{}),publicationId:shot.storyboardPublicationId||'',separate:Boolean(episode.storyboardPrompts)}};
}

async function handleAction(action, payload, user, repo, signer = null, imagePreview = null, {readOnly=false} = {}) {
  if (!user) return { status: 401, body: { error: '请先登录账号' } };
  const projectId = payload.projectId || payload.id;
  if (['project-restore','project-purge'].includes(action) && (typeof projectId !== 'string' || !projectId.trim())) {
    return {status:400,body:{error:'缺少要恢复的项目编号'}};
  }
  const producer = user.is_producer === true || user.is_admin === true;

  if (action === 'producer-status') return ok({ isProducer: producer });

  const COLLAB_ACTIONS = ['project-get','project-update','project-delete','project-restore','project-purge','project-lock','project-link-director','stats-get',
    'episode-identity-resolve','art-episode-append','analysis-publish','prompt-binding-save','art-review-save','art-review-publish','storyboard-patch','assets-list','asset-create','asset-update','asset-reference-image-preference','asset-image-record','asset-image-url','asset-image-delete','asset-images-clear',
    'tasks-list','task-assign','task-update','task-delete','messages-list','message-send'];
  let collabRow;
  const fullProjectRead = action==='project-get' && !payload.bindingContext && !payload.shotReceipt && !payload.accessOnly && repo.getProjectAccess;
  if(projectId&&COLLAB_ACTIONS.includes(action)&&!fullProjectRead) {
    collabRow=action==='asset-image-url'&&repo.getAssetImageProjectAccess
      ? await repo.getAssetImageProjectAccess(projectId,user.id)
      : await (repo.getProjectAccess || repo.getProject).call(repo,projectId,user.id);
    if(!ordinaryCollab(collabRow)||recycled(collabRow)&&collabRow.owner_id!==user.id)return action==='project-get'?NOT_FOUND:DENY;
  }

  // Ordinary writes fail closed. Restore may reactivate a recycled project;
  // project-lock may unlock a live one, but cannot mutate a recycled one.
  const WRITE_ACTIONS = ['asset-create','asset-update','asset-reference-image-preference','asset-image-record','asset-image-delete','asset-images-clear','task-assign','task-update','task-delete','media-record','media-delete','message-send',
    'episode-identity-resolve','project-update','project-delete','project-link-director','art-episode-append','analysis-publish','prompt-binding-save','art-review-save','art-review-publish','storyboard-patch','member-add','member-remove','member-role','project-lock'];
  if (WRITE_ACTIONS.includes(action)) {
    if (!projectId) return DENY;
    const row = collabRow || await (repo.getProjectAccess || repo.getProject).call(repo,projectId,user.id);
    if (!ordinaryCollab(row)) return DENY;
    if (row.deleted_at || String(row.genre||'').includes('[RECYCLE_UNTIL:')) return DELETED;
    if (['project-delete','project-lock','project-link-director','member-add','member-remove','member-role','asset-images-clear'].includes(action) && row.owner_id!==user.id) return DENY;
    if (action !== 'project-lock') {
      if (String(row.genre||'').includes(LOCK_SENTINEL)) return LOCKED;
      if (action !== 'project-update' || !repo.getProjectAccess) {
        let locked;
        try { locked = await repo.isProjectLocked(projectId); } catch { return STATE_UNAVAILABLE; }
        if (locked === true) return LOCKED;
        if (locked !== false) return STATE_UNAVAILABLE;
      }
    }
  }

  let localShareMethod;
  if (action === 'project-local-state') localShareMethod = 'localProjectState';
  if (action === 'project-local-share-prepare') localShareMethod = 'prepareLocalProjectShare';
  if (action === 'project-local-share') localShareMethod = 'shareLocalProject';
  if (action === 'project-local-share-receipt') localShareMethod = 'localProjectShareReceipt';
  if (action === 'project-local-share-recover') localShareMethod = 'recoverLocalProjectShare';
  if (localShareMethod) {
    if (typeof repo[localShareMethod] !== 'function') return STATE_UNAVAILABLE;
    try {
      const verifyVoiceObject=signer&&localShareMethod==='shareLocalProject'
        ? (objectKey,mime)=>require('./voice-object-verification.cjs').readVoiceObject(signer.signDownload({objectKey,ttlSeconds:90}).url,mime)
        : undefined;
      const result = await repo[localShareMethod](payload, user, {verifyVoiceObject});
      if(result.member)result.member=memberView(result.member,user.id);
      if (result.project) result.project = present(result.project, 'producer');
      if (result.completed){
        result.completed.project = present(result.completed.project, 'producer');
        if(result.completed.member)result.completed.member=memberView(result.completed.member,user.id);
      }
      return ok(result);
    } catch (error) {
      if (error.status) return {status: error.status, body: {error: error.message, ...(error.code ? {code:error.code} : {})}};
      throw error;
    }
  }

  if (action === 'project-purge') {
    if(collabRow.owner_id!==user.id||!recycled(collabRow))return DENY;
    const removed=await repo.purgeProject(projectId,user.id);
    return removed?ok({ok:true}):DENY;
  }

  // ---- 协作项目 ----
  if (action === 'project-create') {
    try {
      const created = await repo.createProject({ ...payload, ownerId: user.id, ownerName: user.display_name || user.username, ownerUsername: user.username });
      return ok(await attachRole(created, user, repo));
    } catch (error) {if (error.status) return {status:error.status,body:{error:error.message}}; throw error;}
  }
  if (action === 'project-list') {
    // 只返回“协作项目”（非导演文档）；含回收站中的项目，客户端据 deleted_at 显示恢复入口。
    const rows = (await repo.listProjects(user.id, {summary:payload.summary===true})) || [];
    const collabOnly = rows.filter((row) => !String(row.genre || '').includes(DIRECTOR_SENTINEL) && !String(row.genre || '').includes('[LOCAL_SHARE_PENDING:'));
    const projects = await Promise.all(collabOnly.map((row) => attachRole(row, user, repo))).then(rows=>rows.filter(row=>row&&(!row.deleted_at||row.owner_id===user.id)));
    return ok(payload.summary ? projects.map(({script, episodes, analysis_output, analysis_progress, episode_count, ...row}) => ({
      ...row, episodeCount: episode_count ?? (Array.isArray(episodes) ? episodes.length : 0),
    })) : projects);
  }
  if(action==='project-get'&&payload.accessOnly===true){
    const view=await attachRole(collabRow,user,repo);
    return view?ok({id:view.id,owner_id:view.owner_id,myRole:view.myRole,locked:view.locked,deleted_at:view.deleted_at}):NOT_FOUND;
  }
  if (action === 'project-get' && payload.bindingContext===true) {
    const row=await repo.getProject(projectId,user.id);if(!row)return NOT_FOUND;
    const view=await attachRole(row,user,repo);if(!view)return NOT_FOUND;
    const saved=row.analysis_progress?._sharedPromptBinding;
    const bindingSources=Object.fromEntries(require('./collab-episodes.cjs').readableNumberedEpisodes(row.episodes).map(({number,episode})=>[number,require('node:crypto').createHash('sha256').update(episode.content||'').digest('hex')]));
    return ok({id:row.id,myRole:view.myRole,locked:view.locked,deleted_at:row.deleted_at||view.deleted_at,bindingSources,...(saved&&payload.knownBindingRevision===saved.revision?{bindingUnchanged:true}:{analysis_progress:{_sharedPromptBinding:saved||null}})});
  }
  if (action === 'project-get' && payload.shotReceipt===true) {
    const row=await repo.getProject(projectId,user.id);
    const receipt=row&&storyboardReceipt(row,payload);
    return receipt?ok(receipt):NOT_FOUND;
  }
  if (action === 'project-get') {
    try {const r = !readOnly && repo.refreshDirectorPrompts ? await repo.refreshDirectorPrompts(projectId,user.id) : await repo.getProject(projectId, user.id); const result=ordinaryCollab(r)&&(!recycled(r)||r.owner_id===user.id)&&await attachRole(r,user,repo);return result?ok(result):NOT_FOUND;}
    catch(error){if(error.status)return {status:error.status,body:{error:error.message}};throw error;}
  }
  if (action === 'episode-identity-resolve') {
    if(!await roleOf(projectId,user,repo,collabRow))return DENY;
    try {
      const saved=await repo.resolveEpisodeIdentity(projectId,payload,user.id);
      return saved?ok(await attachRole(saved,user,repo)):DENY;
    }catch(error){if(error.status)return {status:error.status,body:{error:error.message,...(error.code?{code:error.code}:{})}};throw error;}
  }
  if (action === 'art-episode-append') {
    if (await repo.isProjectLocked(projectId)) return LOCKED;
    const row = await repo.getProject(projectId, user.id);
    if (!row || String(row.genre || '').includes(DIRECTOR_SENTINEL)) return DENY;
    if (!['producer', 'artist', 'artist_collaborator'].includes(await roleOf(projectId, user, repo))) return DENY;
    try {
      const saved = await repo.appendArtEpisode(projectId, payload, user.id);
      return saved ? ok(await attachRole(saved, user, repo)) : DENY;
    } catch (error) {
      if (error.status) return {status: error.status, body: {error: error.message}};
      throw error;
    }
  }
  if (action === 'analysis-publish'){
    if(!['producer','artist','artist_collaborator'].includes(await roleOf(projectId,user,repo)))return DENY;
    try{const saved=await repo.publishAnalysis(projectId,payload,user.id);return saved?ok(payload.ackOnly?{id:saved.id,updated_at:saved.updated_at,fingerprint:payload.fingerprint}:await attachRole(saved,user,repo)):DENY;}
    catch(e){if(e.status)return {status:e.status,body:{error:e.message}};throw e;}
  }
  if (action === 'prompt-binding-save'){
    if(!['producer','artist','artist_collaborator'].includes(await roleOf(projectId,user,repo)))return DENY;
    try{const saved=await repo.savePromptBinding(projectId,payload,user.id);return saved?ok(payload.ackOnly?require('./prompt-binding.cjs').bindingReceipt(projectId,saved):saved):DENY;}
    catch(error){if(error.status)return actionError(error);throw error;}
  }
  if (action === 'art-review-save'||action === 'art-review-publish'){
    if(!['producer','artist','artist_collaborator'].includes(await roleOf(projectId,user,repo)))return DENY;
    try{const saved=await (action==='art-review-save'?repo.saveArtReview(projectId,payload,user.id):repo.publishArtReview(projectId,payload,user.id));return saved?ok(saved):DENY;}
    catch(error){if(error.status)return {status:error.status,body:{error:error.message}};throw error;}
  }
  if (action === 'storyboard-patch') {
    if(await repo.isProjectLocked(projectId))return LOCKED;
    const role=await roleOf(projectId,user,repo);
    if(!(['publish','publish-partial'].includes(payload.operation)?['producer','artist','artist_collaborator']:['producer','collaborator','artist_collaborator']).includes(role))return DENY;
    try{
      const saved=await repo.patchStoryboard(projectId,payload,user.id);
      if(!saved)return DENY;
      if(payload.ackOnly===true&&['publish','publish-partial'].includes(payload.operation))return ok({id:saved.id,publicationReceipt:{publicationId:payload.publicationId,episodeNumber:payload.episodeNumber,sceneIds:payload.sceneIds,updatedAt:saved.updated_at}});
      if(payload.ackOnly===true&&!payload.operation){
        const receipt=storyboardReceipt(saved,payload);
        return receipt?ok(receipt):NOT_FOUND;
      }
      return ok(await attachRole(saved,user,repo));
    }
    catch(error){if(error.status)return actionError(error);throw error;}
  }
  if (action === 'project-update') {
    // Supabase 契约：updates + scope，按 scope 限定可写字段与所需角色。
    const myRole = await roleOf(projectId, user, repo, collabRow);
    if (!myRole) return DENY;
    const scope = String(payload.scope || '');
    if (!['', 'director-sync', 'storyboard','art-image-settings'].includes(scope)) return DENY;
    if (scope === 'director-sync' && myRole !== 'producer') return DENY;

    if (scope === 'storyboard' && !['producer', 'collaborator', 'artist_collaborator'].includes(myRole)) return DENY;
    if (scope === 'art-image-settings' && !['producer','artist','artist_collaborator'].includes(myRole)) return DENY;
    const keys = scope === 'director-sync' ? ['script', 'episodes']
      : scope === 'storyboard' ? ['episodes']
      : scope === 'art-image-settings' ? ['image_composition']
      : ['name', 'style', 'genre', 'script', 'analysis_output', 'episodes'];
    const updates = payload.updates || payload;
    const allowed = {};
    for (const k of keys) if (k in updates) allowed[k] = updates[k];
    try {
      if('image_composition' in allowed)validateImageComposition(allowed.image_composition);
      const protocol=payload.storyboardDurationProtocol===undefined&&payload.storyboardVoiceProtocol===undefined?[]:[{
        ...(payload.storyboardDurationProtocol!==undefined?{storyboardDurationProtocol:payload.storyboardDurationProtocol}:{}),
        ...(payload.storyboardVoiceProtocol!==undefined?{storyboardVoiceProtocol:payload.storyboardVoiceProtocol}:{}),
      }];
      const saved = guard(scope === 'director-sync' && repo.syncDirectorSnapshot ? await repo.syncDirectorSnapshot(projectId,allowed,user.id,...protocol) : await repo.updateProjectFields(projectId, allowed,user.id,scope,...protocol));
      return saved ? ok(await attachRole(saved, user, repo)) : DENY;
    } catch (error) {if (error.status) return actionError(error); throw error;}
  }
  if (action === 'project-delete') { const r = guard(await repo.softDeleteProject(projectId, user.id)); return r ? ok({ ok: true, purgeAfter: r.purge_after }) : DENY; }
  if (action === 'project-restore') {
    if(collabRow.owner_id!==user.id)return DENY;
    if(!recycled(collabRow))return {status:409,body:{error:'项目不在回收站'}};
    const expired=()=>sourceProtection(collabRow)==='expired'||Date.parse(present(collabRow,'producer').purge_after)<=Date.now();
    if(expired())return {status:410,body:{error:'云端三天恢复期已到期',code:'RECYCLE_EXPIRED'}};
    const r=guard(await repo.restoreProject(projectId,user.id));
    if(r)return ok({ok:true});
    if(expired())return {status:410,body:{error:'云端三天恢复期已到期',code:'RECYCLE_EXPIRED'}};
    return {status:409,body:{error:'关联导演源已不可用或无权访问，项目尚未恢复，请核对源项目和权限',code:'DIRECTOR_SOURCE_UNAVAILABLE'}};
  }
  if (action === 'project-lock') { const r = guard(await repo.setProjectLocked(projectId, payload.locked !== false, user.id)); return r ? ok({ ok: true }) : DENY; }
  if (action === 'project-link-director') {
    try{const r = guard(await repo.linkDirectorProject(projectId, payload.directorProjectId, user.id)); return r ? ok({ ok: true }) : DENY;}
    catch(error){if(error.status)return {status:error.status,body:{error:error.message}};throw error;}
  }
  if (action === 'stats-get') {
    // Supabase 契约：返回 {members, activity, media} 三个数组，客户端 summarizeActivity 会遍历。
    if (!projectId || await roleOf(projectId, user, repo, collabRow) !== 'producer') return DENY;
    const bundle = await repo.getStatsBundle(projectId,user.id);
    if (!bundle) return DENY;
    return ok({ members: bundle.members || [], activity: bundle.activity || [], media: bundle.media || [] });
  }

  if (action === 'director-live-sync') {try{return ok(await repo.syncDirectorLive(projectId,payload,user.id,user.display_name||user.username));}catch(e){if(e.status)return actionError(e);throw e;}}
  // ---- 导演项目 ----
  const DIRECTOR_ACTIONS = ['director-project-get','director-project-update','director-project-delete','director-project-lock','director-version-list','director-version-get','director-version-publish','director-version-restore',
    'director-members-list','director-member-add','director-member-remove'];
  if (DIRECTOR_ACTIONS.includes(action)) {
    const pid = payload.directorProjectId || projectId;
    const row = pid && await (repo.getProjectAccess || repo.getProject || repo.getDirectorProject).call(repo,pid,user.id);
    if (!row || !String(row.genre || '').includes(DIRECTOR_SENTINEL)
      || String(row.genre || '').includes(COLLAB_SENTINEL) || row.deleted_at || recycleUntil(row.genre))
      return action === 'director-project-get' ? NOT_FOUND : DENY;
  }
  if (action === 'director-project-create') {
    if (!producer) return { status: 403, body: { error: '需要制片人权限才能开启导演协作' } };
    try { return ok(await repo.createDirectorProject({ ...payload, ownerUsername: user.username }, user.id, user.display_name || user.username)); }
    catch(error) { if(error.status) return {status:error.status,body:{error:error.message}}; throw error; }
  }
  if (action === 'director-project-list') {
    // 客户端 cloudForProject 依赖 analysis_output === 导演项目本地ID；
    // “管理协作/开启导演协作”按钮依赖 myRole / locked / collaborationLinked。
    const rows = (await repo.listDirectorProjectRows(user.id)) || [];
    const aliasesOf = row => [row.id,'cloud-'+row.id,row.analysis_output].filter(Boolean);
    const aliases = [...new Set(rows.flatMap(aliasesOf))];
    let links = [];
    try { links = (await repo.listCollabLinks(aliases,user.id)) || []; } catch { return {status:503,body:{error:'暂时无法确认云端项目关联，请稍后刷新'}}; }
    const linksById = new Map();
    for (const link of links) {
      const keys = new Set([link.director_project_id,...[...String(link.genre||'').matchAll(/\[COLLAB_SOURCE:([^\]]+)\]/g)].map(match=>match[1])]);
      for (const key of keys) {
        const entries = linksById.get(key) || [];
        entries.push(link);
        linksById.set(key,entries);
      }
    }
    const out = [];
    for (const row of rows) {
      const {viewer_role,...fields} = row;
      const myRole = row.owner_id === user.id ? 'producer' : viewer_role || (await repo.findMembership(row.id,user.id))?.role;
      if (!myRole) continue;
      const source = row.analysis_output || '';
      // Three-day recovery copies must retain the same source protection as live ones.
      const references=[...new Set(aliasesOf(row).flatMap(alias=>linksById.get(alias)||[]))].filter(link=>referencesDirector(link,row));
      const protectedStates=references.map(link=>sourceProtection(link)).filter(status=>status!=='expired');
      const collaborationLinked=protectedStates.length>0;
      const collaborationProtection=protectedStates.includes('active')?'active':protectedStates.includes('unknown')?'unknown':collaborationLinked?'recycle':'none';
      out.push({
        ...fields,
        genre: stripInternalGenre(row.genre),
        analysis_output: source,
        myRole,
        locked: String(row.genre || '').includes(LOCK_SENTINEL),
        collaborationLinked,
        collaborationProtection,
      });
    }
    if(payload.associations!==undefined){
      try{return ok({projects:out,associations:await repo.directorAssociationStates(payload.associations,user.id)});}
      catch(error){return {status:error.status||503,body:{error:error.status?error.message:'暂时无法核验本地项目的云端关联'}};}
    }
    return ok(out);
  }
  if (action === 'director-project-get') { const r = guard(await repo.getDirectorProject(payload.directorProjectId || projectId, user.id)); return r ? ok(r) : NOT_FOUND; }
  if(action === 'director-version-list' || action === 'director-version-get' || action === 'director-version-publish' || action === 'director-version-restore'){
    const pid=payload.directorProjectId||projectId;
    try{
      const name=user.display_name||user.username||'';
      const result=action==='director-version-list'?await repo.listDirectorVersions(pid,payload,user.id):action==='director-version-get'?await repo.getDirectorVersion(pid,payload.versionId,user.id):action==='director-version-publish'?await repo.publishDirectorVersion(pid,payload,user.id,name):await repo.restoreDirectorVersion(pid,payload,user.id,name);
      if(!result)return DENY;
      if(result.versionConflict)return {status:409,body:{error:result.error,versionId:result.versionId}};
      return ok(result);
    }catch(e){if(e.status)return actionError(e);throw e;}
  }
  if (action === 'director-project-update') return {status:426,body:{error:'导演协作已改为本地编辑、手动上传及版本保留。请更新到 2.8.21，使用“上传云端”；本地修改已保留。'}};
  if (action === 'director-project-delete') { try {const r = guard(await repo.deleteDirectorProject(payload.directorProjectId || projectId, user.id)); return r ? ok({ ok: true }) : DENY;} catch(error) {if(error.status)return {status:error.status,body:{error:error.message}};throw error;} }
  if (action === 'director-project-lock') { const r = guard(await repo.setDirectorProjectLocked(payload.directorProjectId || projectId, payload.locked !== false, user.id)); return r ? ok({ ok: true }) : DENY; }

  let collaborationMembersProject;
  // ---- 成员（导演项目与协作项目共用成员表）----
  if (['members-list','member-add','member-remove','member-role'].includes(action)) {
    if (payload.directorProjectId && payload.directorProjectId !== projectId) return DENY;
    const row=projectId&&await (repo.getProjectAccess||repo.getProject).call(repo,projectId,user.id);
    if(!ordinaryCollab(row))return DENY;
    collaborationMembersProject=row;
  }
  if (action === 'director-members-list' || action === 'members-list') {
    const pid = payload.directorProjectId || projectId;
    const r = guard(await repo.listDirectorMembers(pid, user.id, action === 'director-members-list' ? 'director' : 'collab'));
    return r ? ok(collaborationMembersProject?r.map(row=>memberView(row,collaborationMembersProject.owner_id)):r) : NOT_FOUND;
  }
  if (action === 'director-member-add' || action === 'member-add') {
    const pid = payload.directorProjectId || projectId;
    const r = guard(await repo.addDirectorMember(pid, payload, user.id, action === 'director-member-add' ? 'director' : 'collab'));
    if (!r) return DENY;
    if (r.error === 'user_not_found') return { status: 404, body: { error: '账号不存在、已停用或没有影视项目权限' } };
    return ok(collaborationMembersProject?memberView(r,collaborationMembersProject.owner_id):r);
  }
  if (action === 'director-member-remove' || action === 'member-remove') {
    const pid = payload.directorProjectId || projectId;
    const r = guard(await repo.removeDirectorMember(pid, payload, user.id, action === 'director-member-remove' ? 'director' : 'collab'));
    return r ? ok({ ok: true }) : DENY;
  }
  if (action === 'member-role') { const r = guard(await repo.updateMemberRole(projectId, payload, user.id)); return r ? ok(memberView(r,collaborationMembersProject.owner_id)) : DENY; }

  // ---- 资产 ----
  if (action === 'assets-list') {
    const {matchAdoptedAssetImage}=await adoptedImageSelector;
    const rows = (await repo.listAssets(projectId, user.id)) || [];
    let images = [];
    try { images = (await repo.listAssetImages(projectId, user.id)) || []; } catch { images = []; }
    // 资产附带图片列表：signer 在 media 层负责签名，这里只给出对象路径。
    const byAsset = new Map();
    for (const image of new Map(images.map(image=>[image.id,image])).values()) {
      const group = byAsset.get(image.asset_id) || [];
      group.push(image);
      byAsset.set(image.asset_id,group);
    }
    return ok(rows.map(({no_reference_image, ...row}) => {
      const group = byAsset.get(row.id) || [];
      const pointer = assetImageLink(row.image_url,signer,projectId);
      const pictures = group.map(img=>({id:img.id,projectId,assetId:row.id,...assetImageLink(img.object_path||img.url,signer,projectId),filename:img.filename,mime:img.mime}));
      const adopted = group.find(img=>row.image_url&&(img.object_path||img.url)===row.image_url)
        || matchAdoptedAssetImage(pictures,pointer.objectKey);
      return {
        ...row, image_url:pointer.url,
        adoptedImageId:adopted?.id||null,
        noReferenceImage:no_reference_image===true&&!row.image_url,
        images:pictures,
      };
    }));
  }
  if (action === 'asset-image-url') {
    const withPreview = async image => {
      if (payload.preview === true && imagePreview) {
        const previewDataUrl = await imagePreview(image,{quick:payload.quickPreview===true}).catch(() => null);
        if (previewDataUrl) return ok({...image, previewDataUrl});
      }
      return ok(image);
    };
    // Older desktops use the retained reference ID as an image ID after a new
    // desktop has saved a seat. The composite form is a seat, never a media ID.
    const legacySeat = payload.assetId && typeof payload.imageId==='string' && (payload.imageId===payload.assetId||payload.imageId.startsWith(payload.assetId+':'));
    if (payload.assetImageSlot === true || legacySeat) {
      if (!collabRow || !payload.assetId) return NOT_FOUND;
      const asset = await repo.findAdoptedAssetImage(projectId,payload.assetId,user.id);
      if (!asset) return NOT_FOUND;
      if (!asset.image_url) return {status:404,body:{code:'ASSET_SLOT_EMPTY',error:'资产卡片暂无已采用图片，请到资产中采用一张图片'}};
      return withPreview({id:asset.image_id||'legacy',projectId,assetId:payload.assetId,
        ...assetImageLink(asset.image_url,signer,projectId),filename:asset.filename,mime:asset.mime});
    }
    if (payload.imageId && payload.imageId !== 'legacy') {
      const image = await repo.findMedia(payload.imageId, user.id);
      if (image) {
        if ((projectId && image.project_id !== projectId) || (payload.assetId && image.asset_id !== payload.assetId)
          || (payload.assetId && image.kind && image.kind !== 'asset-image')) return NOT_FOUND;
        return withPreview({ id: image.id, projectId: image.project_id, assetId: image.asset_id, ...assetImageLink(image.object_path || image.url, signer,image.project_id), filename: image.filename, mime: image.mime });
      }
      // Only disclose a missing image for a project the caller can read.
      if (!collabRow || !payload.assetId) return NOT_FOUND;
      if (payload.followAdoptedImage === true) {
        const asset = (await repo.listAssets(projectId, user.id) || []).find(item => item.id === payload.assetId);
        if (asset?.image_url) {
          const link = assetImageLink(asset.image_url, signer,projectId);
          const adopted = (await repo.listAssetImages(projectId, user.id) || []).find(row =>
            row.asset_id === asset.id && (row.object_path === asset.image_url || row.object_path === link.objectKey));
          return withPreview({ id: adopted?.id || 'legacy', projectId, assetId: asset.id, ...link,
            filename: adopted?.filename, mime: adopted?.mime });
        }
      }
      return {status:404,body:{code:'ASSET_IMAGE_UNAVAILABLE',error:'这张参考图已移除或不再可用，请重新选择图片'}};
    }
    const assets = await repo.listAssets(projectId, user.id);
    const asset = assets?.find(item => item.id === payload.assetId);
    if (!asset?.image_url) return collabRow && payload.assetId
      ? {status:404,body:{code:'ASSET_IMAGE_UNAVAILABLE',error:'这张参考图已移除或不再可用，请重新选择图片'}}
      : NOT_FOUND;
    return withPreview({ id: 'legacy', projectId, assetId: asset.id, ...assetImageLink(asset.image_url, signer,projectId) });
  }
  if (action === 'asset-create') { const r = guard(await repo.createAsset(projectId, payload, user.id)); return r ? ok(r) : DENY; }
  if (action === 'asset-reference-image-preference') {
    if (!ART_ROLES.includes(await roleOf(projectId,user,repo,collabRow))) return DENY;
    const preference = parseAssetReferencePreference(payload);
    if (!preference) return {status:400,body:{error:'请选择有效的资产和参考图状态'}};
    const saved = guard(await repo.setAssetReferenceImagePreference(projectId,preference,user.id));
    return saved ? ok(saved) : DENY;
  }
  if (action === 'asset-update') {
    if (!projectId || !payload.assetId) return { status: 400, body: { error: '缺少项目或资产编号' } };
    const myRole = await roleOf(projectId, user, repo);
    if (!['producer', 'artist', 'artist_collaborator'].includes(myRole)) return DENY;
    const updates = payload.updates || payload;
    if(Object.hasOwn(updates,'adoptedImageId')){
      if(typeof updates.adoptedImageId!=='string'||!(/^[0-9a-f-]{36}$/i).test(updates.adoptedImageId))return {status:400,body:{error:'请选择本卡片的有效图片'}};
      const saved=guard(await repo.selectAssetImage(projectId,payload.assetId,updates.adoptedImageId,user.id));return saved?ok(saved):NOT_FOUND;
    }
    const fields = {};
    for (const key of ['name', 'description']) {
      if (key in updates) {
        if (typeof updates[key] !== 'string') return { status: 400, body: { error: '资产名称和提示词必须是文本' } };
        fields[key] = updates[key];
      }
    }
    const r = guard(await repo.updateAsset(payload.assetId, fields, user.id, projectId));
    return r ? ok(r) : NOT_FOUND;
  }
  if (action === 'asset-image-record') {
    if (!ART_ROLES.includes(await roleOf(projectId,user,repo,collabRow))) return DENY;
    const key = payload.objectPath || payload.objectKey;
    if (!payload.assetId || !assetImageObject(key,projectId)) return {status:400,body:{error:'资产图片存储路径不合法'}};
    const r = guard(await repo.recordAssetImage(projectId, { ...payload, objectPath:key, username: user.display_name || user.username }, user.id));
    if (!r) return DENY;
    return ok({ ...r, ...assetImageLink(r.object_path,signer,projectId) });
  }
  if (action === 'asset-image-delete') { const r = guard(await repo.deleteAssetImage(projectId, payload, user.id)); return r ? ok({ ok: true }) : DENY; }
  if (action === 'asset-images-clear') { const r = guard(await repo.clearAssetImages(projectId, payload, user.id)); return r ? ok({ ok: true }) : DENY; }

  // ---- 任务 ----
  if (action === 'tasks-list') return ok(await repo.listTasks(projectId, user.id));
  if (action === 'task-assign') { const r = guard(await repo.assignTask(projectId, payload, user.id)); return r ? ok(r) : DENY; }
  if (action === 'task-update') {
    const taskId=payload.taskId || (payload.projectId && payload.id);
    const status=payload.updates?.status ?? payload.status;
    if (!taskId || typeof status !== 'string' || !status.trim()) return {status:400,body:{error:'请选择任务并指定状态'}};
    const r = guard(await repo.updateTaskStatus(projectId, taskId, status, user.id));
    return r ? ok(r) : DENY;
  }
  if (action === 'task-delete') { const r = guard(await repo.deleteTask(projectId, payload.taskId || payload.id, user.id)); return r ? ok({ ok: true }) : DENY; }

  // ---- 消息 ----
  const presentMessage = message => ({...message,image_url:assetImageLink(message.image_url,signer,projectId).url});
  if (action === 'messages-list') return ok((await repo.listMessages(projectId, user.id)).map(presentMessage));
  if (action === 'message-send') {
    const imageUrl = objectFromLink(payload.imageUrl,signer);
    if (payload.imageUrl && !assetImageObject(imageUrl,projectId)) return {status:400,body:{error:'群聊图片存储路径不合法'}};
    const r = guard(await repo.sendMessage(projectId,{...payload,imageUrl,username:user.display_name||user.username},user.id));
    return r ? ok(presentMessage(r)) : DENY;
  }

  return { status: 501, body: { error: '腾讯云版暂不支持该操作：' + action } };
}

module.exports = { handleAction };
