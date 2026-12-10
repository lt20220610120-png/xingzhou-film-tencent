import {isStoryboardVideoMedia} from './storyboardWorkspaces.js';
import {characterVoiceFilename,sameStoryboardAudio,storyboardAudioFilename,storyboardVoiceIdentity} from './storyboardAudioReferences.js';
import {adoptedAssetImage} from './adoptedAssetImage.js';
import {voiceSlotDisplayName} from './projectVoiceSlots.js';
export const referenceName = name => String(name || '').replace(/\.(?:png|jpe?g|webp|mp4|mov|webm|mp3|wav|m4a|aac|ogg|flac)$/i,'').replace(/^[【\[]|[】\]]$/g, '');
const referenceNames = item => [...new Set([item.name,item.displayName,...(item.nameAliases||[])].map(referenceName).filter(Boolean))];
// Older art drafts persisted collab_media storage kinds. Providers accept only
// image/audio/video, so an adopted asset image must cross that boundary as image.
const normalizeReferenceList = references => (Array.isArray(references)?references:[]).map(ref =>
 ref&&ref.kind==='asset-image'&&(ref.assetId&&ref.imageId)?{...ref,kind:'image'}:ref
);
export const normalizeGenerationReferences = value => {
 if (Array.isArray(value)) return normalizeReferenceList(value);
 if (!value || typeof value !== 'object') return [];
 return Object.hasOwn(value, 'references') ? {...value, references: normalizeReferenceList(value.references)} : value;
};
export const isProjectGenerationReference=(ref,projectId)=>
 ['image','audio','video'].includes(ref.kind)&&
 (!ref.projectId||ref.projectId===projectId)&&(!ref.project_id||ref.project_id===projectId);
