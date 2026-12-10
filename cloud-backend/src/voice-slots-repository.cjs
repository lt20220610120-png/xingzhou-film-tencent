const {ART_ROLES,lockWritableMediaProject,validProjectObject} = require('./project-media-policy.cjs');
const {buildObjectKey} = require('./cos.cjs');
const {
  voiceIdentity,emptySlot,applyVoiceOperation,legacyVoiceProjection,keyValid,uuidValid,safeAudioMime,error,isReadableProject,operationHash,
} = require('./voice-slots.cjs');

const currentState = result => ({status:200,body:result});
const denied = () => {throw error(403,'你没有这个项目音色的操作权限');};
const validSource = source => typeof source==='string' && source.length<=220 && !/[\x00-\x1f\x7f]/.test(source);
const publicSlot = (slot,pid) => ({
  key:slot.key,revision:slot.revision,identity:slot.identity,decided:slot.decided,adoptedId:slot.adoptedId,state:slot.state,
  tombstones:slot.tombstones,candidates:slot.candidates.map(({objectKey,...row})=>({...row,projectId:pid,kind:'audio'})),
});

function voiceSlotsRepository(pool) {
  async function tx(work) {
    const client=await pool.connect();
    try {
      await client.query('begin');
      const reply=await work(client);
      await client.query('commit');
      return reply;
    } catch (cause) {
      await client.query('rollback');
      throw cause;
    } finally {
      client.release();
    }
  }
  async function readAccess(q,pid,uid) {
    const row=(await q.query("select p.owner_id,p.genre,p.deleted_at from collab_projects p where p.id=$1 and (p.owner_id=$2 or exists(select 1 from collab_members m where m.project_id=p.id and m.user_id=$2))",[pid,uid])).rows[0];
    if(!isReadableProject(row))denied();
  }
  const stored = async (q,pid) => (await q.query('select slot from collab_voice_slots where project_id=$1 order by slot_key',[pid])).rows.map(row=>row.slot);
  const legacy = async (q,pid) => (await q.query("select id,project_id,kind,object_path,filename,note from collab_media where project_id=$1 and kind='audio' and coalesce(note,'') not like '参考素材 %' order by id",[pid])).rows;
  const shared = async (q,pid) => (await q.query("select analysis_progress->'_sharedVoiceProfiles' as profiles from collab_projects where id=$1",[pid])).rows[0]?.profiles||{};
  async function slotFor(q,pid,key) {
    const row=(await q.query('select slot from collab_voice_slots where project_id=$1 and slot_key=$2 for update',[pid,key])).rows[0];
    return row?.slot||legacyVoiceProjection(pid,[],await legacy(q,pid),await shared(q,pid)).slots.find(slot=>slot.key===key)||emptySlot(key);
  }
  function writeSlot(q,pid,slot) {
    return q.query('insert into collab_voice_slots(project_id,slot_key,slot) values($1,$2,$3) on conflict(project_id,slot_key) do update set slot=excluded.slot',[pid,slot.key,slot]);
  }
  const grantFor = async (q,pid,key,id) => (await q.query('select * from collab_voice_upload_grants where project_id=$1 and slot_key=$2 and candidate_id=$3',[pid,key,id])).rows[0];
  return {
    async listVoiceSlots(pid,uid) {
      return tx(async q=>{
        await readAccess(q,pid,uid);
        const view=legacyVoiceProjection(pid,await stored(q,pid),await legacy(q,pid),await shared(q,pid));
        await readAccess(q,pid,uid);
        return {...view,slots:view.slots.map(slot=>publicSlot(slot,pid))};
      });
    },
    async mutateVoiceSlot(pid,uid,input) {
      const {key,operationId,operation,candidateId}=input;
      return tx(async q=>{
        if(!await lockWritableMediaProject(q,pid,uid,ART_ROLES)) denied();
        const current=await slotFor(q,pid,key);
        const hash=operationHash(input);
        const past=(await q.query('select user_id,request_hash from collab_voice_operations where project_id=$1 and slot_key=$2 and operation_id=$3',[pid,key,operationId])).rows[0];
        if(past){
          if(past.user_id!==uid||past.request_hash!==hash)throw error(409,'音色操作回执冲突，请刷新重试');
          return {slot:publicSlot(current,pid)};
        }
        let next;
        if(operation==='claim'){
          if(current.revision!==input.expectedRevision)throw error(409,'角色音色已有更新，请核对最新状态后再试');
          const media=await legacy(q,pid);
          const view=legacyVoiceProjection(pid,[],media,await shared(q,pid));
          const known=view.slots.flatMap(slot=>slot.candidates).concat(view.unclaimed).find(candidate=>candidate.id===candidateId);
          if(!known)throw error(404,'找不到同项目历史样音');
          const allSlots=await stored(q,pid);
          if(allSlots.some(slot=>slot.tombstones.includes(candidateId) || slot.key!==key&&slot.candidates.some(candidate=>candidate.id===candidateId))) {
            throw error(409,'历史样音已归类或删除，请刷新');
          }
          if(known.legacyReferenceId && !known.legacyReferenceId.startsWith('voice:'+key+':'))throw error(409,'历史样音归属与角色不一致');
          next=applyVoiceOperation(current,{operation:'candidate',candidate:{...known,historical:false},identity:input.identity});
        }else{
          next=applyVoiceOperation(current,input);
        }
        await writeSlot(q,pid,next);
        await q.query('insert into collab_voice_operations(project_id,slot_key,operation_id,user_id,request_hash) values($1,$2,$3,$4,$5)',[pid,key,operationId,uid,hash]);
        // A remote generation already started may still read the original COS
        // object. Preserve its bytes until all consumers can be verified.
        return {slot:publicSlot(next,pid),...(operation==='delete'?{cleanupWarning:'项目记录已删除，文件清理待核对'}:{})};
      });
    },
    async issueVoiceUpload(pid,uid,{key,candidateId,filename,mime},signer) {
      return tx(async q=>{
        if(!await lockWritableMediaProject(q,pid,uid,ART_ROLES)) denied();
        const current=await slotFor(q,pid,key);
        if(current.candidates.some(candidate=>candidate.id===candidateId)||current.tombstones.includes(candidateId))throw error(409,'该样音已有处理回执，请刷新');
        const prior=await grantFor(q,pid,key,candidateId);
        if(prior)throw error(409,'这条样音已有上传回执或结果待核对，请刷新后重试');
        const objectKey=buildObjectKey({projectId:pid,kind:'audio',filename});
        const signed=signer.signUpload({objectKey,contentType:mime});
        await q.query('insert into collab_voice_upload_grants(project_id,slot_key,candidate_id,user_id,object_key,filename,mime,expires_at) values($1,$2,$3,$4,$5,$6,$7,$8)',[pid,key,candidateId,uid,objectKey,filename,mime,signed.expiresAt]);
        return signed;
      });
    },
    async findVoiceUpload(pid,uid,{key,candidateId,objectKey}) {
      await readAccess(pool,pid,uid);
      const grant=await grantFor(pool,pid,key,candidateId);
      if(!grant)throw error(404,'未找到样音上传回执'); if(grant.user_id!==uid||objectKey&&grant.object_key!==objectKey)denied();
      return grant;
    },
    async registerVoiceUpload(pid,uid,input) {
      const {key,candidateId,sourceId,objectKey,identity,legacyAdopted}=input;
      return tx(async q=>{
        if(!await lockWritableMediaProject(q,pid,uid,ART_ROLES)) denied();
        const grant=await grantFor(q,pid,key,candidateId);
        if(!grant)throw error(404,'未找到样音上传回执'); if(grant.user_id!==uid||objectKey&&grant.object_key!==objectKey)denied();
        const before=await slotFor(q,pid,key);
        const candidate={id:candidateId,mediaId:candidateId,sourceId,filename:grant.filename,mime:grant.mime,objectKey};
        const slot=applyVoiceOperation(before,{operation:'candidate',candidate,identity,legacyAdopted});
        if(slot!==before)await writeSlot(q,pid,slot);
        return {slot:publicSlot(slot,pid)};
      });
    },
    async resolveVoiceAudio(pid,uid,mediaId) {
      return tx(async q=>{
        await readAccess(q,pid,uid);
        const slots=await stored(q,pid);
        if(slots.some(slot=>slot.tombstones.includes(mediaId)))return null;
        const candidates=slots.flatMap(slot=>slot.candidates);
        const current=candidates.find(candidate=>candidate.id===mediaId);
        if(current?.objectKey)return current;
        const rows=await legacy(q,pid);
        const projection=legacyVoiceProjection(pid,slots,rows,await shared(q,pid));
        const item=projection.slots.flatMap(slot=>slot.candidates).concat(projection.unclaimed).find(candidate=>candidate.id===mediaId);
        const row=item&&rows.find(row=>row.id===mediaId);
        await readAccess(q,pid,uid);
        return row?{...item,objectKey:row.object_path}:null;
      });
    },
  };
}

