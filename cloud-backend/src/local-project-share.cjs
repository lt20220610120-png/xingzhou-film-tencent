const {COLLAB_MEMBER,COMPAT_MEMBER}=require('../shared/collab-access.cjs');
const { createHash, randomUUID } = require('node:crypto');
const { collabGenre, editableCollab } = require('./collab-episodes.cjs');
const { resolveShareDirectorSource } = require('./director-source.cjs');
const { validateImageComposition } = require('./image-composition.cjs');
const { sourceProtection } = require('./cloud-recycle.cjs');
const { isPendingLocalShare } = require('./project-media-policy.cjs');
const { assertDurationSnapshotWrite, assertBindingDurationWrite } = require('./storyboard-duration-compatibility.cjs');
const { preserveStoryboardVoiceSlots } = require('./storyboard-voice-compatibility.cjs');

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const ROLES = new Set(['producer', 'artist', 'collaborator', 'artist_collaborator']);
const CATEGORIES = new Set(['character', 'scene', 'prop']);
const MEDIA_KINDS = new Set(['image', 'asset-image', 'video', 'audio', 'file', 'doc']);
const PENDING = /\[LOCAL_SHARE_PENDING:([a-f0-9-]+):([a-f0-9-]+):([a-z_]+)\]/;
const RECEIPT = /\[LOCAL_SHARE_RECEIPT:([a-f0-9-]+):([a-f0-9-]+):([a-z_]+)\]/g;

function fail(status, message, code) {
  throw Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function id(value, label) {
  if (typeof value !== 'string' || !UUID.test(value)) fail(400, label + '编号无效');
  return value.toLowerCase();
}

function text(value, max, label, fallback = '') {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || value.length > max || value.includes('\0')) fail(400, label + '格式无效');
  return value;
}

function episodeNumber(value, min = 0) {
  if (value === undefined) return min;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > 10000) fail(400, '分集编号无效');
  return number;
}

function mediaKey(value, projectId) {
  const prefix = 'projects/' + projectId + '/';
  if (typeof value !== 'string' || !value.startsWith(prefix)
    || !/^(?:image|audio|video|doc|file)\/[a-z0-9_-]+\.[a-z0-9]+$/i.test(value.slice(prefix.length))) {
    fail(400, '素材存储路径不属于当前项目');
  }
  return value;
}

const privateFields = /^(?:__proto__|constructor|prototype|api[_-]?key|access[_-]?key|secret(?:id|key)?|(?:access|refresh)?token|authorization|credentials?|password|endpoint|headers|cookie|filePath|localPath|directory|privateKey|_license.*)$/i;

function portable(value, projectId, depth = 0) {
  if (depth > 64) fail(400, '项目数据层级过深');
  if (Array.isArray(value)) return value.map(item => portable(item, projectId, depth + 1));
  if (!object(value)) return value;

  const result = {};
  const objectKey = value.objectKey || value.objectPath || value.object_path;
  if (objectKey) result.objectKey = mediaKey(objectKey, projectId);
  for (const [key, child] of Object.entries(value)) {
    if (privateFields.test(key) || ['objectKey', 'objectPath', 'object_path'].includes(key)) continue;
    if (typeof child === 'string' && /url$/i.test(key)) {
      if (result.objectKey) continue;
      try {
        const url = new URL(child);
        if (url.protocol === 'https:' && !url.username && !url.password) {
          url.search = '';
          url.hash = '';
          result[key] = url.href;
        }
      } catch { /* A local URL is represented by its uploaded object key. */ }
      continue;
    }
    result[key] = portable(child, projectId, depth + 1);
  }
  return result;
}

function unique(list, key) {
  if (new Set(list.map(item => item[key])).size !== list.length) fail(400, '素材或资产编号重复');
}