const referenceStorageKeys=ref=>[ref.objectKey,ref.object_path,ref.url,ref.filePath].filter(Boolean).map(value=>{
 try{return decodeURIComponent(/^https?:/.test(value)?new URL(value).pathname:String(value).split('?')[0]).replace(/^\//,'');}catch{return String(value).split('?')[0];}
});
export const canDeleteUploadedReference=(ref,{projectId,accountId,canEdit,protectedReferences=[]})=>Boolean(!isStoryboardVideoMedia(ref)&&
 canEdit&&accountId&&ref.id&&(ref.projectId||ref.project_id)===projectId&&
 (ref.userId||ref.user_id)===accountId&&['image','audio','video'].includes(ref.kind)&&
 /^参考素材\s/.test(ref.note||'')&&!ref.assetId&&!ref.asset_id&&!ref.adoptedVoice&&!ref.published&&!String(ref.id).startsWith('voice:')&&
 !protectedReferences.some(item=>item.id===ref.id||String(item.id||'').endsWith(':'+ref.id)||referenceStorageKeys(item).some(key=>referenceStorageKeys(ref).includes(key))));
export function numberedReferences(references) {
  const counts = {};
  return references.map(r => ({ ...r, alias: `@${r.kind}${counts[r.kind] = (counts[r.kind] || 0) + 1}` }));
}
export function bindReferencePrompt(prompt, references) {
  let result = String(prompt || '');
  const numbered = numberedReferences(references);
  const names = [...new Set(numbered.flatMap(referenceNames))].sort((a,b) => b.length-a.length);
  for (const name of names) {
    const matches=numbered.filter(r=>referenceNames(r).includes(name));
    const aliases=matches.map(r=>r.alias).join(' ');
    result=result.split(`@【${name}】`).join(aliases).split(`@[${name}]`).join(aliases);
    // Bare numbered mentions address the provider's reference order, even when a file shares that name.
    if (/^(?:image|audio|video)[1-9]\d*$/.test(name)) continue;
    const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    result=result.replace(new RegExp(`@${escaped}(?![\\w\\u4e00-\\u9fff])`,'g'),aliases);
  }
  return result;
}
export function autoReferences(prompt, assets) {
  return assets.filter(a => {
    return referenceNames(a).some(name=>prompt.includes(`@${name}`)||prompt.includes(`@【${name}】`));
  }).flatMap(a => {
    const image=adoptedAssetImage(a) || (/^https?:/.test(a.image_url || '') ? {url:a.image_url} : null);
    return image ? [{id:image.id || a.id,imageId:image.id || 'legacy',projectId:a.project_id || a.projectId,assetId:a.id,name:a.name,displayName:a.displayName,nameAliases:a.nameAliases,kind:'image',url:image.url}] : [];
  });
}
export const mediaSource = item => {
  if (item.filePath) return `xzmedia://local/${encodeURIComponent(item.filePath)}`;
  const id = item.mediaId || item.id;
  if(item.kind==='audio'&&item.projectVoiceMedia&&/^[\w-]{1,100}$/.test(item.projectId||'')&&/^[\w-]{1,100}$/.test(id||'')){
    return 'xzmedia://project-voice/'+item.projectId+'/'+id;
  }
  if (item.kind === 'audio' && /^[\w-]{1,100}$/.test(id || '') && globalThis.window?.xingzhou
    && /^https:\/\/xingzhou-media-test-1469762028\.cos\.ap-guangzhou\.myqcloud\.com\/projects\/[\w-]+\/audio\//i.test(item.url || '')) {
    return `xzmedia://project-audio/${id}`;
  }
  return (item.url || '').replace(/^xzmedia:\/\/\//, 'xzmedia://local/');
};

// The voice ledger stores adopted samples separately from uploaded project media.
// Reuse binding identities so selecting an adopted voice never creates a second alias.
export function projectAudioReferences(media,voiceCards,projectId,selected=[],voiceView) {
 if(voiceView){
  const voices=(voiceView.slots||[]).flatMap(slot=>{
   const candidate=slot.candidates.find(item=>item.id===slot.adoptedId);
   if(!candidate)return [];
   const name=voiceSlotDisplayName(slot);
   return [{...candidate,id:'voice-slot:'+slot.key,mediaId:candidate.mediaId||candidate.id,voiceSlotKey:slot.key,
    projectVoiceMedia:!voiceView.local,kind:'audio',projectId,name,filename:characterVoiceFilename(name,candidate.filename),
    adoptedVoice:slot.state!=='historical',historicalVoice:slot.state==='historical'}];
  });
  const independent=(media||[]).filter(item=>item.kind==='audio'&&isProjectGenerationReference(item,projectId)
   && (voiceView.local?!storyboardVoiceIdentity(item):/^参考素材\s/.test(item.note||''))&&(item.url||item.filePath));
  return [...voices,...independent.map(item=>({...item,name:item.filename||item.note||'参考音频'}))];
 }
 const valid=ref=>ref?.kind==='audio'&&isProjectGenerationReference(ref,projectId);
 const playable=ref=>ref.url||ref.filePath||ref.projectVoiceMedia&&ref.mediaId;
 const adopted=[...new Map((voiceCards||[]).filter(card=>!card.pendingAudio&&valid(card.reference)).map(card=>[card.reference.id,card.reference])).values()];
 const related=new Map(adopted.map(ref=>[ref,[]])),standalone=[];
 for(const row of (media||[]).filter(ref=>valid(ref)&&playable(ref))){
  const matches=adopted.filter(ref=>sameStoryboardAudio(ref,row));
  if(matches.length===1)related.get(matches[0]).push(row);
  else standalone.push(row);
 }
 const voices=adopted.flatMap(ref=>{
  const copies=related.get(ref);
  const cloud=copies.find(row=>row.id===ref.mediaId)||copies.find(row=>/^https:/i.test(row.url||''))||copies[0];
  const source=cloud ? {mediaId:cloud.id,objectKey:cloud.objectKey,url:cloud.url||ref.url,filePath:cloud.filePath||ref.filePath} : {};
  if(!playable(ref)&&!playable(source))return [];
  const filename=characterVoiceFilename(ref.name,ref.filename,ref.filePath,cloud?.filename,ref.url?.split('?')[0]);
  return [{...ref,...source,filename,adoptedVoice:true,alternateAudioIds:copies.map(row=>row.id)}];
 });
 const currentActors=new Set(adopted.map(ref=>storyboardVoiceIdentity(ref).split(':').slice(0,-1).join(':')));
 const historical=new Map();
 const seen=new Set(voices.map(ref=>ref.id));
 for(const row of standalone){
  if(seen.has(row.id))continue;
  seen.add(row.id);
  const identity=storyboardVoiceIdentity(row);
  const prior=identity&&historical.get(identity);
  if(prior){prior.alternateAudioIds.push(row.id);continue;}
  const knownNames=selected.filter(ref=>valid(ref)&&sameStoryboardAudio(ref,row)).map(ref=>ref.name);
  const cleaned=storyboardAudioFilename(row,knownNames);
  const title=referenceName(cleaned);
  const historicalName=identity&&(!title.endsWith('音色')||!title)?knownNames.find(name=>name?.endsWith('音色'))||identity.slice(6,identity.lastIndexOf(':')).replace(/::child$/,' · 年幼').replace(/::elder$/,' · 老年')+'音色':title;
  const filename=identity?characterVoiceFilename(historicalName,cleaned,row.url?.split('?')[0]):cleaned;
  const result={...row,filename,name:identity?historicalName:filename||row.note||'参考音频'};
  if(identity){
   result.alternateAudioIds=[];
   result.adoptedVoice=!currentActors.has(identity.slice(0,identity.lastIndexOf(':')));
   historical.set(identity,result);
  }
  voices.push(result);
 }
 return voices;
}

export function matchesProjectAudioSelection(selected, row) {
 if(selected.kind!=='audio'||row.kind!=='audio')return false;
 if(selected.voiceSlotKey||row.voiceSlotKey)return Boolean(selected.voiceSlotKey&&selected.voiceSlotKey===row.voiceSlotKey&&selected.projectId===row.projectId);
 const identity=storyboardVoiceIdentity(selected),current=storyboardVoiceIdentity(row);
 if(identity&&current&&identity!==current)return false;
 return sameStoryboardAudio(selected,row)||[selected.id,selected.mediaId].some(id=>id&&row.alternateAudioIds?.includes(id));
}

export function appendImportedReferences(existing, files, kind, caps = {}) {
  const capKey = {image:'maxImages',audio:'maxAudios',video:'maxVideos'}[kind];
  if (!capKey) throw new Error('不支持的参考素材类型');
  const limit = caps[capKey];
  const count = existing.filter(item => item.kind === kind).length + files.length;
  if (limit != null && count > limit) {
    const name = {image:'图片',audio:'音频',video:'视频'}[kind];
    throw new Error(`当前模型最多支持 ${limit} 个参考${name}，本次导入后共 ${count} 个。请减少选择数量或切换模型。`);
  }
  return [...existing, ...files.map(file => ({...file,id:crypto.randomUUID(),kind,name:file.name || file.filePath.split(/[\\/]/).pop()}))];
}
// Upgrade old stored picker references while preserving the exact selected image.
export function refreshAssetReferences(references, assets, projectId) {
 return normalizeGenerationReferences(references).map(ref => {
    if (!ref.assetId) return ref;
    const asset = assets.find(a=>a.id===ref.assetId);
    const imageId = ref.imageId || (ref.id===ref.assetId?'legacy':ref.id) || 'legacy';
    const image = asset?.images?.find(i=>i.id===imageId);
    return {...ref, projectId, imageId, ...(asset?.displayName?{displayName:asset.displayName,nameAliases:asset.nameAliases}:{}), url:image?.url || (imageId==='legacy' ? asset?.image_url : '') || ref.url};
  });
}