async function handleVoiceAction(action,p,user,repo,signer,{readOnly=false,fetchFn=globalThis.fetch}={}) {
  const pid=p.projectId;
  if(!uuidValid(pid))throw error(400,'项目编号无效');
  if(action==='voice-slots-list')return currentState(await repo.listVoiceSlots(pid,user.id));
  if(action==='voice-slot-audio'){
    if(!uuidValid(p.mediaId))throw error(400,'样音编号无效');
    const sample=await repo.resolveVoiceAudio(pid,user.id,p.mediaId);
    if(!sample||!validProjectObject(sample.objectKey,pid,['audio']))throw error(404,'样音不存在或已移除');
    if(!signer)throw error(503,'样音存储暂不可用');
    return currentState({id:p.mediaId,projectId:pid,mime:sample.mime,filename:sample.filename,url:signer.signDownload({objectKey:sample.objectKey,ttlSeconds:300}).url});
  }
  if(readOnly)denied();
  if(!keyValid(p.key))throw error(400,'角色音色位置无效');
  if(action==='voice-slot-update'){
    if(!['identity','adopt','delete','claim'].includes(p.operation)||!uuidValid(p.operationId)
      ||!Number.isSafeInteger(p.expectedRevision)||p.expectedRevision<0||p.operation!=='identity'&&!uuidValid(p.candidateId))throw error(400,'音色修改参数无效');
    const {key,operation,operationId,candidateId,expectedRevision,identity}=p;
    return currentState(await repo.mutateVoiceSlot(pid,user.id,{key,operation,operationId,candidateId,expectedRevision,identity}));
  }
  if(!uuidValid(p.candidateId)||!signer)throw error(400,'样音上传参数无效');
  if(action==='voice-slot-upload-url'){
    const {key,candidateId}=p;
    const filename=typeof p.filename==='string'&&p.filename.length<=190&&!/[\x00-\x1f/\\]/.test(p.filename)?p.filename:'';
    const mime=safeAudioMime(filename);
    if(!mime || mime!==p.mime)throw error(400,'样音容器类型无效');
    return currentState(await repo.issueVoiceUpload(pid,user.id,{key,candidateId,filename,mime},signer));
  }
  if(action!=='voice-slot-register'||p.objectKey&&!validProjectObject(p.objectKey,pid,['audio'])||!validSource(p.sourceId))throw error(400,'样音登记参数无效');
  const {key,candidateId,sourceId,objectKey,identity,legacyAdopted}=p;
  const grant=await repo.findVoiceUpload(pid,user.id,{key,candidateId,objectKey});
  const read=signer.signDownload({objectKey:grant.object_key,ttlSeconds:90}).url;
  await require('./voice-object-verification.cjs').readVoiceObject(read,grant.mime,fetchFn);
  return currentState(await repo.registerVoiceUpload(pid,user.id,{key,candidateId,sourceId,objectKey:grant.object_key,identity,legacyAdopted}));
}
async function seedFirstShareVoiceSlots(client,pid,profiles,media,verifyObject) {
  const byMedia=new Map(media.map(row=>[row.id,row]));
  const inspected=new Set();
  const entries=Object.entries(profiles||{});
  if(entries.length>5000)throw error(400,'共享音色数量超出上限');
  for(const [key,profile] of entries){
    if(!keyValid(key)||!profile||typeof profile!=='object')throw error(400,'共享角色音色资料无效');
    const [characterName,stage]=key.split('::');
    const initial=profile.manual||profile.association||{name:characterName,characterName,ageStage:stage};
    let slot={...emptySlot(key),identity:voiceIdentity({...initial,manual:Boolean(profile.manual)}),revision:1,
      tombstones:[...new Set((Array.isArray(profile.deletedCandidates)?profile.deletedCandidates:[]).filter(validSource))]};
    const candidates=Array.isArray(profile.candidates)?profile.candidates:[];
    if(candidates.length>500)throw error(400,'角色候选音色数量超出上限');
    const samples=new Map([...candidates,profile.confirmed].filter(Boolean).map(audio=>[audio.id,audio]));
    for(const sample of samples.values()){
      const row=byMedia.get(sample.mediaId);
      if(!row||row.kind!=='audio'||row.note!=='分镜音频 [voice:'+key+':'+sample.id+']'
        ||!validProjectObject(row.objectKey,pid,['audio'])||!safeAudioMime(row.filename)){
        throw error(409,'有角色样音尚未收到共享回执，本机项目已保留');
      }
      if(!inspected.has(row.objectKey)){
        if(!verifyObject)throw error(503,'样音存储暂不可用，本机项目已保留');
        await verifyObject(row.objectKey,safeAudioMime(row.filename));
        inspected.add(row.objectKey);
      }
      slot=applyVoiceOperation(slot,{operation:'candidate',identity:slot.identity,candidate:{
        id:row.id,mediaId:row.id,objectKey:row.objectKey,filename:row.filename,mime:safeAudioMime(row.filename),
        sourceId:(sample.sourceResultId?'result:'+sample.sourceResultId:'candidate:'+sample.id),legacyReferenceId:'voice:'+key+':'+sample.id,
      }});
      if(profile.confirmed?.id===sample.id){
        slot=applyVoiceOperation(slot,{operation:'adopt',candidateId:row.id,expectedRevision:slot.revision});
      }
    }
    await client.query('insert into collab_voice_slots(project_id,slot_key,slot) values($1,$2,$3) on conflict(project_id,slot_key) do nothing',[pid,key,slot]);
  }
}
module.exports={voiceSlotsRepository,handleVoiceAction,seedFirstShareVoiceSlots};
