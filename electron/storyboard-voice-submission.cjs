async function resolveSubmissionVoiceSlots(input,{readView,resolveMedia}) {
  const {projectCurrentVoiceSlots,assertReadyVoiceSlots,portableVoiceSlots}=await import('../core/projectVoiceSlots.js');
  const {storyboardVoiceIdentity}=await import('../core/storyboardAudioReferences.js');
  const original=input.references||[];
  if(!original.some(ref=>ref.kind==='audio'&&(ref.voiceSlotKey||storyboardVoiceIdentity(ref))))return input;
  const view=await readView(input.projectId);
  if(!view)return input;
  const refs=projectCurrentVoiceSlots(original,input.projectId,view);
  for(const ref of refs){
    if(ref.kind==='audio'&&!ref.voiceSlotKey&&storyboardVoiceIdentity(ref))throw Error('历史音色归属待核对，请在「音色」确认后再生成');
  }
  assertReadyVoiceSlots(refs);
  const pinned=refs.filter(ref=>ref.voiceSlotKey).map(ref=>[ref.voiceSlotKey,ref.mediaId]);
  const references=await Promise.all(refs.map(async ref=>{
    if(!ref.voiceSlotKey||ref.filePath||view.local&&ref.url)return ref;
    const resolved=await resolveMedia({projectId:input.projectId,mediaId:ref.mediaId});
    if(resolved.id!==ref.mediaId||resolved.projectId!==input.projectId||!resolved.url)throw Error('角色音色不可读取，请刷新后再试');
    return {...ref,url:resolved.url};
  }));
  return {...input,references,storyboardSourceReferences:portableVoiceSlots(refs,input.projectId,view),storyboardVoiceSelection:pinned};
}

async function assertCurrentSubmissionVoices(input,readView) {
 const pinned=input.storyboardVoiceSelection;
 if(!Array.isArray(pinned)||!pinned.length)return;
 const view=await readView(input.projectId);
 const byKey=new Map((view?.slots||[]).map(slot=>[slot.key,slot]));
 if(pinned.some(([key,id])=>{
   const current=byKey.get(key);
   return !current?.candidates.some(row=>row.id===current.adoptedId&&(row.mediaId||row.id)===id);
 }))throw Object.assign(Error('角色音色已换采或删除，未提交生成，请刷新后重新提交'),{beforeSubmission:true,code:'VOICE_SLOT_CHANGED'});
}

module.exports={resolveSubmissionVoiceSlots,assertCurrentSubmissionVoices};