function validateSnapshot(payload, projectId) {
  const source = payload.project;
  if (!object(source) || !Array.isArray(source.episodes) || source.episodes.length > 10000
    || source.episodes.some(episode => !object(episode))) fail(400, '项目分集格式无效');
  if (!Array.isArray(payload.assets) || payload.assets.length > 20000
    || !Array.isArray(payload.media) || payload.media.length > 50000) fail(400, '项目素材清单无效');

  const imageComposition = source.image_composition || 'portrait-four';
  validateImageComposition(imageComposition);
  const name = text(source.name, 300, '项目名称').trim();
  if (!name) fail(400, '请输入项目名称');
  const project = {
    name,
    style: text(source.style, 300, '项目风格'),
    genre: text(source.genre, 2000, '项目类型'),
    script: text(source.script, 8000000, '项目剧本'),
    analysis_output: text(source.analysis_output, 8000000, '项目分析'),
    episodes: portable(source.episodes, projectId),
    image_composition: imageComposition,
    director_project_id: text(source.director_project_id, 500, '导演项目'),
  };
  if (source.analysis_progress !== undefined) {
    if (!object(source.analysis_progress)) fail(400, '项目分析进度格式无效');
    project.analysis_progress = portable(source.analysis_progress, projectId);
  }
  if (source.id !== undefined && id(source.id, '项目') !== projectId) fail(400, '项目编号不一致');

  const assets = payload.assets.map(asset => {
    if (!object(asset) || !CATEGORIES.has(asset.category)) fail(400, '资产类别无效');
    if (asset.project_id !== undefined && asset.project_id !== projectId) fail(400, '资产不属于当前项目');
    const name = text(asset.name, 300, '资产名称').trim();
    if (!name) fail(400, '资产名称不能为空');
    const episodes = asset.episodes ?? [];
    if (!Array.isArray(episodes) || episodes.length > 10000) fail(400, '资产分集无效');
    return {
      id: id(asset.id, '资产'),
      category: asset.category,
      name,
      description: text(asset.description, 200000, '资产说明'),
      firstEpisode: episodeNumber(asset.first_episode ?? asset.firstEpisode, 1),
      episodes: [...new Set(episodes.map(number => episodeNumber(number, 1)))],
      adoptedImageId: asset.adoptedImageId ? id(asset.adoptedImageId, '采用图片') : null,
      imageKey: asset.image_url ? mediaKey(asset.image_url, projectId) : '',
      ...(typeof asset.noReferenceImage === 'boolean' ? {noReferenceImage:asset.noReferenceImage} : {}),
    };
  });
  unique(assets, 'id');
  unique(assets, 'name');

  const media = payload.media.map(row => {
    if (!object(row) || !MEDIA_KINDS.has(row.kind)) fail(400, '素材类型无效');
    if ((row.projectId ?? row.project_id ?? projectId) !== projectId) fail(400, '素材不属于当前项目');
    const assetId = (row.assetId ?? row.asset_id) || null;
    if (row.kind === 'asset-image' && !assetId) fail(400, '资产图片缺少对应资产');
    return {
      id: id(row.id, '素材'),
      assetId: assetId ? id(assetId, '资产') : null,
      episode: episodeNumber(row.episode),
      scene: text(row.scene, 80, '场次'),
      kind: row.kind,
      filename: text(row.filename, 260, '素材文件名').split(/[\\/]/).at(-1),
      mime: text(row.mime, 150, '素材格式'),
      note: text(row.note, 4000, '素材备注'),
      objectKey: mediaKey(row.objectKey ?? row.object_path, projectId),
    };
  });
  unique(media, 'id');
  const deletedMediaIds=payload.deletedMediaIds || [];
  if(!Array.isArray(deletedMediaIds)||deletedMediaIds.length>50000)fail(400,'删除素材清单无效');
  const deleted=[...new Set(deletedMediaIds.map(value=>id(value,'素材')))];
  if(media.some(row=>deleted.includes(row.id)))fail(400,'素材不能同时保存和删除');
  return { project, assets, media, deletedMediaIds:deleted };
}

function stable(value) {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stable);
  if (!object(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}

function snapshotRevision(project, assets, media, members) {
  const order = list => [...list].sort((a, b) => String(a.id || a.user_id).localeCompare(String(b.id || b.user_id)));
  const compatibleAssets = assets.map(({no_reference_image, ...row}) =>
    no_reference_image === true ? {...row, no_reference_image} : row);
  return createHash('sha256').update(JSON.stringify(stable([project, order(compatibleAssets), order(media), order(members)]))).digest('hex');
}

function invitation(value) {
  const username = text(value?.username, 32, '协作者账号').trim().toLowerCase();
  if (!/^[a-z0-9_]{3,32}$/.test(username) || (value?.role!==undefined&&!ROLES.has(value.role))) fail(400, '请选择协作者及其项目权限');
  return { username, role: COLLAB_MEMBER };
}

function readRevision(value, optional = false) {
  if (optional && (value === undefined || value === null)) return null;
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail(400, '缺少有效的云端项目版本');
  return value;
}

function checkOwner(project, user) {
  checkReceiptOwner(project,user);
  if (!editableCollab(project, {allowPendingShare:true})) fail(404, '项目不存在或无权访问');
  if (sourceProtection(project) !== 'active') fail(410, '项目已删除，请先恢复');
}

function checkReceiptOwner(project,user) {
  if (!project || project.owner_id !== user.id || String(project.genre||'').includes('[DIRECTOR_PROJECT]')) {
    fail(404,'项目不存在或无权访问');
  }
}

function pendingShare(project) {
  if (!isPendingLocalShare(project)) return null;
  const match = project.genre.match(PENDING);
  if (!match || !UUID.test(match[1]) || !UUID.test(match[2]) || !ROLES.has(match[3]) || !project.genre.includes('[COLLAB_PROJECT]')) {
    fail(409, '首次共享准备状态无效，请重新打开项目后重试');
  }
  return match;
}

function checkSoleOwner(members, user) {
  if (members.some(member => member.user_id !== user.id)) fail(409, '项目已有协作者，请使用云端项目', 'LOCAL_PROJECT_SHARED');
}

function checkRevision(current, expected) {
  if (current !== expected) fail(409, '云端项目已发生变更，请核对后再邀请协作者');
}

async function snapshot(client, project, lock) {
  const rows = async table => (await client.query(
    'select * from ' + table + ' where project_id=$1 order by id' + (lock ? ' for update' : ''), [project.id],
  )).rows;
  const assets = await rows('collab_assets');
  const media = await rows('collab_media');
  const members = await rows('collab_members');
  return { assets, media, members, revision: snapshotRevision(project, assets, media, members) };
}

async function findInvitee(client, invited, user, lock = true) {
  const { rows } = await client.query(
    'select id,username,display_name,roles,is_admin,is_producer,banned from app_users where username=$1'+(lock?' for share':''), [invited.username],
  );
  const target = rows[0];
  if (!target || target.banned || (Array.isArray(target.roles) && !target.roles.length && !target.is_admin && !target.is_producer)) {
    fail(404, '协作者账号不存在或没有影视项目权限');
  }
  if (target.id === user.id) fail(400, '请选择其他账号作为协作者');
  return target;
}

function sameRequest(match, requestId, target, invited) {
  return match && match[1] === requestId && match[2] === target.id && ROLES.has(match[3]);
}

const receiptFields='id,name,owner_id,owner_name,genre,director_project_id,created_at,updated_at,case when jsonb_typeof(episodes)=\'array\' then jsonb_array_length(episodes) else 0 end as "episodeCount"';
function receiptProject({id,name,owner_id,owner_name,director_project_id,created_at,updated_at,episodeCount,episodes}) {
  return {id,name,owner_id,owner_name,director_project_id,created_at,updated_at,episodeCount:episodeCount??episodes?.length??0};
}

async function completedShare(client, project, requestId, invited) {
  const marker = [...String(project.genre || '').matchAll(RECEIPT)].find(match=>match[1]===requestId);
  if (!marker) return null;
  const [, , userId, role]=marker;
  if (!ROLES.has(role)) fail(409, '邀请请求与已完成的记录不一致');
  const current = (await client.query('select * from collab_members where project_id=$1 and user_id=$2',[project.id,userId])).rows.find(row=>row.user_id===userId);
  // Account deletion and later membership edits do not undo a committed snapshot.
  const member = current || {id:userId,project_id:project.id,user_id:userId,role,removed:true};
  return { project:receiptProject(project), member:{...member,role:COMPAT_MEMBER} };
}

function insertMember(client, projectId, target, role) {
  return client.query(
    'insert into collab_members(project_id,user_id,username,display_name,role) values($1,$2,$3,$4,$5) on conflict(project_id,user_id) do nothing returning *',
    [projectId, target.id, target.username, target.display_name || target.username, role],
  );
}

async function saveSnapshot(client, projectId, current, next, user) {
  const removed=current.media.filter(row=>next.deletedMediaIds.includes(row.id));
  if(removed.length!==next.deletedMediaIds.length)fail(409,'待删除的素材记录已变化');
  const removedKeys=new Set(removed.map(row=>row.object_path));
  const finalAssets=new Map([...current.assets,...next.assets].map(row=>[row.id,row]));
  for(const asset of finalAssets.values())if(next.deletedMediaIds.includes(asset.adoptedImageId))fail(400,'待删除素材仍被资产采用');
  for(const asset of finalAssets.values())if(removedKeys.has(asset.imageKey||asset.image_url)&&!asset.adoptedImageId)fail(400,'待删除素材仍被资产采用');
  const assets = new Map([...current.assets, ...next.assets].map(row => [row.id, row]));
  const media = new Map(current.media.map(row => [row.id, { assetId: row.asset_id, kind: row.kind, objectKey: row.object_path }]));
  for (const item of next.media) {
    if (item.assetId && !assets.has(item.assetId)) fail(400, '素材对应的资产不属于当前项目');
    media.set(item.id, item);
  }
  for (const asset of next.assets) {
    const adopted = asset.adoptedImageId ? media.get(asset.adoptedImageId) : null;
    if (asset.adoptedImageId && (!adopted || adopted.assetId !== asset.id || adopted.kind !== 'asset-image')) {
      fail(400, '采用图片与资产不匹配');
    }
    const { rows } = await client.query(`insert into collab_assets(id,project_id,category,name,description,first_episode,episodes,image_url,no_reference_image)
      values($1,$2,$3,$4,$5,$6,$7,$8,case when $8<>'' then false else coalesce($9,false) end)
      on conflict(id) do update set category=excluded.category,name=excluded.name,description=excluded.description,
        first_episode=excluded.first_episode,episodes=excluded.episodes,image_url=excluded.image_url,
        no_reference_image=case when excluded.image_url<>'' then false else coalesce($9,collab_assets.no_reference_image) end,updated_at=now()
      where collab_assets.project_id=excluded.project_id returning id`,
    [asset.id, projectId, asset.category, asset.name, asset.description, asset.firstEpisode, asset.episodes, adopted?.objectKey || asset.imageKey, asset.noReferenceImage ?? null]);
    if (!rows.length) fail(409, '资产编号与现有项目冲突');
  }
  for (const item of next.media) {
    const { rows } = await client.query(`insert into collab_media(id,project_id,asset_id,episode,scene,kind,object_path,filename,mime,note,user_id,username)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      on conflict(id) do update set asset_id=excluded.asset_id,episode=excluded.episode,scene=excluded.scene,
        kind=excluded.kind,object_path=excluded.object_path,filename=excluded.filename,mime=excluded.mime,note=excluded.note,url=''
      where collab_media.project_id=excluded.project_id returning id`,
    [item.id, projectId, item.assetId, item.episode, item.scene, item.kind, item.objectKey, item.filename, item.mime, item.note, user.id, user.display_name || user.username]);
    if (!rows.length) fail(409, '素材编号与现有项目冲突');
  }
  if(next.deletedMediaIds.length)await client.query('delete from collab_media where project_id=$1 and id=any($2::uuid[])',[projectId,next.deletedMediaIds]);
}

function createLocalShareRepository(pool) {
  async function transaction(readOnly, work) {
    const client = await pool.connect();
    try {
      await client.query(readOnly ? 'begin isolation level repeatable read read only' : 'begin');
      await client.query("set local lock_timeout='3s'");
      await client.query("set local statement_timeout='10s'");
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback');
      if (error.code === '23505') fail(409, '资产名称或编号与云端项目冲突');
      if (['40001', '40P01', '55P03'].includes(error.code)) fail(409, '云端项目正在保存，请稍后重试邀请');
      throw error;
    } finally {
      client.release();
    }
  }

  const projectRow = async (client, projectId, lock) => (await client.query(
    'select * from collab_projects where id=$1' + (lock ? ' for update' : ''), [projectId],
  )).rows[0];

  return {
    async localProjectShareReceipt(payload, user) {
      const projectId=id(payload.projectId,'项目'),requestId=id(payload.requestId,'邀请请求'),invited=invitation(payload.invitation);
      return transaction(true,async client=>{
        const project=(await client.query(`select ${receiptFields} from collab_projects where id=$1`,[projectId])).rows[0];
        checkReceiptOwner(project,user);
        return {completed:await completedShare(client,project,requestId,invited)};
      });
    },
    async recoverLocalProjectShare(payload,user) {
      const projectId=id(payload.projectId,'项目'),requestId=id(payload.requestId,'邀请请求');
      const expected=readRevision(payload.revision),invited=invitation(payload.invitation);
      return transaction(false,async client=>{
        let project=await projectRow(client,projectId,true);
        if (!project) return {released:true,revision:null};
        checkReceiptOwner(project,user);
        const completed=await completedShare(client,project,requestId,invited);
        if (completed) return {completed};
        const pending=pendingShare(project);
        if (pending) {
          if (pending[1]===requestId) {
            const marker='[LOCAL_SHARE_PENDING:'+randomUUID()+':'+pending[2]+':'+pending[3]+']';
            await client.query('update collab_projects set genre=$2,updated_at=now() where id=$1 returning *',
              [projectId,String(project.genre).replace(PENDING,marker)]);
          }
          return {released:true,revision:null};
        }
        let current=await snapshot(client,project,true);
        if (current.revision===expected) {
          project=(await client.query(`update collab_projects set updated_at=
            greatest(clock_timestamp(),coalesce(updated_at,'-infinity')+interval '1 millisecond')
            where id=$1 returning *`,[projectId])).rows[0];
          current=await snapshot(client,project,true);
        }
        return {released:true,revision:current.revision};
      });
    },
    async localProjectState(payload, user) {
      const projectId = id(payload.projectId, '项目');
      return transaction(true, async client => {
        const project = await projectRow(client, projectId, false);
        checkOwner(project, user);
        if (isPendingLocalShare(project)) fail(404, '项目仍在等待首次同步');
        const current = await snapshot(client, project, false);
        checkSoleOwner(current.members, user);
        return { revision: current.revision, updatedAt: project.updated_at, ...(payload.includeProject === true ? { project } : {}) };
      });
    },

    async prepareLocalProjectShare(payload, user) {
      const projectId = id(payload.projectId, '项目');
      const requestId = id(payload.requestId, '邀请请求');
      const expected = readRevision(payload.revision, true);
      const invited = invitation(payload.invitation);
      return transaction(false, async client => {
        let project = await projectRow(client, projectId, true);
        if (!project && expected !== null) fail(404, '原云端项目不存在，请核对后再邀请');
        if (project) {
          checkReceiptOwner(project,user);
          const completed=await completedShare(client,project,requestId,invited);
          if (completed) return {revision:expected,completed};
        }
        const target = await findInvitee(client, invited, user);
        if (!project) {
          const genre = '[COLLAB_PROJECT]\n[LOCAL_SHARE_PENDING:' + requestId + ':' + target.id + ':' + invited.role + ']';
          const created = await client.query(
            'insert into collab_projects(id,name,owner_id,owner_name,genre) values($1,$2,$3,$4,$5) on conflict(id) do nothing returning *',
            [projectId, '等待同步的本地项目', user.id, user.display_name || user.username, genre],
          );
          project = created.rows[0] || await projectRow(client, projectId, true);
          if (created.rows.length) await insertMember(client, projectId, user, 'producer');
        }
        checkOwner(project, user);
        const completed = await completedShare(client, project, requestId, invited);
        if (completed) return { revision:expected, completed };
        let current = await snapshot(client, project, true);
        checkSoleOwner(current.members, user);
        const pending = pendingShare(project);
        if (pending && expected === null && !sameRequest(pending, requestId, target, invited)) {
          const marker = '[LOCAL_SHARE_PENDING:' + requestId + ':' + target.id + ':' + invited.role + ']';
          project = (await client.query('update collab_projects set genre=$2,updated_at=now() where id=$1 returning *',
            [projectId, String(project.genre).replace(PENDING, marker)])).rows[0];
          current = await snapshot(client, project, true);
        } else if (!pending || expected !== null) {
          checkRevision(current.revision, expected);
        }
        return { revision: current.revision, ...(pending ? {pending:true} : {}) };
      });
    },

    async signLocalProjectShareUpload(payload, user, sign) {
      const projectId = id(payload.projectId, '项目');
      const requestId = id(payload.localShareRequestId, '邀请请求');
      return transaction(false, async client => {
        const project = (await client.query(
          'select id,owner_id,genre,deleted_at,purge_after from collab_projects where id=$1 for share', [projectId],
        )).rows[0];
        checkOwner(project, user);
        if (pendingShare(project)?.[1] !== requestId) fail(409, '首次共享准备状态已变化，请重新邀请');
        const members = (await client.query('select * from collab_members where project_id=$1 order by id', [projectId])).rows;
        checkSoleOwner(members, user);
        // Only authorize a PUT. The final invite transaction attaches the material and publishes the project.
        return sign(projectId);
      });
    },

    async shareLocalProject(payload, user,{verifyVoiceObject}={}) {
      const projectId = id(payload.projectId, '项目');
      const requestId = id(payload.requestId, '邀请请求');
      const expected = readRevision(payload.revision);
      const invited = invitation(payload.invitation);
      return transaction(false, async client => {
        const project = await projectRow(client, projectId, true);
        checkReceiptOwner(project,user);
        const completed = await completedShare(client,project,requestId,invited);
        if (completed) return completed;
        checkOwner(project,user);
        const current = await snapshot(client, project, true);
        checkSoleOwner(current.members, user);
        checkRevision(current.revision, expected);
        const target = await findInvitee(client, invited, user);
        const pending = pendingShare(project);
        if (pending && !sameRequest(pending, requestId, target, invited)) fail(409, '已有其他邀请准备，请重新核对协作者');

        const next = validateSnapshot(payload, projectId);
        assertDurationSnapshotWrite(project.episodes,next.project.episodes,payload);
        next.project.episodes = preserveStoryboardVoiceSlots(project.episodes,next.project.episodes,payload);
        const binding=project.analysis_progress?._sharedPromptBinding;
        assertBindingDurationWrite(binding,(next.project.analysis_progress??project.analysis_progress)?._sharedPromptBinding,payload);
        let directorId = project.director_project_id || '';
        let markers = String(project.genre || '').replace(PENDING, '');
        if (pending) {
          const source = await resolveShareDirectorSource(client, next.project.director_project_id, payload.directorCloudProjectId, user.id);
          directorId = source.id;
          if (source.local) markers += '\n[COLLAB_LOCAL_SOURCE]';
          else if (directorId) markers += '\n[COLLAB_SOURCE:' + (source.marker || directorId) + ']';
        }
        const genre = collabGenre(next.project.genre, markers)
          + '\n[LOCAL_SHARE_RECEIPT:' + requestId + ':' + target.id + ':' + invited.role + ']';

        await saveSnapshot(client, projectId, current, next, user);
        if(pending && payload.storyboardVoiceProtocol===1 && next.project.analysis_progress?._sharedVoiceProfiles){
          await require('./voice-slots-repository.cjs').seedFirstShareVoiceSlots(client,projectId,next.project.analysis_progress._sharedVoiceProfiles,next.media,verifyVoiceObject);
          delete next.project.analysis_progress._sharedVoiceProfiles;
        }
        const { rows } = await client.query(
          `update collab_projects set name=$2,style=$3,genre=$4,script=$5,episodes=$6,analysis_output=$7,
            analysis_progress=$8,image_composition=$9,director_project_id=$10,updated_at=now() where id=$1 returning ${receiptFields}`,
          [projectId, next.project.name, next.project.style, genre, next.project.script, JSON.stringify(next.project.episodes),
            next.project.analysis_output, JSON.stringify(next.project.analysis_progress ?? project.analysis_progress ?? {}),
            next.project.image_composition, directorId],
        );
        const member = (await insertMember(client, projectId, target, invited.role)).rows[0];
        if (!member) fail(409, '成员列表已变化，请刷新后重新邀请');
        return { project: receiptProject(rows[0]), member };
      });
    },
  };
}

module.exports = { createLocalShareRepository, validateSnapshot, snapshotRevision, PENDING };
